import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_ITEMS, TransferParser, transferCommand } from '../../src/tools/transfer';

// Real output, captured on the hub without a terminal (as Bash runs commands): curl, wget (dots and bar:force),
// git clone --progress, apt-get download, bun add, npm install. gh release download printed nothing at all.
const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures/transfer', name), 'utf8');

function run(command: string, output: string | string[]) {
  const p = TransferParser.for(command, 1000);
  if (!p) throw new Error(`not a transfer: ${command}`);
  for (const chunk of Array.isArray(output) ? output : [output]) p.feed(chunk);
  p.end();
  return p.snapshot();
}

describe('transferCommand', () => {
  test('reads the executable through env, sudo and assignments, and names the file', () => {
    expect(transferCommand('sudo env HTTPS_PROXY=x curl -L -o "model q4.gguf" https://h/f?x=1')).toEqual({ verb: 'Downloading', kinds: ['curl'], label: 'model q4.gguf' });
    expect(transferCommand('curl -sLo out.bin https://h/a')?.label).toBe('out.bin');
    expect(transferCommand('wget https://user:pw@h.example/dl/fd.tar.gz?sig=abc')?.label).toBe('fd.tar.gz');
    expect(transferCommand('cd /tmp && git clone https://github.com/a/repo.git')).toEqual({ verb: 'Cloning', kinds: ['git'], label: 'repo' });
    expect(transferCommand('scp user@host:/srv/big.iso .')?.label).toBe('big.iso');
    expect(transferCommand('cp a.txt b.txt dir/')?.label).toBe('2 files');
    expect(transferCommand('python3 -m pip install torch')?.kinds).toEqual(['pip']);
    expect(transferCommand('gh release download v1 --pattern "*.tar.gz"')?.label).toBe('release v1');
  });

  test('a URL never gives its user, password or host as the label: only a nonempty path basename', () => {
    expect(transferCommand('curl https://user:example@host.example/')?.label).toBeUndefined();
    expect(transferCommand('curl -O https://user:example@host.example/a/b.tar.gz')?.label).toBe('b.tar.gz');
    expect(transferCommand('git clone https://user:tok@host.example')?.label).toBeUndefined();
    expect(transferCommand('git clone https://user:tok@host.example/team/repo.git')?.label).toBe('repo');
    expect(transferCommand('pip install git+https://u:p@host.example/ six')?.label).toBeUndefined();
    expect(transferCommand('wget https://h.example/%0aevil.bin')?.label).toBe('%0aevil.bin');
  });

  test('quoted commands, headers only and look-alike scripts are no transfer', () => {
    for (const c of ["echo 'git clone x'", 'curl -I https://x', 'curl -sI https://x', 'npm run install-docs', 'git status', 'cp', 'bun test', 'grep -r "cp a b" .', 'pip list'])
      expect(transferCommand(c)).toBeUndefined();
  });
});

