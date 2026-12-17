/**
 * Usage by chat: the range's top-level chats by tokens (input plus output),
 * each with its subagents, workflow steps and delegated sessions rolled in
 * (GET /api/usage/chats, core usage/service.ts byChat). A filter narrows it
 * to one model family or one plan, so "which chat used GPT" is one pick.
 * A row opens to its heaviest sessions, each with a link to open it.
 */
import { useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import type { ChatUsageDto, ChatUsageRowDto, UsageBucketDto, UsageByChat, UsageSummary } from '@conclave/core/client';
import { api } from '@/lib/api';
import { useIsMobile, useLoad, useNow } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { compact, usd } from '@/lib/format';
import { useAccounts } from '@/lib/accounts';
import { SectionHeading, TextAction, Notice } from '@/components/ui/Section';
import { SelectMenu, type SelectOption } from '@/components/ui/Select';
import { Meter, ago } from '@/components/ui/Meter';
import { Skeleton } from '@/components/ui/Skeleton';
import { familyOf } from '@/components/pickers/ModelPicker';
import { cacheWords } from './value';

const SHOWN = 10;
const tokensOf = (r: { inputTokens: number; outputTokens: number }) => r.inputTokens + r.outputTokens;
const percent = (f: number) => (f > 0 && f < 0.01 ? '<1%' : `${Math.round(f * 100)}%`);
/** A model without the plan prefix CLIProxyAPI puts on it ("personal-gpt/gpt-6.1-sol"). */
const bare = (model: string) => model.slice(model.lastIndexOf('/') + 1);

/** Model families in the range, most used first, each with the exact model names the hub filters on. */
export function familiesOf(byModel: UsageBucketDto[]): Map<string, string[]> {
  const out = new Map<string, { models: string[]; tokens: number }>();
  for (const b of byModel) {
    if (!b.key) continue;
    const name = familyOf(b.key).family || bare(b.key);
    const f = out.get(name) ?? { models: [], tokens: 0 };
    f.models.push(b.key);
    f.tokens += b.inputTokens + b.outputTokens;
    out.set(name, f);
  }
  return new Map([...out].sort((a, b) => b[1].tokens - a[1].tokens).map(([k, v]) => [k, v.models]));
}

/** "gpt-6.1-sol 70%, opus-5-5 30%": the top three models by share, plan prefixes merged. */
export function mixWords(models: Array<{ key: string; tokens: number }>): string {
  const merged = new Map<string, number>();
  for (const m of models) merged.set(bare(m.key), (merged.get(bare(m.key)) ?? 0) + m.tokens);
  const total = [...merged.values()].reduce((a, b) => a + b, 0) || 1;
  const list = [...merged].sort((a, b) => b[1] - a[1]);
  const top = list.slice(0, 3).map(([k, n]) => `${k} ${percent(n / total)}`);
  return list.length > 3 ? `${top.join(', ')}, +${list.length - 3}` : top.join(', ');
}

export function ByChat({ u, from, to }: { u: UsageSummary; from: number; to: number }) {
  const [filter, setFilter] = useState('all');
  const families = useMemo(() => familiesOf(u.byModel), [u.byModel]);
  const { status } = useAccounts();
  const models = filter.startsWith('f:') ? families.get(filter.slice(2)) : undefined;
  const account = filter.startsWith('a:') ? filter.slice(2) : undefined;
  const res = useLoad(() => api().usageByChat({ from, to, ...(models ? { models } : {}), ...(account ? { account } : {}) }), [from, to, filter]);
  const label = (id: string) => status?.accounts.find((a) => a.id === id)?.label ?? id;
  const options: SelectOption[] = [
    { value: 'all', label: 'All models and plans' },
    ...[...families.keys()].map((f, i) => ({ value: `f:${f}`, label: f, ...(i === 0 ? { group: 'Model' } : {}) })),
    ...(u.byAccount ?? [])
      .filter((b) => b.key)
      .map((b, i) => ({ value: `a:${b.key}`, label: label(b.key), ...(i === 0 ? { group: 'Plan or key' } : {}) })),
  ];
  return (
    <section aria-labelledby="usage-by-chat">
      <SectionHeading id="usage-by-chat" as="h3" count={res.data?.chats.length || undefined} right={<SelectMenu look="text" prefix="Showing" label="Filter chats by model or plan" value={filter} onChange={setFilter} options={options} width={240} />}>
        By chat
      </SectionHeading>
      {res.error && !res.data ? (
        <Notice tone="fault" action={{ label: 'Retry', onClick: res.reload }}>{`Couldn't load chats. ${res.error}`}</Notice>
      ) : !res.data ? (
        <div className="space-y-2 pt-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[44px]" />
          ))}
        </div>
      ) : (
        <ChatList data={res.data} dim={res.loading} accountLabel={label} />
      )}
    </section>
  );
}

