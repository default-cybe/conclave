/**
 * Model API keys (SPEC §4): the owner's own cgw_ keys with expiry, budget,
 * model allowlist and network. Job keys Conclave mints for itself never show here.
 */
import { useState } from 'react';
import type { GatewayKeyDto, OwnerKeyInput } from '@conclave/core/client';
import { api, loadConnection } from '@/lib/api';
import { attempt, toast } from '@/store/store';
import { useIsMobile, useNow } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input, Segmented } from '@/components/ui/Field';
import { Dialog } from '@/components/ui/Overlay';
import { CodeBlock } from '@/components/ui/Code';
import { Group } from './parts';

const DAY = 86_400_000;
const NET_LABEL: Record<string, string> = { loopback: 'this machine', lan: 'LAN', tailscale: 'Tailscale', any: 'any network' };

function left(ms: number): string {
  if (ms >= 2 * DAY) return `${Math.round(ms / DAY)}d left`;
  if (ms >= 3_600_000) return `${Math.round(ms / 3_600_000)}h left`;
  return `${Math.max(1, Math.round(ms / 60_000))}m left`;
}

const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : String(n));

/** One line of what the key used against its budget. */
export function keyUse(k: GatewayKeyDto): string {
  const per = k.budgetPeriod ? ` per ${k.budgetPeriod}` : '';
  const parts = [k.maxRequests ? `${k.usedRequests ?? 0}/${k.maxRequests} req${per}` : `${k.usedRequests ?? 0} req`, k.maxTokens ? `${short(k.usedTokens ?? 0)}/${short(k.maxTokens)} tok${per}` : `${short(k.usedTokens ?? 0)} tok`];
  if (k.maxWindowShare) parts.push(`max ${Math.round(k.maxWindowShare * 100)}% of a window`);
  if (k.paidFallback) parts.push(`$${(k.usedUsd ?? 0).toFixed(2)}/$${k.maxUsd}`);
  return parts.join(' · ');
}

