/**
 * Pick up where you left off (r7 DESIGN.md §1.7): the four newest top-level
 * conversations in this mode. The thumbnail is the newest picture or page the
 * conversation made, from messages already loaded (no fetches), else the
 * mode's glyph on a tile in the provider's place. The second line says what
 * happened last, from data.
 */
import { useMemo } from 'react';
import { Link } from 'wouter';
import type { Message, Session } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { useNow } from '@/lib/hooks';
import { hrefOf } from '@/lib/recents';
import { modelName } from '@/lib/models';
import { ago } from '@/components/ui/Meter';
import { ModelMark } from '@/components/logo/Logo';
import { MODE_ICONS } from '@/features/home/ModeSwitch';
import { modeOf, type StartMode } from '@/features/home/start';
import { inMode } from '@/features/next/agents/HomeLines';
import { sessionOutputs, type Output } from '@/features/chat/panel';

const EMPTY: Message[] = [];

/** What the conversation did last, in words: running, waiting, a file it made, else its size. */
export function lastAction(s: Pick<Session, 'status' | 'stats' | 'model'>, out: Output | undefined): string {
  if (s.status === 'running') return 'Working now';
  if (s.status === 'waiting_approval' || s.status === 'waiting_input') return 'Waiting on you';
  if (s.status === 'waiting_reset') return 'Paused until the limit resets';
  if (out?.kind === 'file' && out.label) return `Made ${out.label}`;
  if (out?.kind === 'image') return 'Made a picture';
  const n = s.stats?.messages ?? 0;
  return [n ? `${n} ${n === 1 ? 'message' : 'messages'}` : '', modelName(s.model)].filter(Boolean).join(' · ');
}

function Thumb({ s, out }: { s: Session; out?: Output }) {
  if (out?.image) {
    const src = out.image.url ?? (out.image.data ? `data:${out.image.mediaType};base64,${out.image.data}` : undefined);
    if (src) return <img className="nxp-thumb" src={src} alt="" loading="lazy" />;
  }
  if (out?.page)
    return (
      <span className="nxp-thumb nxp-page" aria-hidden>
        {out.page.lang}
      </span>
    );
  const mode = modeOf(s);
  const Icon = MODE_ICONS[mode];
  return (
    <span className="nxp-thumb nxp-glyph" data-mode={mode} aria-hidden>
      {mode === 'chat' ? <ModelMark model={s.model} size={18} tone="brand" /> : <Icon className="size-[18px]" strokeWidth={1.75} />}
    </span>
  );
}

function Row({ s, now }: { s: Session; now: number }) {
  const msgs = useHub((st) => st.messages[s.id] ?? EMPTY);
  const out = useMemo(() => sessionOutputs(msgs).find((o) => o.image || o.page || o.kind === 'file'), [msgs]);
  return (
    <li>
      <Link href={hrefOf(s)} className="nxp-row">
        <Thumb s={s} out={out} />
        <span className="nxp-text">
          <span className="nxp-title">{s.title || 'Untitled'}</span>
          <span className="nxp-sub">
            {lastAction(s, out)}
            <span className="nxp-ago"> · {ago(s.updatedAt, now)}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

export function PickUp({ mode }: { mode: StartMode }) {
  const now = useNow(60_000);
  const sessions = useHub((s) => s.sessions);
  const rows = useMemo(
    () =>
      Object.values(sessions)
        .filter((s) => inMode(s, mode))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 4),
    [sessions, mode],
  );
  if (!rows.length) return null;
  return (
    <section className="nxh-block" aria-labelledby="nxh-pick">
      <div className="nxh-head">
        <h2 id="nxh-pick">Pick up where you left off</h2>
      </div>
      <ul className="nxp-list">
        {rows.map((s) => (
          <Row key={s.id} s={s} now={now} />
        ))}
      </ul>
    </section>
  );
}
