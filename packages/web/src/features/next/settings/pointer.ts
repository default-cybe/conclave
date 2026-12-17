/**
 * JSON Pointer to line, for the theme editor's problem list (r8 DESIGN.md
 * §4.10): the validator answers with pointers like /colors/dark/ink, the
 * editor jumps to the line that holds that key. One pass over the text, no
 * parser dependency. A syntax error comes back with its line, so a broken
 * draft still points somewhere.
 */

export interface JsonSyntaxError {
  line: number;
  message: string;
}

const esc = (k: string) => k.replace(/~/g, '~0').replace(/\//g, '~1');

/** Every pointer in text to its 1-based line ('' is the root). Throws JsonSyntaxError on bad JSON. */
export function pointerLines(text: string): Map<string, number> {
  const out = new Map<string, number>();
  let i = 0;
  let line = 1;
  const fail = (message: string): never => {
    throw { line, message } satisfies JsonSyntaxError;
  };
  const ws = () => {
    while (i < text.length) {
      const c = text[i];
      if (c === '\n') line++;
      else if (c !== ' ' && c !== '\t' && c !== '\r') break;
      i++;
    }
  };
  const str = (): string => {
    let s = '';
    i++; // opening quote
    while (i < text.length) {
      const c = text[i++];
      if (c === '"') return s;
      if (c === '\n') fail('Line break inside a string');
      if (c === '\\') {
        const n = text[i++];
        if (n === 'u') {
          const hex = text.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Bad \\u escape');
          s += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else if (n !== undefined && '"\\/bfnrt'.includes(n)) s += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n === 'b' ? '\b' : n === 'f' ? '\f' : n;
        else fail('Bad escape in a string');
      } else s += c;
    }
    return fail('A string is not closed');
  };
  const value = (path: string) => {
    ws();
    if (!out.has(path)) out.set(path, line);
    const c = text[i];
    if (c === '{') {
      i++;
      ws();
      if (text[i] === '}') return void i++;
      for (;;) {
        ws();
        if (text[i] !== '"') fail('Expected a "key"');
        const keyLine = line;
        const k = str();
        const p = `${path}/${esc(k)}`;
        out.set(p, keyLine);
        ws();
        if (text[i] !== ':') fail(`Expected : after "${k}"`);
        i++;
        value(p);
        // the key's line wins over the value's (value() sets it only when unset)
        out.set(p, keyLine);
        ws();
        if (text[i] === ',') {
          i++;
          ws();
          if (text[i] === '}') fail('Trailing comma');
          continue;
        }
        if (text[i] === '}') return void i++;
        fail('Expected , or }');
      }
    }
    if (c === '[') {
      i++;
      ws();
      if (text[i] === ']') return void i++;
      for (let n = 0; ; n++) {
        value(`${path}/${n}`);
        ws();
        if (text[i] === ',') {
          i++;
          ws();
          if (text[i] === ']') fail('Trailing comma');
          continue;
        }
        if (text[i] === ']') return void i++;
        fail('Expected , or ]');
      }
    }
    if (c === '"') return void str();
    const m = /^(-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 40));
    if (!m) fail(i >= text.length ? 'The text ends too soon' : `Unexpected ${JSON.stringify(c)}`);
    i += m![0].length;
  };
  value('');
  ws();
  if (i < text.length) fail('Text after the end');
  return out;
}

/** The line of pointer, or of its nearest parent that exists (a missing key points at its object). */
export function lineOf(lines: Map<string, number>, pointer: string): number {
  for (let p = pointer; ; p = p.slice(0, p.lastIndexOf('/'))) {
    const l = lines.get(p);
    if (l !== undefined) return l;
    if (!p) return 1;
  }
}

/** Parse a draft: the value, or the syntax error with its line. */
export function parseDraft(text: string): { value: unknown; lines: Map<string, number> } | { error: JsonSyntaxError } {
  try {
    const lines = pointerLines(text);
    return { value: JSON.parse(text), lines };
  } catch (e) {
    if (e && typeof e === 'object' && 'line' in e) return { error: e as JsonSyntaxError };
    return { error: { line: 1, message: String(e) } };
  }
}