export function ApiKeysGroup({ keys, onChanged, onRevoke }: { keys: GatewayKeyDto[]; onChanged: () => void; onRevoke: (k: GatewayKeyDto) => void }) {
  const mobile = useIsMobile();
  const now = useNow(60_000);
  const [open, setOpen] = useState(false);
  const pause = async (k: GatewayKeyDto) => {
    if (await attempt(() => api().pauseGatewayKey(k.id, !k.paused))) {
      onChanged();
      toast({ title: `${k.name} ${k.paused ? 'resumed' : 'paused'}.` });
    }
  };
  return (
    <Group title="API keys" count={keys.filter((k) => !k.revoked).length} action={{ label: 'New API key', onClick: () => setOpen(true) }} help="Keys for your own tools to use your plan models through the hub, with an expiry and a budget." rows={false}>
      {keys.length === 0 ? (
        <p className="py-3 text-[14px] text-fg-3">No API keys yet.</p>
      ) : (
        <div className="rows">
          {keys.map((k) => {
            const expired = !!k.expiresAt && k.expiresAt <= now;
            const off = k.revoked || expired;
            return (
              <div key={k.id} className="flex items-center gap-3 py-3 phone:flex-wrap phone:gap-x-1 phone:gap-y-0">
                <div className="min-w-0 flex-1 phone:basis-full">
                  <div className={cn('truncate text-[15px] font-medium', off ? 'text-fg-3' : 'text-fg')}>
                    {k.name} <span className="font-mono text-[12px] font-normal text-fg-3">{k.prefix}</span>
                    {k.paused && !off && <span className="ml-2 text-[12px] font-normal text-warn">paused</span>}
                  </div>
                  <div className="mt-0.5 truncate text-[13px] text-fg-3 phone:whitespace-normal phone:break-words">
                    {(k.models ? k.models.join(', ') : 'all plan models') + ' · ' + (k.network ?? []).map((n) => NET_LABEL[n] ?? n).join(' + ')}
                    {' · '}
                    {k.revoked ? 'revoked' : expired ? 'expired' : k.expiresAt ? left(k.expiresAt - now) : 'no expiry'}
                  </div>
                  <div className="mt-0.5 truncate text-[13px] text-fg-3 num phone:whitespace-normal">{keyUse(k)}</div>
                </div>
                {!off && (
                  <>
                    <Button variant="quiet" size={mobile ? 'touch' : 'sm'} onClick={() => void pause(k)}>
                      {k.paused ? 'Resume' : 'Pause'}
                    </Button>
                    <Button variant="danger" size={mobile ? 'touch' : 'sm'} className="-mr-2" onClick={() => onRevoke(k)}>
                      Revoke
                    </Button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      <NewApiKeyDialog open={open} onClose={() => setOpen(false)} onCreated={onChanged} />
    </Group>
  );
}

type Expiry = 'never' | 'date' | 'days';
type Period = 'day' | 'week' | 'month';
type Net = 'both' | 'tailscale' | 'any';

function NewApiKeyDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const mobile = useIsMobile();
  const [name, setName] = useState('');
  const [allModels, setAllModels] = useState(true);
  const [models, setModels] = useState('');
  const [expiry, setExpiry] = useState<Expiry>('never');
  const [date, setDate] = useState('');
  const [days, setDays] = useState('30');
  const [period, setPeriod] = useState<Period>('day');
  const [tokens, setTokens] = useState('');
  const [requests, setRequests] = useState('');
  const [share, setShare] = useState('');
  const [paid, setPaid] = useState(false);
  const [usd, setUsd] = useState('');
  const [net, setNet] = useState<Net>('both');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<(GatewayKeyDto & { key: string }) | null>(null);
  const size = mobile ? 'touch' : 'md';

  const close = () => {
    onClose();
    setTimeout(() => {
      setMade(null);
      setName('');
    }, 200);
  };
  const num = (s: string) => (s.trim() && Number(s) > 0 ? Number(s) : undefined);

  const submit = async () => {
    const expires = expiry === 'never' ? null : expiry === 'date' ? (date ? new Date(`${date}T23:59:59`).getTime() : null) : Date.now() + (num(days) ?? 30) * DAY;
    const input: OwnerKeyInput = {
      name: name.trim(),
      kind: 'owner',
      expires,
      ...(allModels ? {} : { models: models.split(/[\s,]+/).filter(Boolean) }),
      budget: { period, maxTokens: num(tokens), maxRequests: num(requests), maxWindowShare: num(share) ? Math.min(100, num(share)!) / 100 : undefined, maxUsd: paid ? num(usd) : undefined },
      paidFallback: paid,
      network: net === 'both' ? ['tailscale', 'lan'] : net === 'tailscale' ? ['tailscale'] : ['any'],
    };
    setBusy(true);
    const k = await attempt(() => api().createApiKey(input));
    setBusy(false);
    if (k) {
      setMade(k);
      onCreated();
    }
  };

  const hub = loadConnection()?.baseUrl || window.location.origin;
  return (
    <Dialog
      open={open}
      onClose={close}
      title={made ? `API key ${made.name}` : 'New API key'}
      description={made ? 'Copy it now. It is shown only once; the hub keeps only its hash.' : 'Personal tools only. Plan terms forbid sharing.'}
      width={made ? 640 : 520}
      footer={
        made ? (
          <Button variant="solid" size={size} onClick={close}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="quiet" size={size} onClick={close}>
              Cancel
            </Button>
            <Button variant="solid" size={size} disabled={!name.trim() || (paid && !num(usd))} busy={busy ? 'Making' : false} onClick={() => void submit()}>
              Make key
            </Button>
          </>
        )
      }
    >
      {made ? (
        <div className="flex flex-col gap-5 pt-1">
          <CodeBlock code={made.key} title="Key" />
          <CodeBlock code={`OPENAI_BASE_URL=${hub}/gw/p/cliproxy/v1\nOPENAI_API_KEY=${made.key}\nANTHROPIC_BASE_URL=${hub}/gw/anthropic\nANTHROPIC_API_KEY=${made.key}`} lang="bash" title="Environment" />
        </div>
      ) : (
        <form
          className="flex flex-col gap-4 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void submit();
          }}
        >
          <Field label="Name">
            <Input data-autofocus value={name} onChange={(e) => setName(e.target.value)} placeholder="n8n" />
          </Field>
          <Field label="Models">
            <Segmented label="Models" value={allModels ? 'all' : 'pick'} onChange={(v) => setAllModels(v === 'all')} options={[{ value: 'all', label: 'All my plan models' }, { value: 'pick', label: 'Pick' }]} />
            {!allModels && <Input className="mt-2" mono value={models} onChange={(e) => setModels(e.target.value)} placeholder="cliproxy/personal-claude/*, cliproxy/main/gpt-6.3" />}
          </Field>
          <Field label="Expires">
            <Segmented label="Expires" value={expiry} onChange={setExpiry} options={[{ value: 'never', label: 'Never' }, { value: 'date', label: 'Date' }, { value: 'days', label: 'Days' }]} />
            {expiry === 'date' && <Input className="mt-2" type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
            {expiry === 'days' && <Input className="mt-2" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />}
          </Field>
          <Field label="Budget" optional help="A token budget may go over by one reply; request caps are exact. A key never spends saved resets.">
            <div className="flex flex-col gap-2">
              <Segmented label="Budget period" size="sm" value={period} onChange={setPeriod} options={[{ value: 'day', label: 'per day' }, { value: 'week', label: 'per week' }, { value: 'month', label: 'per month' }]} />
              <div className="grid grid-cols-2 gap-2">
                <Input inputMode="numeric" value={tokens} onChange={(e) => setTokens(e.target.value)} placeholder="tokens" aria-label="Token budget" />
                <Input inputMode="numeric" value={requests} onChange={(e) => setRequests(e.target.value)} placeholder="requests" aria-label="Request budget" />
              </div>
              <Input inputMode="numeric" value={share} onChange={(e) => setShare(e.target.value)} placeholder="at most % of a plan window, e.g. 20" aria-label="Plan window share" />
              <Checkbox checked={paid} onChange={setPaid} label="Paid fallback" description="Off by default. Uses paid API keys when plans are out, up to a dollar budget." />
              {paid && <Input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="at most $" aria-label="Dollar budget" />}
            </div>
          </Field>
          <Field label="Network">
            <Segmented label="Network" value={net} onChange={setNet} options={[{ value: 'both', label: 'Tailscale + LAN' }, { value: 'tailscale', label: 'Tailscale' }, { value: 'any', label: 'Any' }]} />
            {net === 'any' && <p className="mt-1.5 text-[13px] text-fg-3">Needs remote access on.</p>}
          </Field>
        </form>
      )}
    </Dialog>
  );
}
