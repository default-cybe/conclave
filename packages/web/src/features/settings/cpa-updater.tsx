/**
 * The CLIProxyAPI updater rows (Settings > Models > Subscriptions): the
 * version that runs with Update and Roll back, the channel (Stable or Off)
 * with the one-time trust for unsigned releases, the release that is ready
 * with its notes, and when the hub last looked.
 */
import { useCallback, useEffect, useState } from 'react';
import type { CpaUpdateState } from '@conclave/core/client';
import { api } from '@/lib/api';
import { dayTime } from '@/lib/format';
import { useIsMobile, useNow } from '@/lib/hooks';
import { toast } from '@/store/store';
import { LiveStatus } from '@/components/motion';
import { Button } from '@/components/ui/Button';
import { Radio } from '@/components/ui/Field';
import { ConfirmDialog } from '@/components/ui/Overlay';
import { Outcome, SettingRow } from './parts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The hub is mid-install here: the program is changing, or its checksums are read. */
const CHANGING: CpaUpdateState['phase'][] = ['verifying', 'swapping'];
/** Phases that read faster: the hub works on them in the background. */
const WORKING: CpaUpdateState['phase'][] = ['verifying', 'staged', 'swapping', 'watching'];
const REPO = 'https://github.com/router-for-me/CLIProxyAPI';
/** The release page of one tag. The tag is encoded, so it cannot change the address. */
export const releaseUrl = (tag: string) => `${REPO}/releases/tag/${encodeURIComponent(tag)}`;

/** The numbers in a tag: v8.1.23 gives [8, 1, 23]. An empty list for anything else. */
function parts(tag: string | undefined): number[] {
  const m = /^v?(\d+(?:\.\d+)*)/.exec(tag ?? '');
  return m ? m[1].split('.').map(Number) : [];
}

