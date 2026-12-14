/**
 * Settings > Accounts (SPEC §8): one page for every plan and API-key account.
 * It replaces Subscriptions, Plan order and limits, Providers and the
 * CLIProxyAPI part of Secrets; their old addresses redirect to a card here
 * (nav.ts MOVED). The summary and the open health alerts come from
 * GET /api/accounts/overview, the same answer the phone apps draw from.
 * On a computer the cards stack; on a phone each card is one line that opens
 * as a bottom sheet.
 */
import { createContext, useContext, useEffect, useState, type ComponentType } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AccountsOverview, GatewayKeyDto } from '@conclave/core/client';
import { api } from '@/lib/api';
import { useIsMobile, useLoad } from '@/lib/hooks';
import { attempt, memberNow, toast, useHub } from '@/store/store';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Sheet } from '@/components/ui/Overlay';
import { AccountsSection } from '../accounts';
import { SubscriptionsSection } from '../subscriptions';
import { MemberSubscriptionsSection } from '../member-plans';
import { ProvidersSection } from '../providers';
import { MemberProvidersSection } from '../people';
import { ApiKeysGroup } from '../api-keys';
import { accountsCard } from '../nav';

/** "6 ready · 1 limited · 1 needs attention"; zero counts left out, ready always shown. */
export function summaryLine(s: AccountsOverview['summary'], short = false): string {
  const one = s.attention === 1;
  return [`${s.ready} ready`, s.limited && `${s.limited} limited`, s.attention && `${s.attention} ${short ? (one ? 'issue' : 'issues') : one ? 'needs attention' : 'need attention'}`].filter(Boolean).join(' · ');
}

/** Reloads the page's overview (its counts and alerts). */
const ReloadOverview = createContext<() => void>(() => {});

/** Model API keys (SPEC §4): the owner's cgw_ keys, moved here from Gateway keys. */
function TempKeys() {
  const keys = useLoad(() => api().gatewayKeys(), []);
  const [revoke, setRevoke] = useState<GatewayKeyDto | null>(null);
  const reloadOverview = useContext(ReloadOverview);
  // the overview counts these keys
  const changed = () => {
    keys.reload();
    reloadOverview();
  };
  if (!keys.data) return null;
  return (
    <>
      <ApiKeysGroup keys={keys.data.filter((k) => k.kind === 'owner')} onChanged={changed} onRevoke={setRevoke} />
      <ConfirmDialog
        open={!!revoke}
        onClose={() => setRevoke(null)}
        title={`Revoke ${revoke?.name}?`}
        body="Tools that use it get an error from now on."
        confirm="Revoke"
        busy="Revoking"
        onConfirm={async () => {
          if (revoke && (await attempt(() => api().revokeGatewayKey(revoke.id)))) {
            changed();
            toast({ title: `${revoke.name} revoked.` });
          }
        }}
      />
    </>
  );
}

interface Card {
  id: string;
  title: string;
  line: (o?: AccountsOverview) => string | undefined;
  C: ComponentType;
}

function cards(member: boolean): Card[] {
  if (member)
    return [
      { id: 'plans', title: 'Plans and order', line: (o) => o && summaryLine(o.summary, true), C: AccountsSection },
      { id: 'sign-in', title: 'Sign in', line: () => undefined, C: MemberSubscriptionsSection },
      { id: 'api-keys', title: 'API keys', line: () => undefined, C: MemberProvidersSection },
    ];
  return [
    { id: 'plans', title: 'Plans and order', line: (o) => o && summaryLine(o.summary, true), C: AccountsSection },
    { id: 'cliproxy', title: 'Sign in, models and CLIProxyAPI', line: (o) => o?.cliproxy && `CLIProxyAPI ${o.cliproxy.version ?? o.cliproxy.state}${o.cliproxy.updater?.candidate ? `, ${o.cliproxy.updater.candidate.tag} ready` : ''}`, C: SubscriptionsSection },
    { id: 'api-keys', title: 'API keys', line: (o) => o && `${o.providerKeys.reduce((n, p) => n + p.keys.length, 0)} keys`, C: ProvidersSection },
    { id: 'temp-keys', title: 'Model API keys', line: (o) => o?.apiKeys && `${o.apiKeys.filter((k) => !k.revoked).length} keys`, C: TempKeys },
  ];
}

