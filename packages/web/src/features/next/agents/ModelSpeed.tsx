/**
 * Usage > Speed in the Next look: each model's average tok/s over the range,
 * as output tokens over generation time summed (GET /api/next/model-speed,
 * server routes-next-speed.ts), so one long reply weighs as much as its
 * tokens. A bar against the fastest model, the replies counted, and the chats.
 */
import { api } from '@/lib/api';
import { useLoad } from '@/lib/hooks';
import { compact } from '@/lib/format';
import { rateWords } from '@/lib/speed';
import { SectionHeading } from '@/components/ui/Section';
import { ModelName } from '@/components/logo';
import { ratePerSec } from './runs';
import './agents.css';

/** As server routes-next-speed.ts ModelSpeedDto. */
interface ModelSpeedDto {
  model: string;
  tokens: number;
  genMs: number;
  calls: number;
  chats: number;
}

const DAYS: Record<string, number> = { today: 1, '7d': 7, '30d': 30, '90d': 90 };

export function ModelSpeed({ range }: { range: string }) {
  const days = DAYS[range] ?? 30;
  const { data } = useLoad(() => api().request<{ days: number; models: ModelSpeedDto[] }>('GET', `/api/next/model-speed?days=${days}`), [days]);
  const rows = (data?.models ?? []).flatMap((m) => {
    const rate = ratePerSec(m.tokens, m.genMs);
    return rate ? [{ ...m, rate }] : [];
  });
  if (!rows.length) return null;
  rows.sort((a, b) => b.rate - a.rate);
  const top = rows[0].rate;
  return (
    <section aria-labelledby="usage-speed">
      <SectionHeading id="usage-speed" as="h3" count={rows.length}>
        Speed
      </SectionHeading>
      <p className="m-0 mt-1 mb-2 tx-12.5 text-fg-3">Average output tok/s per model, from each reply's stream time after its first token.</p>
      <div className="nx-speed" role="table" aria-label="Average speed per model">
        {rows.map((m) => (
          <div key={m.model} className="nx-speed-row" role="row">
            <span role="cell" className="min-w-0 truncate">
              <ModelName model={m.model} as="model" tone="brand" size={14} />
            </span>
            <span role="cell" className="bar" aria-hidden>
              <i style={{ width: `${(m.rate / top) * 100}%` }} />
            </span>
            <span role="cell" className="num text-fg">
              {rateWords(m.rate)}
            </span>
            <span role="cell" className="num tx-12 whitespace-nowrap text-fg-3" title={`${compact(m.tokens)} output tokens in ${m.calls} replies across ${m.chats} chats`}>
              {m.calls} {m.calls === 1 ? 'reply' : 'replies'}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