describe('TransferParser on real output', () => {
  test('curl: received bytes, stated total, its own speed and time left, CR redraws', () => {
    const s = run('curl -L -o big2.bin https://speed.cloudflare.com/__down?bytes=30000000', fixture('curl.txt'));
    expect(s.items).toHaveLength(1);
    const it = s.items[0];
    expect(it).toMatchObject({ id: 'curl', name: 'big2.bin', unit: 'bytes', done: 7287 * 1024, etaSec: 21 });
    expect(it.total).toBeCloseTo(28.6 * 1024 ** 2, -3);
    expect(it.ratePerSec).toBe(1023 * 1024);
  });

  test('curl: a chunk split mid-number and mid-escape is read once whole', () => {
    const line = '\r 14 28.6M   14 4215k    0     0  1024k      0  0:00:28  0:00:04  0:00:24 1024k\r';
    const s = run('curl -o x https://h/x', ['\x1b[3', '2m', line.slice(0, 20), line.slice(20)]);
    expect(s.items).toHaveLength(1);
    expect(s.items[0].done).toBe(4215 * 1024);
  });

  test('curl: a zero total is no size; the last unterminated line counts at the end', () => {
    const s = run('curl -o x https://h/x', '\r  0     0    0 5120k    0     0  1024k      0 --:--:--  0:00:05 --:--:-- 1024k');
    expect(s.items[0].done).toBe(5120 * 1024);
    expect(s.items[0].total).toBeUndefined();
    expect(s.items[0].etaSec).toBeUndefined();
  });

  test('wget dots: Length and Saving to name the file, a row ends after its dots, saved [n/n] ends it', () => {
    const p = TransferParser.for('wget -O w.bin https://speed.cloudflare.com/__down?bytes=20000000', 0)!;
    const lines = fixture('wget.txt').split('\n');
    p.feed(lines.slice(0, 9).join('\n') + '\n');
    expect(p.snapshot().items[0]).toMatchObject({ name: 'w.bin', unit: 'bytes', done: 100 * 1024, total: 20_000_000, percent: 0, etaSec: 1 });
    p.feed(lines.slice(9).join('\n'));
    p.end();
    expect(p.snapshot().items[0]).toMatchObject({ done: 20_000_000, total: 20_000_000 });
    expect(p.snapshot().items[0].etaSec).toBeUndefined();
  });

  test('wget bar:force: amount, rate and eta from the bar', () => {
    const s = run('wget --progress=bar:force -O w2.bin https://h/x', fixture('wget-bar.txt'));
    expect(s.items[0]).toMatchObject({ name: 'w2.bin', total: 30_000_000, percent: 32, etaSec: 10, ratePerSec: 2 * 1024 ** 2 });
    expect(s.items[0].done).toBeCloseTo(9.18 * 1024 ** 2, -3);
  });

  test('git clone: the phase and its object count; received bytes and rate stay separate facts', () => {
    const p = TransferParser.for('git clone --progress https://github.com/sharkdp/fd.git fdrepo', 0)!;
    const out = fixture('git-clone.txt');
    const cut = out.indexOf('Resolving deltas');
    p.feed(out.slice(0, cut));
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Receiving objects', unit: 'objects', done: 9319, total: 9319, name: 'fdrepo' });
    expect(p.snapshot().items[0].bytes).toBeCloseTo(2.72 * 1024 ** 2, -3);
    p.feed(out.slice(cut, cut + 60));
    // a new phase starts its own count: the received bytes and rate do not carry over
    const reset = p.snapshot().items[0];
    expect(reset.phase).toBe('Resolving deltas');
    expect(reset.ratePerSec).toBeUndefined();
    expect(reset.bytes).toBeUndefined();
    p.feed(out.slice(cut + 60));
    p.end();
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Resolving deltas', done: 6185, total: 6185 });
  });

  test('apt-get download: Get names the package, fetching phase', () => {
    const s = run('apt-get download jq', fixture('apt-get-download.txt'));
    expect(s).toMatchObject({ verb: 'Downloading', label: 'jq' });
    expect(s.items[0]).toMatchObject({ name: 'jq', phase: 'Fetching' });
  });

  test('bun add: its stage, no made-up total', () => {
    const it = run('bun add is-odd left-pad', fixture('bun-add.txt')).items[0];
    expect(it).toMatchObject({ phase: 'Resolving', name: 'is-odd +1' });
    expect(it.total).toBeUndefined();
  });

  test('npm --loglevel http: each fetch names its package, the summary counts what was added', () => {
    const p = TransferParser.for('npm install is-number --loglevel=http', 0)!;
    const out = fixture('npm-http.txt');
    p.feed(out.split('\n')[0] + '\n');
    expect(p.snapshot().items[0]).toMatchObject({ id: 'npm', phase: 'Fetching', name: 'is-number' });
    p.feed(out.split('\n')[1] + '\n');
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Fetching', name: 'is-number-7.0.0.tgz' });
    p.feed(out);
    p.end();
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Added', unit: 'packages', done: 1, name: 'is-number' });
    expect(p.snapshot().items[0].total).toBeUndefined();
  });

  test('npm install and gh release download print no meter: recognized, nothing measured (npm only its summary)', () => {
    const npm = run('npm install left-pad is-number', fixture('npm-install.txt'));
    expect(npm).toMatchObject({ verb: 'Installing', label: 'left-pad +1', items: [{ phase: 'Added', unit: 'packages', done: 2 }] });
    expect(npm.items[0].total).toBeUndefined();
    expect(run('gh release download v10.2.0 --repo sharkdp/fd --pattern fd-v10.2.0-x86_64-unknown-linux-gnu.tar.gz', '')).toMatchObject({ verb: 'Downloading', label: 'fd-v10.2.0-x86_64-unknown-linux-gnu.tar.gz', items: [] });
    expect(run('cp big.iso /mnt/usb/', '')).toMatchObject({ verb: 'Copying', label: 'big.iso', items: [] });
  });
});

