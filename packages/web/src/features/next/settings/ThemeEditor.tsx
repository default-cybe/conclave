/**
 * The theme editor at /settings/appearance/<id> (r8 DESIGN.md §4.10): the
 * pack's files at the left, the text in the middle with its problems under
 * it, the Reference (slots, ids, tokens, icons) at the right. Every valid
 * draft previews on the whole app until Save or Revert. Built-ins open read
 * only. A phone gets one column with Files and Reference as sheets.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { navigate as browserNavigate } from 'wouter/use-browser-location';
import { ChevronLeft, Trash2, Upload } from 'lucide-react';
import { toast, useHub } from '@/store/store';
import { useIsMobile } from '@/lib/hooks';
import { useNext } from '@/lib/next';
import { Sheet } from '@/components/ui';
import { usePageHeader } from '@/components/ui/Page';
import { duplicateTheme, isDirty, packPatch, placeFile, TEXT_FILE, toBase64 } from './packfiles';
import { lineOf, parseDraft } from './pointer';
import { BUILTIN_IDS, choosePack, getPack, useActivePack, listPacks, packFile, patchPack, previewPack, putPack, reference, validatePack, type PackDetail, type Problem, type Resolved } from './packs';
import { editPath } from './ThemesGroup';
import './settings.css';

const BACK = '/settings/appearance';
type Files = Record<string, string>;
/** A problem with the line it points at (theme.json only; other files list without one). */
type Shown = Problem & { line?: number };

/** Text of each text file; b64:/sha: markers for binaries (new upload / unchanged on the hub). */
async function loadFiles(id: string, d: PackDetail): Promise<Files> {
  const out: Files = { 'theme.json': JSON.stringify(d.theme, null, 2) };
  await Promise.all(
    d.files
      .filter((f) => f.path !== 'theme.json')
      .map(async (f) => {
        out[f.path] = TEXT_FILE.test(f.path) ? await (await packFile(id, f.path, d.rev)).text() : `sha:${f.sha256}`;
      }),
  );
  return out;
}

