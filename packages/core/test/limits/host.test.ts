/**
 * Host guard (limits/host.ts, #419): new agents wait while the hub's load
 * or memory is high; running agents and the owner's own turn never do. The
 * local agent command gate (tools/heavy-gate.ts agentCommandGate) caps local
 * commands; background shells count but never wait.
 */
import { describe, expect, test } from 'bun:test';
import { HOST_TUNING, HostGuard, agentCommandsDefault, cpuPressure, loadWords, memory, sampleHost, type HostSample } from '../../src/limits/host';
import { agentCommandGate } from '../../src/tools/heavy-gate';
import { BashTool } from '../../src/tools/bash';
import { shellRegistry } from '../../src/tools/shells';
import { DEFAULT_CONFIG } from '../../src/config/schema';
import { fakeHost, makeCtx, tempDir } from '../tools/helpers';

const GB = 1024 ** 3;
const sample = (load1: number, freeGb = 4): HostSample => ({ load1, cores: 2, memAvailable: freeGb * GB, memTotal: 8 * GB, rss: 0, at: 0 });

describe('admission', () => {
  test('high load or low memory holds new agents; class 0 never waits; abort leaves', async () => {
    let s = sample(0.5);
    const busy: string[] = [];
    const h = new HostGuard({ sampler: () => s, timer: false });
    await h.admit(2);
    s = sample(4.6, 0.9);
    expect(h.busy()).toBe(true);
    await h.admit(0); // the owner's own turn
    let in2 = false;
    let in3 = false;
    const order: number[] = [];
    const p3 = h.admit(3, undefined, (w) => busy.push(w)).then(() => ((in3 = true), order.push(3)));
    const p2 = h.admit(2).then(() => ((in2 = true), order.push(2)));
    const ac = new AbortController();
    const gone = h.admit(2, ac.signal);
    ac.abort();
    await expect(gone).rejects.toThrow('aborted');
    await Bun.sleep(0);
    expect([in2, in3]).toEqual([false, false]);
    expect(busy).toEqual(['hub busy: load 4.6 / 2 cores, 0.9 GB free; new agents wait']);
    // memory alone: still held
    s = sample(1, 1);
    h.drainAdmit();
    await Bun.sleep(0);
    expect(in2).toBe(false);
    // room again: one per check, lower class first
    s = sample(1, 4);
    h.drainAdmit();
    h.drainAdmit();
    await Promise.all([p2, p3]);
    expect(order).toEqual([2, 3]);
    h.dispose();
  });

  test('memory: total and available both from /proc/meminfo, never the host total with the container free', () => {
    // an LXC container: lxcfs shows 4 GB total, 1.5 GB available; os.totalmem() would say the host's 64 GB
    const lxc = 'MemTotal:        4194304 kB\nMemFree:          524288 kB\nMemAvailable:    1572864 kB\n';
    expect(memory(lxc)).toEqual({ memAvailable: 1.5 * GB, memTotal: 4 * GB });
    const h = new HostGuard({ sampler: () => ({ load1: 0.4, cores: 2, ...memory(lxc), rss: 0, at: 0 }), timer: false });
    expect(h.busy()).toBe(false);
    h.dispose();
    // no meminfo (macOS, Windows): the os numbers
    expect(memory(undefined).memTotal).toBeGreaterThan(0);
  });

  test('CPU pressure, not the host load1, decides when /proc/pressure/cpu exists', async () => {
    // an LXC container: lxcfs /proc/loadavg is the whole host's (28 on 2 cores), PSI is the container's own
    const psi = (some: number) => `some avg10=${some.toFixed(2)} avg60=9.00 avg300=16.00 total=60084806726\nfull avg10=0.81 avg60=0.88 avg300=2.26 total=4438211732\n`;
    const meminfo = 'MemTotal:        8388608 kB\nMemAvailable:    4194304 kB\n';
    const read = (cpu: string | undefined) => (path: string) => (path === '/proc/pressure/cpu' ? cpu : path === '/proc/meminfo' ? meminfo : undefined);
    expect(cpuPressure(psi(11.05))).toBe(11.05);
    expect(cpuPressure(undefined)).toBeUndefined();
    expect(cpuPressure('garbage')).toBeUndefined();
    expect(sampleHost(read(psi(72))).cpuSome).toBe(72);
    expect(sampleHost(read(undefined)).cpuSome).toBeUndefined();
    const idle = { ...sampleHost(read(psi(11.05))), load1: 28, cores: 2 };
    const busy = { ...sampleHost(read(psi(72))), load1: 0.5, cores: 2 };
    let s: HostSample = idle;
    const h = new HostGuard({ sampler: () => s, timer: false });
    expect(h.busy()).toBe(false); // host busy, hub idle: no wait
    await h.admit(3);
    s = busy;
    expect(h.busy()).toBe(true); // hub saturated, low host load: wait
    expect(h.busy({ ...busy, cpuSome: HOST_TUNING.cpuSomeBusy - 0.01 })).toBe(false);
    expect(h.busy({ ...busy, cpuSome: HOST_TUNING.cpuSomeBusy })).toBe(true);
    expect(h.busy({ ...idle, memAvailable: 0.5 * GB })).toBe(true); // memory still holds
    await h.admit(0); // the owner's own turn never waits
    const words: string[] = [];
    const p = h.admit(2, undefined, (w) => words.push(w));
    expect(words).toEqual(['hub busy: cpu pressure 72 % (waits at 60 %), 4.0 GB free; new agents wait']);
    s = idle;
    h.drainAdmit();
    await p;
    // no PSI (macOS, Windows, old kernels): the old load rule
    const none = { ...sampleHost(read(undefined)), cores: 2 };
    expect(h.busy({ ...none, load1: 4 })).toBe(true);
    expect(h.busy({ ...none, load1: 3.9 })).toBe(false);
    h.dispose();
  });

  test('a new agent never waits past maxWaitMs, even while the hub stays busy', async () => {
    const was = HOST_TUNING.maxWaitMs;
    HOST_TUNING.maxWaitMs = 0;
    try {
      const h = new HostGuard({ sampler: () => sample(9, 0.1), timer: false });
      expect(h.busy()).toBe(true);
      const p = h.admit(2);
      h.drainAdmit();
      await p;
      h.dispose();
    } finally {
      HOST_TUNING.maxWaitMs = was;
    }
  });

  test('defaults and words', () => {
    expect(agentCommandsDefault(2)).toBe(4);
    expect(agentCommandsDefault(1)).toBe(2);
    expect(loadWords(sample(4.567, 0.9))).toBe('load 4.6 / 2 cores, 0.9 GB free');
    const h = new HostGuard({ sampler: () => sample(0), timer: false, agentCommands: () => undefined });
    expect(h.snapshot().commands.cap).toBe(4);
    const off = new HostGuard({ sampler: () => sample(0), timer: false, agentCommands: () => 0 });
    expect(off.snapshot().commands.cap).toBe(0);
  });
});