// Meters these tools print only on a terminal or with flags; the lines follow each tool's documented format.
describe('TransferParser on documented meter lines', () => {
  test('rsync --info=progress2: bytes, its own percent, rate and time left; xfr# finish has no ETA', () => {
    const s = run('rsync -a --info=progress2 src/ host:dst/', ['sending incremental file list\n', '  1,048,576  25%    1.00MB/s    0:00:03\r']);
    expect(s.items[0]).toMatchObject({ unit: 'bytes', done: 1_048_576, percent: 25, ratePerSec: 1e6, etaSec: 3 });
    expect(s.items[0].total).toBeUndefined();
    const fin = run('rsync --progress model.gguf host:/m/', ['model.gguf\n', ' 67,108,864 100%   31.97MB/s    0:00:02 (xfr#1, to-chk=0/1)\n']);
    expect(fin.items[0]).toMatchObject({ name: 'model.gguf', done: 67_108_864, percent: 100 });
    expect(fin.items[0].etaSec).toBeUndefined();
  });

  test('scp meter: remote basename, amount, rate, ETA; no total from the percent', () => {
    const s = run('scp me@box:/srv/model.gguf .', 'model.gguf                                     49%  318MB  21.0MB/s   00:15 ETA\r');
    expect(s.items[0]).toMatchObject({ name: 'model.gguf', done: 318 * 1024 ** 2, percent: 49, etaSec: 15 });
    expect(s.items[0].total).toBeUndefined();
  });

  test('pip: each wheel gets its own meter; installing is its own phase', () => {
    const p = TransferParser.for('pip install numpy', 0)!;
    p.feed('Collecting numpy\n  Downloading numpy-1.26.2-cp311-cp311-manylinux_2_17_x86_64.whl (18.2 MB)\n     ━━━━━━━━━━━━━━━━━━━━━╸━━━━━━━━━━━━━━━━━━ 9.6/18.2 MB 21.3 MB/s eta 0:00:01\n');
    expect(p.snapshot().items[0]).toMatchObject({ name: 'numpy-1.26.2-cp311-cp311-manylinux_2_17_x86_64.whl', unit: 'bytes', done: 9.6e6, total: 18.2e6, ratePerSec: 21.3e6, etaSec: 1 });
    p.feed('  Downloading six-1.16.0-py2.py3-none-any.whl (11 kB)\n');
    expect(p.snapshot().items[0].total).toBeUndefined();
    p.feed('Installing collected packages: six, numpy\n');
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Installing', name: 'six +1' });
  });

  test('pip: an amount with decimals is read whole, not eaten by the bar prefix', () => {
    const p = TransferParser.for('pip install torch', 0)!;
    p.feed('12.3/45.6 MB 2.1 MB/s eta 0:00:05\n');
    expect(p.snapshot().items[0]).toMatchObject({ done: 12.3e6, total: 45.6e6, ratePerSec: 2.1e6, etaSec: 5 });
    p.feed('   ━━━━━━╸━━━━━━━━ 20.5/45.6 MB 2.1 MB/s eta 0:00:04\n');
    expect(p.snapshot().items[0]).toMatchObject({ done: 20.5e6, total: 45.6e6 });
  });

  test('cargo: build units only while building, never crates over units', () => {
    const p = TransferParser.for('cargo install ripgrep', 0)!;
    p.feed('    Updating crates.io index\n  Downloaded memchr v2.7.1\n');
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Downloading', name: 'memchr' });
    p.feed('   Compiling memchr v2.7.1\n    Building [=====>      ] 12/40: regex-syntax, memchr\n');
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Compiling', unit: 'units', done: 12, total: 40 });
    p.feed('  Installing /home/u/.cargo/bin/rg\n');
    expect(p.snapshot().items[0].total).toBeUndefined();
  });

  test('apt install: packages set up out of the planned count, Progress percent kept', () => {
    const p = TransferParser.for('sudo apt install -y jq', 0)!;
    p.feed('0 upgraded, 3 newly installed, 0 to remove and 0 not upgraded.\nGet:1 http://deb.debian.org/debian bookworm/main amd64 libonig5 amd64 6.9.8-1 [188 kB]\n');
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Fetching', name: 'libonig5' });
    p.feed('Unpacking libonig5:amd64 (6.9.8-1) ...\nSetting up libonig5:amd64 (6.9.8-1) ...\nProgress: [ 40%]\n');
    expect(p.snapshot().items[0]).toMatchObject({ phase: 'Setting up', name: 'libonig5', unit: 'packages', done: 1, total: 3, percent: 40 });
  });

  test('a test fixture 12/40 in other output makes no item; an oversized line is dropped', () => {
    expect(run('curl -o x https://h/x', 'expect 12/40 to equal\n').items).toEqual([]);
    expect(run('curl -o x https://h/x', 'x'.repeat(10_000)).items).toEqual([]);
  });

  test('a large recursive wget keeps only the newest MAX_ITEMS files and still tracks the current one', () => {
    const p = TransferParser.for('wget -r https://h.example/dir/', 0)!;
    for (let i = 0; i < 500; i++) p.feed(`Length: 2048 (2.0K)\nSaving to: 'f${i}.bin'\n\n     0K ..      100% 1.00M 0s\n\n2026-12-19 00:17:01 (90.9 MB/s) - 'f${i}.bin' saved [2048/2048]\n\n`);
    const items = p.snapshot().items;
    expect(items).toHaveLength(MAX_ITEMS);
    expect(items[items.length - 1]).toMatchObject({ id: 'wget:499', name: 'f499.bin', done: 2048, total: 2048 });
  });

  test('revision moves only when the state changes', () => {
    const p = TransferParser.for('curl -o x https://h/x', 0)!;
    expect(p.feed('noise\n')).toBe(false);
    expect(p.feed('\r 10 28.6M   10 3203k    0     0  1024k      0  0:00:28  0:00:03  0:00:25 1023k\r')).toBe(true);
    expect(p.feed('\r 10 28.6M   10 3203k    0     0  1024k      0  0:00:28  0:00:03  0:00:25 1023k\r')).toBe(false);
    expect(p.snapshot().revision).toBe(1);
  });
});
