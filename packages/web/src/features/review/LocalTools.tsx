/**
 * Local tools for the Security desk and the review desk: encoders, decoders
 * and hashes, lookup links, a JSON formatter, a time / Unix converter and a
 * side-by-side text diff. Everything runs in this tab: no eval, no network, no
 * storage, no clipboard reads. A site learns a looked up value only when its
 * link is opened. Inputs are dropped on close, on a new `sessionKey` and on
 * unmount.
 */
import { useEffect, useRef, useState } from 'react';
import { Wrench } from 'lucide-react';
import { Button, Dialog, Help, Input, Segmented, Select, Textarea } from '@/components/ui';
import { useCopy } from '@/lib/hooks';
import { makeDiff } from '@/lib/text';
import { CODEC_MAX_CHARS, detect, indentJson, lookup, OPS, RESOURCES, runOp, type Detection, type Lookup, type Op, type Result } from './codec';

export const JSON_MAX_CHARS = 200_000;
export const TIME_MAX_CHARS = 64;
export const DIFF_MAX_CHARS = 50_000;
// 500 x 500 stays under makeDiff's LCS limit, so the diff is real, not all-removed/all-added
export const DIFF_MAX_LINES = 500;

export function formatJson(text: string, indent: 0 | 2 = 2): Result<string> {
  if (!text.trim()) return { ok: false, error: 'Paste some JSON first.' };
  if (text.length > JSON_MAX_CHARS) return { ok: false, error: `Too long: the limit is ${JSON_MAX_CHARS.toLocaleString('en-US')} characters.` };
  try {
    const value = indent ? indentJson(text) : JSON.stringify(JSON.parse(text));
    return value === undefined ? { ok: false, error: 'Nested too deep to format.' } : { ok: true, value };
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${(e as Error).message}` };
  }
}

export interface TimeView {
  iso: string;
  local: string;
  seconds: number;
  millis: number;
}

/** A Unix time (12+ digits read as milliseconds, fewer as seconds) or a date string. */
export function convertTime(text: string): Result<TimeView> {
  const t = text.trim();
  if (!t) return { ok: false, error: 'Type a Unix time or a date.' };
  if (t.length > TIME_MAX_CHARS) return { ok: false, error: `Too long, the limit is ${TIME_MAX_CHARS} characters.` };
  let ms: number;
  if (/^-?\d+(\.\d+)?$/.test(t)) {
    const n = Number(t);
    ms = t.replace(/^-/, '').split('.')[0].length >= 12 ? n : n * 1000;
  } else {
    ms = Date.parse(t);
  }
  const d = new Date(Math.trunc(ms));
  if (!Number.isFinite(ms) || Number.isNaN(d.getTime())) return { ok: false, error: 'Not a time this can read. Try 1700000000 or 2026-01-31T12:00:00Z.' };
  return { ok: true, value: { iso: d.toISOString(), local: d.toString(), seconds: Math.floor(d.getTime() / 1000), millis: d.getTime() } };
}

export interface DiffRow {
  left?: { no: number; text: string };
  right?: { no: number; text: string };
  kind: 'same' | 'changed' | 'removed' | 'added';
}

/** Side-by-side rows: removed and added runs are paired line by line. */
export function sideBySide(a: string, b: string): Result<DiffRow[]> {
  for (const s of [a, b]) {
    if (s.length > DIFF_MAX_CHARS) return { ok: false, error: `Too long: each side holds at most ${DIFF_MAX_CHARS.toLocaleString('en-US')} characters.` };
    if (s.split('\n').length > DIFF_MAX_LINES) return { ok: false, error: `Too many lines: each side holds at most ${DIFF_MAX_LINES}.` };
  }
  const lines = makeDiff(a.replace(/\r/g, ''), b.replace(/\r/g, '')).split('\n').slice(3);
  const rows: DiffRow[] = [];
  let l = 1;
  let r = 1;
  let i = 0;
  while (i < lines.length) {
    if (lines[i][0] === ' ') {
      rows.push({ kind: 'same', left: { no: l++, text: lines[i].slice(1) }, right: { no: r++, text: lines[i].slice(1) } });
      i++;
      continue;
    }
    const del: string[] = [];
    const add: string[] = [];
    while (i < lines.length && lines[i][0] !== ' ') (lines[i][0] === '-' ? del : add).push(lines[i++].slice(1));
    for (let k = 0; k < Math.max(del.length, add.length); k++) {
      const left = k < del.length ? { no: l++, text: del[k] } : undefined;
      const right = k < add.length ? { no: r++, text: add[k] } : undefined;
      rows.push({ kind: left && right ? 'changed' : left ? 'removed' : 'added', left, right });
    }
  }
  return { ok: true, value: rows };
}

type Tool = 'convert' | 'lookup' | 'json' | 'time' | 'diff';

// fields stop one past a cap, so a big paste shows the limit error instead of being cut silently
const over = (cap: number) => cap + 1;

const FIELD = { autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false } as const;

function ConvertTool() {
  const [text, setText] = useState('');
  const [op, setOp] = useState<Op | 'auto'>('auto');
  const [out, setOut] = useState<Result<Detection> | null>(null);
  // the step being looked at; null is the last one
  const [at, setAt] = useState<number | null>(null);
  const [copied, copy] = useCopy();
  useEffect(() => {
    setAt(null);
    if (!text) return setOut(null);
    // an older result can finish after a newer one: only the last counts
    let live = true;
    const run = op === 'auto' ? detect(text) : runOp(op, text).then((r): Result<Detection> => (r.ok ? { ok: true, value: { steps: [], text: r.value } } : r));
    void run.then((r) => live && setOut(r));
    return () => {
      live = false;
    };
  }, [op, text]);
  const steps = out?.ok ? out.value.steps : [];
  const current = at ?? steps.length - 1;
  const shown = out?.ok ? (steps[current]?.text ?? out.value.text) : '';
  // automatic with nothing decoded has nothing new to show
  const decoded = out?.ok && (op !== 'auto' || steps.length > 0);
  return (
    <div className="flex flex-col gap-2">
      <Select aria-label="Operation" value={op} onChange={(e) => setOp(e.target.value as Op | 'auto')}>
        <option value="auto">Detect automatically</option>
        {OPS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
      <Textarea mono aria-label="Text to convert" placeholder="Paste text here" value={text} maxLength={over(CODEC_MAX_CHARS)} invalid={out?.ok === false} onChange={(e) => setText(e.target.value)} {...FIELD} />
      {out && !out.ok && (
        <Help error>
          <span role="alert">{out.error}</span>
        </Help>
      )}
      {steps.length > 0 && (
        <p role="status" aria-label="Decode steps" className="m-0 flex flex-wrap items-center gap-x-1 gap-y-1 text-[12px] text-fg-3 phone:gap-y-5 phone:text-[13px]">
          {steps.map((s, i) => (
            <span key={i} className="inline-flex items-center">
              {steps.length === 1 ? (
                s.name
              ) : (
                <Button size="sm" variant="quiet" aria-pressed={i === current} className={i === current ? '!px-1 bg-hover !text-fg' : '!px-1'} onClick={() => setAt(i)}>
                  {s.name}
                </Button>
              )}
              {i < steps.length - 1 && ', '}
            </span>
          ))}
        </p>
      )}
      {out?.ok && op === 'auto' && (out.value.found || !steps.length) && (
        <p role="status" className="m-0 text-[12px] leading-[1.4] text-fg-3 phone:text-[13px]">
          {out.value.found ?? 'No encoding recognised. Pick one above to force it.'}
        </p>
      )}
      {decoded && (
        <>
          <pre aria-label="Converted text" className="max-h-[40vh] select-all overflow-auto rounded-[var(--r-1)] border border-rule px-2.5 py-2 font-mono text-[12.5px] whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
            {shown}
          </pre>
          <div>
            <Button size="sm" onClick={() => copy(shown)}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function SiteLinks({ links }: Pick<Lookup, 'links'>) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[13px] phone:gap-y-3 phone:text-[14px]">
      {links.map((l) => (
        <li key={l.url}>
          <a href={l.url} target="_blank" rel="noopener noreferrer" className="link">
            {l.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

function LookupTool() {
  const [text, setText] = useState('');
  const found = lookup(text);
  return (
    <div className="flex flex-col gap-3">
      <Input type="text" mono aria-label="Value to look up" placeholder="CVE, CWE, domain, hash or product" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} {...FIELD} />
      {found && (
        <section aria-label="Lookup links" className="flex flex-col gap-2">
          <h3 role="status" className="m-0 text-[13px] font-medium text-fg phone:text-[14px]">
            {found.kind}
          </h3>
          <SiteLinks links={found.links} />
          <Help>Opening a link sends that value to the site.</Help>
        </section>
      )}
      <div className="mt-1 flex flex-col gap-3 border-t border-rule pt-3">
        {RESOURCES.map((g) => (
          <section key={g.kind} aria-label={g.kind}>
            <h3 className="m-0 mb-1.5 text-[12px] font-[450] text-fg-3 phone:text-[13px]">{g.kind}</h3>
            <SiteLinks links={g.links} />
          </section>
        ))}
      </div>
    </div>
  );
}

function JsonTool() {
  const [text, setText] = useState('');
  const [out, setOut] = useState<Result<string> | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <Textarea mono aria-label="JSON input" placeholder='{"paste": "JSON here"}' value={text} maxLength={over(JSON_MAX_CHARS)} invalid={out?.ok === false} onChange={(e) => setText(e.target.value)} {...FIELD} />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setOut(formatJson(text, 2))}>
          Format
        </Button>
        <Button size="sm" variant="quiet" onClick={() => setOut(formatJson(text, 0))}>
          Minify
        </Button>
      </div>
      {out && !out.ok && (
        <Help error>
          <span role="alert">{out.error}</span>
        </Help>
      )}
      {out?.ok && (
        <pre aria-label="JSON output" className="max-h-[40vh] select-all overflow-auto rounded-[var(--r-1)] border border-rule px-2.5 py-2 font-mono text-[12.5px] text-fg">
          {out.value}
        </pre>
      )}
    </div>
  );
}

function TimeTool() {
  const [text, setText] = useState('');
  const res = text.trim() ? convertTime(text) : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Input type="text" mono aria-label="Time input" placeholder="1700000000 or 2026-01-31T12:00:00Z" value={text} maxLength={over(TIME_MAX_CHARS)} className="min-w-0 flex-1" onChange={(e) => setText(e.target.value)} {...FIELD} />
        <Button size="sm" variant="quiet" onClick={() => setText(String(Math.floor(Date.now() / 1000)))}>
          Now
        </Button>
      </div>
      {res && !res.ok && (
        <Help error>
          <span role="alert">{res.error}</span>
        </Help>
      )}
      {res?.ok && (
        <dl aria-label="Converted time" className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[12.5px]">
          <dt className="text-fg-3">UTC</dt>
          <dd className="select-all text-fg">{res.value.iso}</dd>
          <dt className="text-fg-3">Local</dt>
          <dd className="select-all text-fg">{res.value.local}</dd>
          <dt className="text-fg-3">Seconds</dt>
          <dd className="select-all text-fg">{res.value.seconds}</dd>
          <dt className="text-fg-3">Millis</dt>
          <dd className="select-all text-fg">{res.value.millis}</dd>
        </dl>
      )}
    </div>
  );
}

const ROW_BG: Record<DiffRow['kind'], [string | undefined, string | undefined]> = {
  same: [undefined, undefined],
  changed: ['var(--del-bg)', 'var(--add-bg)'],
  removed: ['var(--del-bg)', undefined],
  added: [undefined, 'var(--add-bg)'],
};

function DiffTool() {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [out, setOut] = useState<Result<DiffRow[]> | null>(null);
  const cell = (c: DiffRow['left'], bg: string | undefined) => (
    <>
      <td className="w-8 select-none pr-2 text-right align-top text-fg-4" style={{ background: bg }}>
        {c?.no ?? ''}
      </td>
      <td className="whitespace-pre-wrap break-all align-top text-fg" style={{ background: bg }}>
        {c?.text ?? ''}
      </td>
    </>
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Textarea mono aria-label="Original text" placeholder="Original" value={a} maxLength={over(DIFF_MAX_CHARS)} maxRows={10} onChange={(e) => setA(e.target.value)} {...FIELD} />
        <Textarea mono aria-label="Changed text" placeholder="Changed" value={b} maxLength={over(DIFF_MAX_CHARS)} maxRows={10} onChange={(e) => setB(e.target.value)} {...FIELD} />
      </div>
      <div>
        <Button size="sm" onClick={() => setOut(sideBySide(a, b))}>
          Compare
        </Button>
      </div>
      {out && !out.ok && (
        <Help error>
          <span role="alert">{out.error}</span>
        </Help>
      )}
      {out?.ok &&
        (out.value.every((r) => r.kind === 'same') ? (
          <Help>No differences.</Help>
        ) : (
          <div className="overflow-x-auto rounded-[var(--r-1)] border border-rule">
            <table aria-label="Differences" className="w-full table-fixed border-collapse font-mono text-[12px] leading-[1.5]">
              <tbody>
                {out.value.map((r, i) => (
                  <tr key={i} data-kind={r.kind}>
                    {cell(r.left, ROW_BG[r.kind][0])}
                    {cell(r.right, ROW_BG[r.kind][1])}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}

/** A compact "Local tools" opener and its dialog. Pass the open session's id as `sessionKey` to wipe inputs when it changes. */
export function LocalTools({ sessionKey, className }: { sessionKey?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<Tool>('convert');
  // a new key remounts the tools, which drops every input and result
  const [gen, setGen] = useState(0);
  const close = () => {
    setOpen(false);
    setGen((g) => g + 1);
  };
  const lastKey = useRef(sessionKey);
  useEffect(() => {
    if (lastKey.current === sessionKey) return;
    lastKey.current = sessionKey;
    setOpen(false);
    setGen((g) => g + 1);
  }, [sessionKey]);
  return (
    <>
      <Button size="sm" variant="quiet" icon={<Wrench aria-hidden />} aria-haspopup="dialog" aria-expanded={open} className={className} onClick={() => setOpen(true)}>
        Local tools
      </Button>
      <Dialog open={open} onClose={close} title="Local tools" description="Runs only in this tab. Nothing is sent or saved, and it clears on close." width={720}>
        <div className="flex flex-col gap-3">
          <Segmented<Tool>
            label="Tool"
            value={tool}
            size="sm"
            onChange={setTool}
            options={[
              { value: 'convert', label: 'Convert' },
              { value: 'lookup', label: 'Look up' },
              { value: 'json', label: 'JSON' },
              { value: 'time', label: 'Time' },
              { value: 'diff', label: 'Diff' },
            ]}
          />
          <div key={gen}>
            <div hidden={tool !== 'convert'}>
              <ConvertTool />
            </div>
            <div hidden={tool !== 'lookup'}>
              <LookupTool />
            </div>
            <div hidden={tool !== 'json'}>
              <JsonTool />
            </div>
            <div hidden={tool !== 'time'}>
              <TimeTool />
            </div>
            <div hidden={tool !== 'diff'}>
              <DiffTool />
            </div>
          </div>
        </div>
      </Dialog>
    </>
  );
}