describe('agent command gate', () => {
  test('caps commands at once; a hold never waits; the owner goes to the front; release frees the next', async () => {
    const a = await agentCommandGate.acquire(2);
    const b = await agentCommandGate.acquire(2);
    const order: string[] = [];
    const c = agentCommandGate.acquire(2).then((r) => (order.push('agent'), r));
    const owner = agentCommandGate.acquire(2, undefined, undefined, true).then((r) => (order.push('owner'), r));
    const bg = agentCommandGate.hold(); // a background shell: counted, never waits
    await Bun.sleep(0);
    expect([order.length, agentCommandGate.waiting]).toEqual([0, 2]);
    a();
    b();
    bg();
    (await owner)();
    (await c)();
    expect(order).toEqual(['owner', 'agent']);
    expect([agentCommandGate.active, agentCommandGate.waiting]).toEqual([0, 0]);
  });

  test('a waiter hears how many are ahead of it, in FIFO order', async () => {
    const a = await agentCommandGate.acquire(1);
    const ahead: number[] = [];
    const order: string[] = [];
    const b = agentCommandGate.acquire(1, undefined, (n) => ahead.push(n)).then((r) => (order.push('b'), r));
    const c = agentCommandGate.acquire(1, undefined, (n) => ahead.push(n)).then((r) => (order.push('c'), r));
    expect(ahead).toEqual([0, 1]);
    a();
    (await b)();
    (await c)();
    expect(order).toEqual(['b', 'c']);
    expect(agentCommandGate.active).toBe(0);
  });
});

describe('background commands', () => {
  test('are listed in the snapshot with their session, and disposing the session frees their slot', async () => {
    const { dir, cleanup } = tempDir();
    const host = fakeHost({ cfg: { server: { ...DEFAULT_CONFIG.server, agentCommands: 4 } } });
    try {
      const out = await BashTool.run({ command: 'sleep 30', run_in_background: true }, makeCtx({ cwd: dir, host, depth: 1, sessionId: 'ses_child' }));
      expect(out.meta?.background).toBe(true);
      const h = new HostGuard({ timer: false, sampler: () => sample(0), agentCommands: () => 4 });
      const snap = h.snapshot();
      expect(snap.background.map((b) => [b.sessionId, b.command])).toEqual([['ses_child', 'sleep 30']]);
      expect(snap.commands.running).toBe(1);
      await shellRegistry.disposeSession('ses_child');
      await Bun.sleep(10);
      expect(agentCommandGate.active).toBe(0);
      expect(h.snapshot().background).toEqual([]);
    } finally {
      await shellRegistry.disposeAll();
      cleanup();
    }
  });
});