export function ChatList({ data, dim, accountLabel }: { data: UsageByChat; dim?: boolean; accountLabel: (id: string) => string }) {
  const [open, setOpen] = useState<string>();
  const [all, setAll] = useState(false);
  const mobile = useIsMobile();
  const now = useNow(60_000);
  const [, navigate] = useLocation();
  if (!data.chats.length) return <p className="m-0 py-3 text-[13px] text-fg-3">No chat used these models in this range.</p>;
  const total = data.totalTokens || 1;
  const shown = all ? data.chats : data.chats.slice(0, SHOWN);
  const keyOf = (c: ChatUsageDto) => c.id ?? c.kind;
  return (
    <div className={cn(dim && 'opacity-60 transition-opacity')}>
      <ul className="m-0 list-none p-0">
        {shown.map((c) => {
          const key = keyOf(c);
          const can = c.kind === 'chat';
          const isOpen = can && open === key;
          const plans = c.accounts.filter((a) => a.key).map((a) => accountLabel(a.key));
          const meta = [
            mixWords(c.models),
            plans.length ? (plans.length > 2 ? `${plans.slice(0, 2).join(', ')} +${plans.length - 2}` : plans.join(', ')) : '',
            c.kind === 'incognito' ? 'titles not kept' : c.kind === 'other' ? 'CLI logs, gateway, deleted chats' : `${c.sessions} ${c.sessions === 1 ? 'session' : 'sessions'}`,
            c.costUsd > 0 ? `${usd(c.costUsd)} billed` : '',
            cacheWords(c),
            ago(c.lastTs, now),
          ].filter(Boolean);
          const share = tokensOf(c) / total;
          const head = (
            <>
              <span className="min-w-0 flex-1">
                <span className={cn('block truncate text-[14px] font-medium phone:text-[15px]', can ? 'text-fg' : 'text-fg-2')}>{c.title}</span>
                <span className="mt-0.5 block truncate text-[12px] text-fg-3 phone:whitespace-normal phone:text-[13px]">{meta.join(' · ')}</span>
              </span>
              {!mobile && (
                <span className="block w-16 shrink-0">
                  <Meter value={share * 100} label={`${c.title}, ${Math.round(share * 100)} percent of tokens`} />
                </span>
              )}
              <span className="num w-[92px] shrink-0 text-right text-[13px] phone:w-auto phone:text-[14px]">
                <span className="text-fg">{compact(tokensOf(c))}</span> <span className="text-fg-3">{percent(share)}</span>
              </span>
            </>
          );
          const row = 'flex w-full items-center gap-3 border-b border-rule py-2.5 text-left phone:py-3';
          return (
            <li key={key}>
              {can ? (
                <button type="button" aria-expanded={isOpen} className={cn(row, 'hov:bg-hover active:bg-hover')} onClick={() => setOpen(isOpen ? undefined : key)}>
                  {head}
                </button>
              ) : (
                <div className={row}>{head}</div>
              )}
              {isOpen && <Children chat={c} now={now} onOpen={(id) => navigate(`/s/${id}`)} />}
            </li>
          );
        })}
      </ul>
      {!all && data.chats.length > shown.length && (
        <div className="pt-2.5">
          <TextAction label={`Show all ${data.chats.length}`} onClick={() => setAll(true)} />
        </div>
      )}
    </div>
  );
}

function Children({ chat, now, onOpen }: { chat: ChatUsageDto; now: number; onOpen: (id: string) => void }) {
  const total = tokensOf(chat) || 1;
  const rest = chat.sessions - chat.children.length;
  return (
    <div className="anim-fade border-b border-rule pb-2.5 pl-4 phone:pl-3">
      <ul className="m-0 list-none p-0">
        {chat.children.map((k: ChatUsageRowDto) => (
          <li key={k.id} className="flex min-w-0 items-center gap-3 py-1.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] text-fg-2 phone:text-[14px]">{k.id === chat.id ? 'The chat itself' : k.title}</span>
              <span className="block truncate text-[12px] text-fg-3">{[mixWords(k.models), k.costUsd > 0 ? `${usd(k.costUsd)} billed` : '', cacheWords(k), ago(k.lastTs, now)].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="num shrink-0 text-right text-[13px]">
              <span className="text-fg-2">{compact(tokensOf(k))}</span> <span className="text-fg-3">{percent(tokensOf(k) / total)}</span>
            </span>
            {k.id && k.id !== chat.id && <TextAction label="Open" onClick={() => onOpen(k.id!)} className="shrink-0" />}
          </li>
        ))}
      </ul>
      <div className="flex items-baseline gap-4 pt-1.5">
        {chat.id && <TextAction label="Open chat" onClick={() => onOpen(chat.id!)} />}
        {rest > 0 && (
          <span className="text-[12px] text-fg-3">
            and {rest} more {rest === 1 ? 'session' : 'sessions'}
          </span>
        )}
      </div>
    </div>
  );
}