/** True when `tag` is a strictly newer x.y.z than `running` and both read as versions. */
export function isNewer(tag: string | undefined, running: string | undefined): boolean {
  const a = parts(tag);
  const b = parts(running);
  if (!a.length || !b.length) return false;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

/** The release Update offers: strictly newer than what runs, and not one that failed here. */
export function offered(s: Pick<CpaUpdateState, 'candidate' | 'running' | 'badTags'>) {
  const c = s.candidate;
  return c && isNewer(c.tag, s.running) && !s.badTags.includes(c.tag) ? c : undefined;
}

const PHASE: Record<CpaUpdateState['phase'], { word: string; tone: 'ok' | 'fault' | 'dim' | 'warn'; detail: string }> = {
  idle: { word: 'Up to date', tone: 'ok', detail: '' },
  verifying: { word: 'Verifying', tone: 'dim', detail: 'The hub reads the checksums file a second time, 10 minutes after the first. Both must match.' },
  staged: { word: 'Ready to install', tone: 'dim', detail: 'It passed its checks. Automatic installs wait for 02:00 to 06:00. A major version installs when you click Update.' },
  swapping: { word: 'Installing', tone: 'dim', detail: 'CLIProxyAPI restarts on the same port. New requests wait up to 15 seconds.' },
  watching: { word: 'Watching', tone: 'dim', detail: 'Installed. For 30 minutes the hub goes back if auth or server errors rise.' },
  rolledback: { word: 'Went back', tone: 'warn', detail: 'The earlier version runs again.' },
  failed: { word: 'Failed', tone: 'fault', detail: '' },
};

/** The major version of a tag: v8.1.23 and 8.1.23 give 8. */
export function majorOf(tag: string | undefined): number | undefined {
  const m = /^v?(\d+)/.exec(tag ?? '');
  return m ? Number(m[1]) : undefined;
}

/** What the Update dialog must say before an update starts. */
export function updateWarnings(s: Pick<CpaUpdateState, 'running' | 'candidate'>, now = Date.now()): string[] {
  const out = ['CLIProxyAPI releases are not signed. The hub checks that the download matches the checksums, not who made it.'];
  const c = s.candidate;
  if (!c || !isNewer(c.tag, s.running)) return out;
  const age = now - c.publishedAt;
  if (age < DAY) out.push(`${c.tag} came out ${age < HOUR ? `${Math.max(1, Math.round(age / 60_000))} minutes` : `${Math.round(age / HOUR)} hours`} ago, less than 24 hours. Same-day fixes and incomplete checksums are more likely.`);
  const from = majorOf(s.running);
  const to = majorOf(c.tag);
  if (from !== undefined && to !== undefined && to > from) out.push(`It is a major version (${from} to ${to}). Major versions can change the management API and how requests look.`);
  return out;
}

/** What to say after Update or Roll back. The hub can answer "failed" or "nothing to do" instead of starting. */
export function updateResult(next: CpaUpdateState, what: 'update' | 'rollback'): { title: string; level?: 'error' } {
  if (next.phase === 'failed') return { title: `Update failed. ${next.lastError ?? 'The hub log has the reason.'}`, level: 'error' };
  if (next.phase === 'verifying') return { title: 'Verifying. The hub reads the checksums again in 10 minutes, then installs.' };
  // idle and nothing newer offered: the hub did not start anything (no release found, or it is held back)
  if (next.phase === 'idle' && !offered(next)) return { title: what === 'rollback' ? 'Nothing to go back to.' : `Nothing to install yet. ${next.lastError ?? 'The hub looks for a new release again later.'}`, level: next.lastError ? 'error' : undefined };
  if (what === 'rollback') return { title: 'Went back to the earlier version.' };
  return { title: 'Update started.' };
}

export function CpaUpdater() {
  const [s, setS] = useState<CpaUpdateState | undefined>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'update' | 'rollback' | 'trust'>();
  const now = useNow();
  const size = useIsMobile() ? 'touch' : 'sm';

  const load = useCallback(async () => {
    try {
      setS(await api().cpaUpdate());
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // read the state again: every 5 s while the hub works on an update, every 30 s otherwise (its background check can find a release)
  const working = !!s && WORKING.includes(s.phase);
  useEffect(() => {
    const t = setInterval(() => void load(), working ? 5000 : 30_000);
    return () => clearInterval(t);
  }, [working, load]);

  const run = async (what: 'update' | 'rollback' | 'trust') => {
    setBusy(true);
    try {
      let next: CpaUpdateState;
      if (what === 'update') {
        // the dialog was the one-time trust; save it first, keeping the channel as it is
        if (!s?.trusted) await api().setCpaUpdateChannel({ channel: s?.channel ?? 'off', trust: true });
        // with no release known yet, an empty body asks the hub to look for the newest one
        const c = s ? offered(s) : undefined;
        next = await api().startCpaUpdate(c ? { tag: c.tag } : {});
      } else if (what === 'rollback') next = await api().rollbackCpaUpdate();
      else next = await api().setCpaUpdateChannel({ channel: 'stable', trust: true });
      setS(next);
      setError(undefined);
      if (what === 'trust') toast({ title: 'Automatic updates are on.' });
      else {
        const r = updateResult(next, what);
        toast({ title: r.title, level: r.level });
      }
      setConfirm(undefined);
    } catch (e) {
      toast({ title: `Failed. ${e instanceof Error ? e.message : String(e)}`, level: 'error' });
      void load();
    }
    setBusy(false);
  };

  const pick = (channel: CpaUpdateState['channel']) => {
    if (channel === s?.channel) return;
    // turning Stable on needs the one-time trust for unsigned releases
    if (channel === 'stable' && !s?.trusted) setConfirm('trust');
    else void (async () => {
      setBusy(true);
      try {
        setS(await api().setCpaUpdateChannel({ channel }));
      } catch (e) {
        toast({ title: `Failed. ${e instanceof Error ? e.message : String(e)}`, level: 'error' });
      }
      setBusy(false);
    })();
  };

  if (!s) return <p className="m-0 text-[14px] text-fault">{error ?? 'Reading the update state.'}</p>;
  const phase = PHASE[s.phase];
  const c = offered(s);
  // the program is changing, or being verified: Update waits. Roll back also waits, unless the hub keeps a manager lock.
  const changing = CHANGING.includes(s.phase);
  const ready = s.phase === 'idle' && !!c;
  // Update waits while the hub installs, verifies, or still watches a new version; a staged release stays clickable (a major one needs it)
  const updating = busy || changing || s.phase === 'watching';

  return (
    <>
      <div className="rows">
        <SettingRow
          label="Version"
          help={
            <>
              <Outcome word={ready ? 'Update ready' : phase.word} tone={ready ? 'warn' : phase.tone}>
                {ready ? `${c.tag} is ready to install.` : phase.detail}
              </Outcome>
              {s.lastCheck !== undefined && <> Checked {dayTime(s.lastCheck, now)}.</>}
            </>
          }
        >
          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            <span className="font-mono text-[13px] text-fg">{s.running}</span>
            <Button variant="solid" size={size} disabled={updating} onClick={() => setConfirm('update')}>
              {c ? `Update to ${c.tag}` : 'Update'}
            </Button>
            {s.canRollback && (
              <Button variant="outline" size={size} disabled={busy || changing} onClick={() => setConfirm('rollback')}>
                Roll back
              </Button>
            )}
            {working && <LiveStatus state="tool" label={phase.word} />}
          </div>
        </SettingRow>

        <div className="space-y-2.5 py-3">
          <Radio name="cpa-channel" checked={s.channel === 'stable'} onChange={() => pick('stable')} disabled={busy} label="Stable" description="Installs a release once it is 24 hours old, between 02:00 and 06:00. It goes back by itself if errors rise." />
          <Radio name="cpa-channel" checked={s.channel === 'off'} onChange={() => pick('off')} disabled={busy} label="Off" description="No automatic updates. Update still installs the ready release." />
          {s.channel === 'stable' && !s.trusted && <p className="m-0 text-[12px] text-warn phone:text-[13px]">Releases are not trusted, so nothing installs by itself.</p>}
        </div>

        {c && (
          <div className="py-3.5">
            <div className="text-[13.5px] font-medium leading-[1.35] text-fg phone:text-[15px]">Release notes for {c.tag}</div>
            <div className="mt-1 flex flex-wrap gap-x-2 text-[12px] text-fg-3 phone:text-[13px]">
              <span>Published {dayTime(c.publishedAt, now)}</span>
              <a href={releaseUrl(c.tag)} target="_blank" rel="noreferrer noopener" className="text-fg underline underline-offset-2">
                Release notes on GitHub
              </a>
            </div>
            <pre className="m-0 mt-2 max-h-[260px] overflow-auto whitespace-pre-wrap font-sans text-[13px] leading-[1.5] text-fg-2">{c.notes}</pre>
          </div>
        )}

        {s.running && (
          <p className="m-0 py-2 text-[12px] text-fg-3 phone:text-[13px]">
            <a href={releaseUrl(s.running)} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
              Release notes for the running version, {s.running}
            </a>
          </p>
        )}

        {s.badTags.length > 0 && <p className="m-0 py-2 text-[12px] text-fg-3 phone:text-[13px]">Skipped, because they failed here: {s.badTags.join(', ')}.</p>}
        {s.lastError && <p className="m-0 py-2 text-[13px] text-fault">{s.lastError}</p>}
      </div>

      <ConfirmDialog
        open={confirm === 'update'}
        onClose={() => setConfirm(undefined)}
        onConfirm={() => run('update')}
        tone="neutral"
        busy="Starting"
        title={`Update CLIProxyAPI${c ? ` to ${c.tag}` : ''}?`}
        confirm="Update"
      >
        <ul className="m-0 list-disc space-y-2 pl-5">
          {updateWarnings(s, now).map((w) => (
            <li key={w}>{w}</li>
          ))}
          {c && <li>{c.tag} installs. A major version needs this click; it never installs by itself.</li>}
          {!s.trusted && <li>You trust CLIProxyAPI releases from now on. Your channel stays as it is.</li>}
          <li>Each signed-in provider gets a test request. It uses your plan quota.</li>
          {!c && <li>The hub looks for the newest stable release and checks it before anything installs.</li>}
        </ul>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'rollback'}
        onClose={() => setConfirm(undefined)}
        onConfirm={() => run('rollback')}
        busy="Going back"
        title="Roll back CLIProxyAPI?"
        confirm="Roll back"
        body={`The earlier version runs again, with its config. Sign-ins are kept. ${s.running} is the one running now.`}
      />
      <ConfirmDialog
        open={confirm === 'trust'}
        onClose={() => setConfirm(undefined)}
        onConfirm={() => run('trust')}
        tone="neutral"
        busy="Turning on"
        title="Trust CLIProxyAPI releases?"
        confirm="Trust and turn on"
        body="CLIProxyAPI releases are not signed. The hub can check that a download is intact, not who made it."
      >
        <p className="m-0">It installs only releases that are 24 hours old, after two matching checksum reads, between 02:00 and 06:00. It goes back when errors rise. Major versions wait for you.</p>
      </ConfirmDialog>
    </>
  );
}
