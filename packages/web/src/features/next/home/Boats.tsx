/**
 * The devices as boats on the Home lake (r7 DESIGN.md §1.4): the three that
 * matter most (needs you, running, idle, offline), each a button to its own
 * place, with its state as words under the sail. More than three adds a plain
 * "All devices (N)" chip. A running boat bobs; idle ones are still.
 */
import { useLocation } from 'wouter';
import { useHub } from '@/store/store';
import { hrefOf } from '@/lib/recents';
import { openNew } from '@/features/home/ModeSwitch';
import type { DeviceState } from './liveLine';

const SAIL: Record<string, string> = { ios: '#bfe0f5', ipados: '#bfe0f5', android: '#ffc9a8' };
const X = [25, 52, 80];

/** The label under a sail: the state in words, never by tint alone. */
export function boatLabel(d: DeviceState): string {
  if (d.needs) return `${d.name} needs you`;
  if (!d.online) return `${d.name} · offline`;
  if (d.running) return `${d.name} · ${d.running} running`;
  return d.name;
}

function Sail({ color, flag }: { color: string; flag: boolean }) {
  return (
    <svg viewBox="0 0 70 72" aria-hidden className="nxb-sail">
      <path d="M8 66q14-4 27-1t27 0q-12 5-27 4T8 66z" fill="#17303a" opacity=".35" />
      <path d="M34 6v46" stroke="#17303a" strokeWidth="2.6" />
      <path d="M37 9q20 16 21 38q-11 3-21 1z" fill={color} />
      <path d="M31 14q-3 19-19 33q10 3 19 1z" fill={color} opacity=".82" />
      <path d="M5 52h60q-4 11-13 13H19Q9 63 5 52z" fill="#17303a" />
      <path d="M8 55h54" stroke={color} strokeWidth="1.6" />
      {flag && <path className="nxb-flag" d="M34 3h17l-5 5 5 5H34z" fill="#ffcf4a" />}
    </svg>
  );
}

export function Boats({ states }: { states: DeviceState[] }) {
  const [, navigate] = useLocation();
  const sessions = useHub((s) => s.sessions);
  const shown = states.slice(0, 3);
  const go = (d: DeviceState) => {
    const ask = d.askSession && sessions[d.askSession];
    if (d.needs && ask) return navigate(hrefOf(ask));
    if (d.needs) return navigate('/approvals');
    if (!d.online) return navigate('/devices');
    if (d.running) return navigate(`/dashboard?device=${encodeURIComponent(d.id)}`);
    openNew('code', navigate, { device: d.id });
  };
  return (
    <div className="nxb-lake" role="group" aria-label="Your devices">
      {shown.map((d, i) => (
        <button
          key={d.id}
          type="button"
          className="nxb-boat"
          data-slot={i}
          data-state={d.needs ? 'need' : !d.online ? 'off' : d.running ? 'run' : 'idle'}
          style={{ left: `${X[i]}%`, animationDelay: `${i * 80}ms` }}
          onClick={() => go(d)}
          title={d.needs ? 'Open what waits on you' : !d.online ? 'Open devices' : d.running ? 'See what runs there' : `Start a session on ${d.name}`}
        >
          <span className="nxb-bob">
            <Sail color={SAIL[d.os ?? ''] ?? (d.os === 'web' ? '#ffffff' : '#fff6ee')} flag={d.needs > 0} />
          </span>
          <span className="nxb-label">{boatLabel(d)}</span>
        </button>
      ))}
      {states.length > 3 && (
        <button type="button" className="nxb-all" onClick={() => navigate('/devices')}>
          All devices ({states.length})
        </button>
      )}
    </div>
  );
}