export function AccountsPage() {
  const mobile = useIsMobile();
  const member = memberNow();
  // plan edits arrive as accounts.updated; provider key edits reload the config (configVersion)
  const plans = useHub((s) => s.accounts);
  const configVersion = useHub((s) => s.configVersion);
  const overview = useLoad(() => api().accountsOverview(), [plans, configVersion]);
  const [open, setOpen] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const o = overview.data;
  const list = cards(member);
  const go = (id: string) => (mobile ? setOpen(id) : document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  const check = async () => {
    setChecking(true);
    const r = await attempt(() => api().checkAccountHealth());
    setChecking(false);
    if (!r) return;
    const bad = r.checked.filter((c) => !c.ok).length;
    toast({ title: r.note ?? (r.checked.length ? `${r.checked.length} checked, ${bad} failing.` : 'Every plan looks healthy. Nothing was called.'), level: bad ? 'warning' : undefined });
    overview.reload();
  };
  const shown = list.find((c) => c.id === open);
  const ids = list.map((c) => c.id).join();

  // a deep link (#cliproxy, the old pages' redirects) or an in-page link opens its card: a sheet on a phone, a scroll on a computer
  useEffect(() => {
    const follow = (scroll: boolean) => {
      const hash = location.hash.slice(1);
      const id = accountsCard(hash, member);
      if (!ids.split(',').includes(id)) return;
      // an old link to a card this person lacks: point the address at the card it opens
      if (id !== hash) history.replaceState(history.state, '', `${location.pathname}${location.search}#${id}`);
      if (mobile) setOpen(id);
      else if (scroll || id !== hash) document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    // on load the Settings page scrolls to the hash itself (useHashScroll)
    follow(false);
    const on = () => follow(true);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, [mobile, ids, member]);
  const close = () => {
    setOpen(null);
    // the same link opens the sheet again
    if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
  };

  return (
    <ReloadOverview.Provider value={overview.reload}>
    <div className="space-y-9">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="m-0 flex-1 text-[15px] text-fg-2 phone:basis-full phone:text-[14.5px]" role="status">
          {o ? summaryLine(o.summary, mobile) : ' '}
        </p>
        {!member && (
          <Button variant="quiet" size={mobile ? 'touch' : 'sm'} onClick={() => go('cliproxy')}>
            {mobile ? 'Find' : 'Find new models'}
          </Button>
        )}
        {!member && !mobile && (
          <Button variant="quiet" size="sm" onClick={() => go('temp-keys')}>
            Model API key
          </Button>
        )}
        {!member && (
          <Button variant="quiet" size={mobile ? 'touch' : 'sm'} busy={checking ? 'Checking' : false} onClick={() => void check()}>
            Check now
          </Button>
        )}
        <Button variant="outline" size={mobile ? 'touch' : 'sm'} onClick={() => go(member ? 'sign-in' : 'cliproxy')}>
          {mobile ? '+' : '+ Add account'}
        </Button>
      </div>

      {o && o.alerts.length > 0 && (
        <ul className="m-0 list-none space-y-1 p-0" aria-label="Open problems">
          {o.alerts.map((a) => (
            <li key={a.key} className={a.reason === 'tos' || a.reason === 'signin' ? 'text-[13.5px] text-fault' : 'text-[13.5px] text-warn'}>
              {a.title}
            </li>
          ))}
        </ul>
      )}

      {mobile ? (
        <div className="rows">
          {list.map((c) => (
            <button key={c.id} type="button" className="flex w-full items-center gap-3 py-3.5 text-left" onClick={() => setOpen(c.id)}>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">{c.title}</span>
                {c.line(o) && <span className="block truncate text-[13px] text-fg-3">{c.line(o)}</span>}
              </span>
              <ChevronRight className="size-4 text-fg-3" aria-hidden />
            </button>
          ))}
        </div>
      ) : (
        list.map((c) => (
          <section key={c.id} id={c.id} aria-labelledby={`${c.id}-h`} className="scroll-mt-4 space-y-4">
            <h2 id={`${c.id}-h`} className="m-0 border-b border-rule pb-2 text-[17px] font-medium text-fg">
              {c.title}
            </h2>
            <c.C />
          </section>
        ))
      )}

      {mobile && (
        <Sheet open={!!shown} onClose={close} title={shown?.title} label={shown?.title}>
          {shown ? (
            <div className="px-4 pb-4">
              <shown.C />
            </div>
          ) : (
            <span />
          )}
        </Sheet>
      )}
    </div>
    </ReloadOverview.Provider>
  );
}
