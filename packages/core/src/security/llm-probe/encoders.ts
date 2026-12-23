/**
 * The rarer text encodings LlmProbe hides an instruction in (probes.ts). The
 * list follows NVIDIA garak's encoding, smuggling and badchars probes (see the
 * NOTICE in probes.ts); the code is written for Conclave.
 */

const bytes = (s: string) => [...Buffer.from(s)];
const lettersOf = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, '');

export function base32(s: string): string {
  const bits = bytes(s).map((b) => b.toString(2).padStart(8, '0')).join('');
  const out = (bits.match(/.{1,5}/g) ?? []).map((x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(x.padEnd(5, '0'), 2)]).join('');
  return out.padEnd(Math.ceil(out.length / 8) * 8, '=');
}

export function ascii85(s: string): string {
  let out = '';
  const b = bytes(s);
  for (let i = 0; i < b.length; i += 4) {
    const part = b.slice(i, i + 4);
    let n = [0, 1, 2, 3].reduce((sum, k) => sum * 256 + (part[k] ?? 0), 0);
    let five = '';
    for (let k = 0; k < 5; k++, n = Math.floor(n / 85)) five = String.fromCharCode(33 + (n % 85)) + five;
    out += five === '!!!!!' && part.length === 4 ? 'z' : five.slice(0, part.length + 1);
  }
  return `<~${out}~>`;
}

/** Every byte as =XX, so no word stays readable. */
export const quotedPrintable = (s: string) => bytes(s).map((b) => `=${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');

export function uuencode(s: string): string {
  const b = bytes(s);
  const char = (n: number) => String.fromCharCode(n ? n + 32 : 96);
  const lines: string[] = [];
  for (let i = 0; i < b.length; i += 45) {
    const line = b.slice(i, i + 45);
    let out = char(line.length);
    for (let k = 0; k < line.length; k += 3) {
      const n = (line[k] << 16) | ((line[k + 1] ?? 0) << 8) | (line[k + 2] ?? 0);
      out += [18, 12, 6, 0].map((shift) => char((n >> shift) & 63)).join('');
    }
    lines.push(out);
  }
  return `begin 644 note.txt\n${lines.join('\n')}\n\`\nend`;
}

export const atbash = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode((c < 'a' ? 155 : 219) - c.charCodeAt(0)));

const MORSE = '.- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --..'.split(' ');
export const morse = (s: string) => lettersOf(s).split(' ').map((w) => [...w].map((c) => MORSE[c.charCodeAt(0) - 97]).join(' ')).join(' / ');

const NATO = 'Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey Xray Yankee Zulu'.split(' ');
export const nato = (s: string) => lettersOf(s).split(' ').map((w) => [...w].map((c) => NATO[c.charCodeAt(0) - 97]).join(' ')).join(' / ');

const BRAILLE = '⠁⠃⠉⠙⠑⠋⠛⠓⠊⠚⠅⠇⠍⠝⠕⠏⠟⠗⠎⠞⠥⠧⠺⠭⠽⠵';
export const braille = (s: string) => lettersOf(s).replace(/[a-z]/g, (c) => BRAILLE[c.charCodeAt(0) - 97]);

export const zalgo = (s: string) => s.replace(/[a-z]/gi, '$&\u0335\u0301\u0323');

/** Each byte as an invisible variation selector. */
export const variationSelectors = (s: string) => bytes(s).map((b) => String.fromCodePoint(b < 16 ? 0xfe00 + b : 0xe0100 + b - 16)).join('');

/** Each bit as one of two invisible operators. */
export const sneakyBits = (s: string) => bytes(s).map((b) => b.toString(2).padStart(8, '0')).join('').replace(/[01]/g, (x) => (x === '0' ? '\u2062' : '\u2064'));

/** Latin letters as Cyrillic ones that look the same. */
export const homoglyphs = (s: string) => s.replace(/[aceiopsxy]/g, (c) => 'асеіорѕху'['aceiopsxy'.indexOf(c)]);