export function ThemeEditor({ id }: { id: string }) {
  const next = useNext();
  const active = useActivePack();
  const phone = useIsMobile();
  const [detail, setDetail] = useState<PackDetail>();
  const [loadError, setLoadError] = useState<string>();
  const [saved, setSaved] = useState<Files>({});
  const [draft, setDraft] = useState<Files>({});
  const [file, setFile] = useState('theme.json');
  const [problems, setProblems] = useState<Shown[]>([]);
  const [live, setLive] = useState(true);
  const [good, setGood] = useState<Resolved | null>(null);
  const [sheet, setSheet] = useState<'files' | 'ref'>();
  const [busy, setBusy] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const readOnly = !detail || BUILTIN_IDS.includes(id);
  const dirty = isDirty(saved, draft);
  const name = String(detail?.theme.name ?? id);
  usePageHeader(name, BACK);

  useEffect(() => {
    let alive = true;
    getPack(id)
      .then(async (d) => {
        const f = await loadFiles(id, d);
        if (!alive) return;
        setDetail(d);
        setSaved(f);
        setDraft(f);
      })
      .catch((e: Error) => alive && setLoadError(e.message));
    return () => {
      alive = false;
      previewPack(null);
    };
  }, [id]);

  // the draft is checked 300 ms after the last key: syntax here, the rest by the hub's dry run
  useEffect(() => {
    if (!detail) return;
    const t = setTimeout(async () => {
      const p = parseDraft(draft['theme.json'] ?? '');
      if ('error' in p) return setProblems([{ path: '', message: p.error.message, severity: 'error', line: p.error.line }]);
      const changed = packPatch(saved, draft).files ?? {};
      const files = Object.fromEntries(Object.entries(changed).filter((e): e is [string, string] => e[1] !== null));
      try {
        const r = await validatePack({ theme: p.value as Record<string, unknown>, files, base: id });
        // files kept on the hub are not resent; an older dry run calls them missing
        const missing = (m: Problem) => Object.keys(draft).some((k) => m.message.includes(k)) && /missing|not found|does not exist|no such/i.test(m.message);
        const errors = r.errors.filter((m) => !missing(m));
        setProblems([...errors, ...r.warnings].map((m) => ({ ...m, line: m.path.startsWith('/') || m.path === '' ? lineOf(p.lines, m.path) : undefined })));
        if (!errors.length && r.resolved) setGood(r.resolved);
      } catch (e) {
        setProblems([{ path: '', message: `Could not check: ${(e as Error).message}`, severity: 'warning' }]);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [draft, saved, detail, id]);

  // a valid draft shows on the whole app; an invalid one keeps the last good preview
  useEffect(() => previewPack(live && dirty ? good : null), [live, dirty, good]);

  // closing the tab with changes asks first
  useEffect(() => {
    if (!dirty) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [dirty]);

  // without Next (Classic, a member) this address is Appearance; wait for /api/me before deciding
  const known = useHub((s) => s.me !== undefined);
  useEffect(() => {
    if (known && !next) browserNavigate(BACK, { replace: true });
  }, [known, next]);

  const lines = useMemo(() => (draft[file] ?? '').split('\n').length, [draft, file]);
  if (!next) return null;

  const leave = () => {
    if (dirty && !confirm('Leave without saving? Your changes to this theme are lost.')) return;
    browserNavigate(BACK);
  };
  const save = async () => {
    setBusy(true);
    try {
      await patchPack(id, packPatch(saved, draft));
      setSaved(draft);
      toast({ title: 'Saved', body: active === id ? undefined : 'Use this theme to see it everywhere.' });
    } catch (e) {
      toast({ title: 'Could not save', body: (e as Error).message, level: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const use = () => void listPacks().then((all) => choosePack(id, all), (e: Error) => toast({ title: 'Could not use it', body: e.message, level: 'error' }));
  const duplicateToEdit = async () => {
    const all = await listPacks();
    const theme = duplicateTheme({ id, name, builtin: true }, all.map((p) => p.id));
    await putPack(theme.id as string, { theme, files: {} }).then(
      () => browserNavigate(editPath(theme.id as string)),
      (e: Error) => toast({ title: 'Could not duplicate', body: e.message, level: 'error' }),
    );
  };

  const jump = (line?: number) => {
    const ta = text.current;
    if (!ta || !line) return;
    if (file !== 'theme.json') setFile('theme.json');
    const v = draft['theme.json'] ?? '';
    let at = 0;
    for (let n = 1; n < line; n++) at = v.indexOf('\n', at) + 1;
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(at, Math.max(at, v.indexOf('\n', at)));
      ta.scrollTop = (line - 4) * parseFloat(getComputedStyle(ta).lineHeight || '18');
    });
  };
  const insert = (s: string) => {
    const ta = text.current;
    if (readOnly || !ta || !TEXT_FILE.test(file)) return void navigator.clipboard?.writeText(s).then(() => toast({ title: `Copied ${s}` }));
    const { selectionStart: a, selectionEnd: b, value } = ta;
    setDraft({ ...draft, [file]: value.slice(0, a) + s + value.slice(b) });
    requestAnimationFrame(() => ta.setSelectionRange(a + s.length, a + s.length));
  };
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab' && !e.shiftKey && !readOnly) {
      e.preventDefault();
      insert('  ');
    } else if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      if (dirty && !readOnly) void save();
    }
  };
  const add = async (fl: FileList | File[] | null) => {
    const next = { ...draft };
    for (const f of fl ?? []) {
      const path = placeFile(f.name);
      if (!path) {
        toast({ title: `${f.name}: a theme takes fonts, SVG icons, images, HTML panels and CSS.`, level: 'error' });
        continue;
      }
      next[path] = TEXT_FILE.test(path) ? await f.text() : `b64:${toBase64(new Uint8Array(await f.arrayBuffer()))}`;
    }
    setDraft(next);
  };

  if (loadError) return <p className="m-0 text-[13px] text-fault">Could not open {id}: {loadError}</p>;
  if (!detail) return <p className="m-0 text-[13px] text-fg-3">Opening {id}…</p>;

  const paths = Object.keys(draft).sort((a, b) => (a === 'theme.json' ? -1 : b === 'theme.json' ? 1 : a.localeCompare(b)));
  const isText = TEXT_FILE.test(file);
  const errors = problems.filter((p) => p.severity === 'error').length;

  const fileList = (
    <div className="nx-ed-files" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void add([...e.dataTransfer.files]))}>
      <div className="nx-ed-h">Files</div>
      <ul role="listbox" aria-label="Files">
        {paths.map((p) => (
          <li key={p} role="option" aria-selected={p === file}>
            <button type="button" onClick={() => (setFile(p), setSheet(undefined))} data-changed={saved[p] !== draft[p] || undefined}>
              {p}
            </button>
            {!readOnly && p !== 'theme.json' && (
              <button type="button" className="nx-ed-del" aria-label={`Delete ${p}`} onClick={() => setDraft(Object.fromEntries(Object.entries(draft).filter(([k]) => k !== p)))}>
                <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <label className="nx-ed-up">
          <Upload className="size-3.5" strokeWidth={1.75} aria-hidden />
          Add files
          <input
            type="file"
            multiple
            hidden
            onChange={(e) => {
              // copy first: clearing value empties the live FileList before add() reads past its first await
              const fl = [...(e.target.files ?? [])];
              e.target.value = '';
              void add(fl);
            }}
          />
        </label>
      )}
    </div>
  );
  const ref = <ReferenceList onPick={insert} />;

  return (
    <div className="nx-ed" data-phone={phone || undefined}>
      <div className="nx-ed-bar">
        {!phone && (
          <button type="button" className="nx-tool" onClick={leave}>
            <ChevronLeft className="size-3.5" strokeWidth={2} aria-hidden />
            Themes
          </button>
        )}
        <span className="nx-ed-title">
          {dirty && live && good ? 'Previewing ' : ''}
          <b>{name}</b>
          {readOnly && ' · read only'}
        </span>
        {phone && (
          <>
            <button type="button" className="nx-tool" onClick={() => setSheet('files')}>
              Files
            </button>
            <button type="button" className="nx-tool" onClick={() => setSheet('ref')}>
              Reference
            </button>
          </>
        )}
        {readOnly ? (
          <button type="button" className="nx-tool" data-primary onClick={() => void duplicateToEdit()}>
            Duplicate to edit
          </button>
        ) : (
          <>
            <label className="nx-ed-live">
              <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
              Live preview
            </label>
            <button type="button" className="nx-tool" disabled={!dirty} onClick={() => setDraft(saved)}>
              Revert
            </button>
            <button type="button" className="nx-tool" data-primary disabled={!dirty || errors > 0 || busy} onClick={() => void save()}>
              {busy ? 'Saving' : 'Save'}
            </button>
            {active !== id && (
              <button type="button" className="nx-tool" disabled={dirty} title={dirty ? 'Save first' : undefined} onClick={use}>
                Use this theme
              </button>
            )}
          </>
        )}
      </div>
      <div className="nx-ed-body">
        {!phone && fileList}
        <div className="nx-ed-main">
          <div className="nx-ed-h">{file}</div>
          {isText ? (
            <div className="nx-ed-text">
              <div ref={gutter} className="nx-ed-gutter" aria-hidden>
                {Array.from({ length: lines }, (_, i) => (
                  <div key={i} data-bad={problems.some((p) => p.line === i + 1 && p.severity === 'error' && file === 'theme.json') || undefined}>
                    {i + 1}
                  </div>
                ))}
              </div>
              <textarea
                ref={text}
                value={draft[file] ?? ''}
                readOnly={readOnly}
                spellCheck={false}
                aria-label={file}
                onKeyDown={onKey}
                onScroll={(e) => gutter.current && (gutter.current.scrollTop = e.currentTarget.scrollTop)}
                onChange={(e) => setDraft({ ...draft, [file]: e.target.value })}
              />
            </div>
          ) : (
            <p className="nx-ed-bin">{draft[file]?.startsWith('b64:') ? 'New file, sent on Save.' : 'Kept on the hub. Delete it or add a file with the same name to replace it.'}</p>
          )}
          <div className="nx-ed-probs" aria-live="polite">
            <div className="nx-ed-h">{problems.length ? `${errors} ${errors === 1 ? 'problem' : 'problems'}${problems.length > errors ? `, ${problems.length - errors} ${problems.length - errors === 1 ? 'note' : 'notes'}` : ''}` : 'No problems'}</div>
            <ul>
              {problems.map((p, i) => (
                <li key={i} data-warn={p.severity === 'warning' || undefined}>
                  <button type="button" onClick={() => jump(p.line)} disabled={!p.line}>
                    {p.line !== undefined && <span className="nx-ed-ln">{p.line}</span>}
                    <span>
                      {p.path && <code>{p.path}</code>} {p.message}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
        {!phone && <div className="nx-ed-ref">{ref}</div>}
      </div>
      {phone && (
        <Sheet open={!!sheet} onClose={() => setSheet(undefined)} title={sheet === 'files' ? 'Files' : 'Reference'}>
          {sheet === 'files' ? fileList : ref}
        </Sheet>
      )}
    </div>
  );
}

/** GET /reference, shown as it comes: each block a heading, each id a button that inserts it. */
function ReferenceList({ onPick }: { onPick: (s: string) => void }) {
  const [r, setR] = useState<Record<string, unknown>>();
  const [err, setErr] = useState<string>();
  const [q, setQ] = useState('');
  useEffect(() => void reference().then(setR, (e: Error) => setErr(e.message)), []);
  if (err) return <p className="nx-ed-bin">Reference not available: {err}</p>;
  if (!r) return <p className="nx-ed-bin">Loading…</p>;
  const items = (v: unknown): Array<{ id: string; label?: string; sub?: string; def?: string[] }> => {
    if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? { id: x } : { id: String(x?.id ?? x?.name ?? ''), label: x?.label, sub: Array.isArray(x?.default) ? x.default.join(', ') : x?.kind, def: Array.isArray(x?.default) ? x.default.map(String) : undefined })).filter((x) => x.id);
    if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => ({ id: k, label: typeof x === 'string' ? x : (x as { label?: string })?.label }));
    return [];
  };
  const needle = q.trim().toLowerCase();
  return (
    <div className="nx-ed-refs">
      <input className="nx-ed-q" placeholder="Find a slot, id or token" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find in reference" />
      {Object.entries(r).map(([k, v]) => {
        const list = items(v).filter((x) => !needle || x.id.toLowerCase().includes(needle) || x.label?.toLowerCase().includes(needle));
        if (!list.length) return null;
        return (
          <details key={k} open={!!needle}>
            <summary className="nx-ed-h">
              {k} <span>{list.length}</span>
            </summary>
            <ul>
              {list.map((x) => (
                <li key={x.id}>
                  {/* a slot inserts itself with its current list, ready to reorder or move items */}
                  <button type="button" onClick={() => onPick(x.def ? `"${x.id}": ${JSON.stringify(x.def)}` : `"${x.id}"`)} title={x.sub}>
                    <code>{x.id}</code>
                    {x.label && x.label !== x.id && <span>{x.label}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}
