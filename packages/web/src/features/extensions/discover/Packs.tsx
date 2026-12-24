/**
 * Discover's "Recommended by the developer": packs that install in one go,
 * and Share my setup, which saves the picked extensions, skills and settings
 * to a file another Conclave can add from (core catalog/setup-file.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogItemDto } from '@conclave/core/client';
import { EXTENSION_PACKS } from '@conclave/core/catalog/packs';
import { parseSetupFile } from '@conclave/core/catalog/setup-file';
import { reloadConfig, toast, updateConfig, useHub } from '@/store/store';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';
import { useIsMobile } from '@/lib/hooks';
import { saveFile } from '@/lib/saveFile';
import { cn } from '@/lib/text';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Field';
import { Dialog } from '@/components/ui/Overlay';
import { LoadingRows } from '@/components/ui/EmptyState';
import { SectionHeading, TextAction } from '@/components/ui/Section';
import { StateWord } from '@/components/ui/List';
import { errText } from '@/features/settings/parts';
import { packIds, ROW_TONE, ROW_WORD, type Row } from '@/features/onboarding/packs';
import { buildSetupFile, importEntries, itemEntry, loadEntries, shareable, type Entry, type EntryGroup, type RunEntry, type Shareable } from './setup';

const NO_KEYS: string[] = [];
const deps = { preview: (r: Parameters<ReturnType<typeof api>['catalogPreview']>[0]) => api().catalogPreview(r), install: (r: Parameters<ReturnType<typeof api>['catalogInstall']>[0]) => api().catalogInstall(r) };

type Picked = { title: string; note?: string; entries: RunEntry[] };

export function PacksSection({ onDone }: { onDone: () => void }) {
  const saved = useHub((s) => s.secrets?.values) ?? NO_KEYS;
  const [items, setItems] = useState<Record<string, CatalogItemDto>>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const [adding, setAdding] = useState<Picked | null>(null);
  const [sharing, setSharing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    loadEntries(api(), packIds(EXTENSION_PACKS.map((p) => p.id)))
      .then((r) => alive && (setItems(r), setError(undefined)))
      .catch((e) => alive && setError(errText(e)));
    return () => {
      alive = false;
    };
  }, [tick]);

  const openFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const file = parseSetupFile(await f.text());
      const [found, plugins, skills] = await Promise.all([loadEntries(api(), file.items), api().plugins(), api().learnedSkills()]);
      setAdding({
        title: 'Add from a setup file',
        note: `${f.name}. Add only from someone you trust: skills tell your agents what to do. Entries from outside Conclave's own list start unticked.`,
        entries: importEntries(file, found, plugins, skills, saved, { ...deps, addSkill: (s) => api().addLearnedSkill(s), updateConfig }),
      });
    } catch (e) {
      toast({ title: errText(e), level: 'error' });
    }
  };

  return (
    <section aria-labelledby="disc-packs-h">
      <SectionHeading id="disc-packs-h" count={EXTENSION_PACKS.length}>
        Recommended by the developer
      </SectionHeading>
      <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 border-b border-rule py-2.5 text-[12.5px] leading-[1.45] text-fg-3 phone:text-[13px]">
        <span className="flex-1 phone:basis-full">Whole sets, added in one go.</span>
        <TextAction label="Share my setup" onClick={() => setSharing(true)} />
        <TextAction label="Add from a file" onClick={() => input.current?.click()} />
      </p>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          void openFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {error && <p className="m-0 py-2.5 text-[13px] text-fault">Could not load the packs. {error}</p>}
      <div className="rows">
        {EXTENSION_PACKS.map((p) => {
          const known = p.items.flatMap((id) => (items?.[id] ? [items[id]] : []));
          const have = known.filter((i) => i.installed).length;
          const all = known.length > 0 && have === known.length;
          return (
            <div key={p.id} className="flex items-start gap-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[14px] font-medium text-fg phone:text-[15px]">{p.name}</p>
                <p className="m-0 mt-0.5 text-[13px] leading-[1.45] text-fg-2 phone:text-[14px]">{p.line}</p>
                <p className="m-0 mt-0.5 text-[12px] text-fg-3 phone:text-[13px]">
                  {plural(p.items.length, 'extension')}
                  {have > 0 && !all ? `, ${have} already added` : ''}
                </p>
              </div>
              <Button
                variant="quiet"
                size="sm"
                disabled={!known.length || all}
                aria-label={all ? `${p.name} is added` : `Add ${p.name}`}
                onClick={() => setAdding({ title: `Add ${p.name}`, entries: known.map((i) => itemEntry(i, saved, deps)) })}
              >
                {all ? 'Added' : 'Add'}
              </Button>
            </div>
          );
        })}
      </div>
      <AddDialog
        what={adding}
        onClose={(ran) => {
          setAdding(null);
          if (!ran) return;
          setTick((t) => t + 1);
          void reloadConfig().catch(() => undefined);
          onDone();
        }}
      />
      <ShareDialog open={sharing} onClose={() => setSharing(false)} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// The list both dialogs show
// ---------------------------------------------------------------------------

const GROUPS: EntryGroup[] = ['Extensions', 'Other plugins', 'Skills your agents wrote', 'Skills from their agents', 'Settings'];

function EntryList({ entries, picked, onPick, rows }: { entries: Entry[]; picked: Set<string>; onPick: (next: Set<string>) => void; rows?: Record<string, Row> }) {
  const [reading, setReading] = useState<string>();
  const set = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    onPick(next);
  };
  return (
    <div className="space-y-5 pt-2">
      {GROUPS.map((g) => {
        const list = entries.filter((e) => e.group === g && (!rows || rows[e.id]));
        if (!list.length) return null;
        const free = list.filter((e) => !e.have).map((e) => e.id);
        const all = free.every((id) => picked.has(id));
        return (
          <section key={g}>
            <SectionHeading as="h3" count={list.length} right={!rows && free.length > 1 ? <TextAction label={all ? 'Untick all' : 'Tick all'} onClick={() => set(free, !all)} /> : undefined}>
              {g}
            </SectionHeading>
            <div className="rows">
              {list.map((e) => {
                const row = rows?.[e.id];
                const why = row && (row.state === 'skipped' || row.state === 'failed') ? row.why : row?.state === 'done' ? row.note : undefined;
                return (
                  <div key={e.id} className="py-2.5">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        {row ? (
                          <>
                            <p className="m-0 text-[14px] text-fg phone:text-[15px]">{e.name}</p>
                            {why && <p className={cn('m-0 mt-0.5 text-[12px] leading-[1.45] phone:text-[13px]', row.state === 'failed' ? 'text-fault' : 'text-fg-3')}>{why}</p>}
                          </>
                        ) : (
                          <Checkbox
                            checked={picked.has(e.id)}
                            disabled={e.have}
                            onChange={(v) => set([e.id], v)}
                            label={<span className="text-[14px] phone:text-[15px]">{e.name}</span>}
                            description={e.detail && <span className={cn('text-[12.5px] text-fg-3 phone:text-[13px]', g !== 'Other plugins' && 'line-clamp-2')}>{e.detail}</span>}
                          />
                        )}
                      </div>
                      {row ? (
                        <StateWord tone={ROW_TONE[row.state]} live={row.state === 'installing'} className="shrink-0">
                          {ROW_WORD[row.state]}
                        </StateWord>
                      ) : e.have ? (
                        <span className="shrink-0 text-[12.5px] text-fg-3">added</span>
                      ) : (
                        e.text && <TextAction className="shrink-0" label={reading === e.id ? 'Hide' : 'Read'} onClick={() => setReading(reading === e.id ? undefined : e.id)} />
                      )}
                    </div>
                    {!row && reading === e.id && <pre className="m-0 mt-2 max-h-64 overflow-auto rounded-[var(--r-2)] bg-sunk p-3 font-mono text-[12px] leading-[1.5] whitespace-pre-wrap text-fg-2">{e.text}</pre>}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const ticked = (entries: Entry[]) => new Set(entries.filter((e) => e.on && !e.have).map((e) => e.id));

// ---------------------------------------------------------------------------
// Add a pack, or what a file holds
// ---------------------------------------------------------------------------

function AddDialog({ what, onClose }: { what: Picked | null; onClose: (ran: boolean) => void }) {
  const size = useIsMobile() ? 'touch' : 'md';
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState<Record<string, Row>>();
  const [busy, setBusy] = useState(false);
  // the last list stays while the dialog closes
  const last = useRef<Picked | null>(null);
  if (what) last.current = what;
  const shown = last.current;
  useEffect(() => {
    if (!what) return;
    setPicked(ticked(what.entries));
    setRows(undefined);
  }, [what]);

  const run = async () => {
    const todo = what!.entries.filter((e) => picked.has(e.id));
    setBusy(true);
    setRows(Object.fromEntries(todo.map((e) => [e.id, { state: 'waiting' } as Row])));
    for (const e of todo) await e.run((row) => setRows((r) => ({ ...r, [e.id]: row })));
    setBusy(false);
  };
  const count = (s: Row['state']) => Object.values(rows ?? {}).filter((r) => r.state === s).length;

  return (
    <Dialog
      open={!!what}
      onClose={busy ? () => undefined : () => onClose(!!rows)}
      title={shown?.title}
      description={shown?.note}
      width={560}
      footerRule
      footer={
        rows && !busy ? (
          <Button variant="solid" size={size} onClick={() => onClose(true)}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="quiet" size={size} disabled={busy} onClick={() => onClose(false)}>
              Cancel
            </Button>
            <Button variant="solid" size={size} busy={busy ? 'Adding' : false} disabled={!picked.size} onClick={() => void run()}>
              {picked.size ? `Add ${picked.size}` : 'Add'}
            </Button>
          </>
        )
      }
    >
      {shown && <EntryList entries={shown.entries} picked={picked} onPick={setPicked} rows={rows} />}
      {rows && !busy && (
        <p role="status" className="m-0 mt-4 text-[13px] text-fg-2 phone:text-[14px]">
          {count('done')} added, {count('skipped')} skipped, {count('failed')} failed.{count('skipped') > 0 ? ' Search a skipped one here to add it with its key or program.' : ''}
        </p>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Share my setup
// ---------------------------------------------------------------------------

function ShareDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const size = useIsMobile() ? 'touch' : 'md';
  const config = useHub((s) => s.config);
  const [share, setShare] = useState<Shareable>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setShare(undefined);
    setError(undefined);
    Promise.all([loadEntries(api(), 'installed'), api().plugins(), api().learnedSkills()])
      .then(([items, plugins, skills]) => {
        if (!alive) return;
        const s = shareable(Object.values(items), plugins, skills, config);
        setShare(s);
        setPicked(ticked(s.entries));
      })
      .catch((e) => alive && setError(errText(e)));
    return () => {
      alive = false;
    };
    // the list is read when the dialog opens; a config change under it must not reset the ticks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const ownSkills = useMemo(() => [...picked].some((id) => id.startsWith('skill ')), [picked]);

  const download = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const file = await buildSetupFile(share!, picked, config, api(), Date.now());
      await saveFile(`conclave-setup-${new Date(file.createdAt).toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
      toast({ title: 'Setup file saved. The other hub adds it in Extensions > Discover > Add from a file.' });
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Share my setup"
      description="Tick what goes in the file. Keys, sign-ins, permissions and hooks never do."
      width={560}
      footerRule
      footer={
        <>
          <Button variant="quiet" size={size} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="solid" size={size} busy={busy ? 'Preparing' : false} disabled={!share || !picked.size} onClick={() => void download()}>
            {picked.size ? `Download ${picked.size}` : 'Download'}
          </Button>
        </>
      }
    >
      <LoadingRows loading={!share && !error} rows={5} />
      {ownSkills && <p className="m-0 mb-4 text-[13px] leading-[1.5] text-warn phone:text-[14px]">Skills your agents wrote can name your machines, paths and projects. Read them in Extensions &gt; Skills before you send the file.</p>}
      {share && <EntryList entries={share.entries} picked={picked} onPick={setPicked} />}
      {share && (
        <p className="m-0 mt-4 text-[12.5px] leading-[1.5] text-fg-3 phone:text-[13px]">
          Skills and MCP servers you added by hand are not in this list.{share.leftOut.length ? ` Left out, with no public source: ${share.leftOut.join(', ')}.` : ''}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 mt-3 text-[13px] text-fault phone:text-[14px]">
          {error}
        </p>
      )}
    </Dialog>
  );
}
