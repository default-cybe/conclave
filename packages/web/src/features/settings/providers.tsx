/**
 * Settings > Providers (spec 11.10): coding agents as engines first (Claude
 * Code, Codex, Gemini CLI, OpenCode: off until turned on here, since
 * Conclave runs its own agent loop), then API keys on the shared provider
 * row (company logo, sign in method, key, result in words). Details open
 * under a row: base URL, the models shown in pickers, and the plan its
 * usage counts toward.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { ModelGroup, ProviderKeyDto, ProviderKeysUpdate } from '@conclave/core/client';
import { api } from '@/lib/api';
import { reloadConfig, reloadModels, toast, useHub } from '@/store/store';
import { useIsMobile } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { contextLabel } from '@/lib/models';
import { HARNESS_LOGINS, PROVIDERS, customProviderId, customProviderProblem, providerInfo } from '@/lib/providers';
import { ProviderHeader, ProviderRow, PROVIDER_COLS } from '@/components/providers/ProviderRow';
import { CompanyMark, HarnessMark, ModelName } from '@/components/logo';
import { LiveStatus } from '@/components/motion';
import { Button, IconButton } from '@/components/ui/Button';
import { Checkbox, Field, Input, OnOff, SECRET_FIELD, Segmented } from '@/components/ui/Field';
import { ConfirmDialog, Dialog, Menu, type MenuItem } from '@/components/ui/Overlay';
import { errText, Group, Outcome, save } from './parts';
import { KeyRows } from './websearch';

interface ProviderCfg {
  type?: string;
  name?: string;
  baseUrl?: string;
  apiKeyEnv?: string;
  models?: string[];
  enabled?: boolean;
  subscription?: string;
  command?: string;
  args?: string[];
}

const NO_KEYS: string[] = [];

export function ProvidersSection() {
  const config = useHub((s) => s.config);
  const keys = useHub((s) => s.secrets?.providers ?? NO_KEYS);
  const hub = useHub((s) => s.hub);
  const [epoch, setEpoch] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [dropping, setDropping] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const providers = (config?.providers ?? {}) as Record<string, ProviderCfg>;

  const harness = HARNESS_LOGINS.filter((l) => providers[l.id]?.type === 'acp' || !providers[l.id]);
  const keyed = useMemo(() => {
    const ids = PROVIDERS.filter((p) => (providers[p.id] && providers[p.id].type !== 'acp') || keys.includes(p.id) || added.includes(p.id)).map((p) => p.id);
    const extra = Object.entries(providers)
      .filter(([id, p]) => p && p.type !== 'acp' && !providerInfo(id) && !HARNESS_LOGINS.some((h) => h.id === id))
      .map(([id]) => id);
    return [...ids, ...extra];
  }, [providers, keys, added]);
  const addable = PROVIDERS.filter((p) => !keyed.includes(p.id));

  const remount = (id: string) => setEpoch((e) => ({ ...e, [id]: (e[id] ?? 0) + 1 }));

  const menuFor = (id: string): MenuItem[] => {
    const cfg = providers[id];
    const off = cfg?.enabled === false;
    const items: MenuItem[] = [
      { label: 'Test again', onSelect: () => remount(id) },
      {
        label: open === id ? 'Hide details' : 'Base URL and models',
        onSelect: () => setOpen(open === id ? null : id),
      },
      {
        label: off ? 'Turn on' : 'Turn off',
        onSelect: async () => {
          if (await save({ providers: { [id]: { enabled: off } } })) void reloadModels();
        },
      },
    ];
    // with several keys each one has its own Remove in the list under the row
    if (keys.includes(id) && !keys.includes(`${id}#2`)) items.push({ separator: true, label: '' }, { label: 'Remove key', danger: true, onSelect: () => setRemoving(id) });
    if (!providerInfo(id) && id !== 'cliproxy') items.push({ separator: true, label: '' }, { label: 'Remove provider', danger: true, onSelect: () => setDropping(id) });
    return items;
  };

  const removingName = removing ? (providers[removing]?.name ?? providerInfo(removing)?.name ?? removing) : '';
  const droppingName = dropping ? (providers[dropping]?.name ?? dropping) : '';

  return (
    <div className="space-y-9">
      {harness.length > 0 && (
        <Group title="Coding agents as engines" count={harness.length} help="Optional. Conclave runs its own agent loop. Turn one on to use Claude Code or Codex as the engine for a session, with its own login. Off, it is not in the model pickers. Importing its past chats works either way.">
          {harness.map((h) => (
            <HarnessLoginRow key={`${h.id}:${epoch[h.id] ?? 0}`} login={h} cfg={providers[h.id]} onRetest={() => remount(h.id)} />
          ))}
        </Group>
      )}

      <section aria-labelledby="prov-keys">
        <div className="flex items-baseline gap-2 border-b border-rule-2 pb-[9px]">
          <h2 id="prov-keys" className="t-section text-fg">
            API keys
          </h2>
          <span className="num text-[13px] font-[450] text-fg-3">{keyed.length}</span>
          <span className="ml-auto">
            <Menu
              width={300}
              label="Add a provider"
              items={[
                ...addable.map((p) => ({
                  label: p.name,
                  lead: <CompanyMark provider={p.id} size={16} tone="brand" fallbackName={p.name} />,
                  detail: p.description,
                  onSelect: () => {
                    setAdded((a) => [...a, p.id]);
                    setTimeout(() => document.querySelector<HTMLInputElement>(`[aria-label="${p.name} API key"]`)?.focus(), 80);
                  },
                })),
                ...(addable.length ? [{ separator: true, label: '' }] : []),
                { label: 'Custom provider (OpenAI or Anthropic compatible)', detail: 'Any endpoint with a base URL and a key', onSelect: () => setCustom(true) },
              ]}
              trigger={({ ref, props }) => (
                <button ref={ref} type="button" className="text-[12px] font-[450] text-fg-3 hover:text-fg phone:text-[13px]" {...props}>
                  Add a provider
                </button>
              )}
            />
          </span>
        </div>
        <ProviderHeader className="pt-2.5" />
        <div className="rows">
          {keyed.map((id) => {
            const cfg = providers[id];
            const info = providerInfo(id);
            const off = cfg?.enabled === false;
            // a turned off provider is not tested: its row says Off, not a stale Works
            if (off) return <OffProviderRow key={id} id={id} name={cfg?.name ?? info?.name ?? id} menu={menuFor(id)} />;
            return (
              <ProviderRow
                key={`${id}:${epoch[id] ?? 0}`}
                provider={id}
                name={cfg?.name && !info ? cfg.name : undefined}
                description={!info ? (cfg?.baseUrl?.replace(/^https?:\/\//, '') ?? 'Custom endpoint') : undefined}
                testOnMount
                menu={menuFor(id)}
              >
                {(keys.includes(id) || open === id) && (
                  <div className="space-y-3">
                    {keys.includes(id) && <ProviderKeyList id={id} name={cfg?.name ?? info?.name ?? id} />}
                    {open === id && <ProviderDetail id={id} cfg={cfg} onClose={() => setOpen(null)} />}
                  </div>
                )}
              </ProviderRow>
            );
          })}
        </div>
        <div className="mt-4 grid gap-x-8 gap-y-3 border-t border-rule pt-4 text-[12px] leading-[1.45] text-fg-3 sm:grid-cols-2 phone:text-[13px]">
          <p className="m-0">
            <span className="font-medium text-fg-2">Where keys live.</span> On {hub?.name ?? 'the hub'} only, encrypted with the hub key. Phones and other computers never receive them.
          </p>
          <p className="m-0">
            <span className="font-medium text-fg-2">Testing.</span> Each key is checked when this page opens: a list of models, never a paid request.
          </p>
        </div>
      </section>

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove the ${removingName} key?`}
        body={`Sessions on ${removingName} models stop until you add a key again.`}
        confirm="Remove key"
        busy="Removing"
        onConfirm={async () => {
          const id = removing!;
          try {
            await api().editProviderKeys(id, { key: null, index: 0 });
            await reloadConfig();
            void reloadModels();
            remount(id);
          } catch (e) {
            toast({
              title: `Could not remove the key. ${errText(e)}`,
              level: 'error',
            });
          }
        }}
      />

      <ConfirmDialog
        open={!!dropping}
        onClose={() => setDropping(null)}
        title={`Remove ${droppingName}?`}
        body={`Its entry and its key leave the hub. Sessions on ${droppingName} models stop.`}
        confirm="Remove provider"
        busy="Removing"
        onConfirm={async () => {
          const id = dropping!;
          try {
            if (keys.includes(id)) await api().editProviderKeys(id, { key: null });
          } catch (e) {
            toast({ title: `Could not remove the key. ${errText(e)}`, level: 'error' });
            return;
          }
          // null removes the entry (PATCH /api/config)
          if (await save({ providers: { [id]: null } })) {
            if (open === id) setOpen(null);
            await reloadConfig();
            void reloadModels();
          }
        }}
      />

      <CustomProviderDialog open={custom} onClose={() => setCustom(false)} taken={Object.keys(providers)} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add a custom provider: endpoint and key, find or type models, test each
// ---------------------------------------------------------------------------

type Wire = 'openai' | 'anthropic';
type ModelCheck = { state: 'testing' } | { state: 'ok' } | { state: 'bad'; detail: string };

function CustomProviderDialog({ open, onClose, taken }: { open: boolean; onClose: () => void; taken: string[] }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<Wire>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [key, setKey] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | undefined>();
  const [finding, setFinding] = useState(false);
  const [manual, setManual] = useState<string[]>([]);
  const [extra, setExtra] = useState('');
  const [checks, setChecks] = useState<Record<string, ModelCheck>>({});
  const [chosen, setChosen] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [tried, setTried] = useState(false);

  const problem = customProviderProblem({ name, baseUrl });
  const target = { type, baseUrl: baseUrl.trim(), apiKey: key.trim() || undefined };
  const models = [...new Set([...(found ?? []), ...manual])];
  // only models that answered their test are saved
  const passed = chosen.filter((m) => checks[m]?.state === 'ok');

  // a test speaks for one endpoint and key: changing them starts over
  const reset = () => {
    setFound(null);
    setNote(undefined);
    setChecks({});
    setChosen([]);
  };
  const close = () => {
    onClose();
    setName('');
    setType('openai');
    setBaseUrl('');
    setKey('');
    setManual([]);
    setExtra('');
    setTried(false);
    reset();
  };

  const find = async () => {
    setTried(true);
    if (problem) return;
    setFinding(true);
    try {
      const r = await api().probeProvider(target);
      setFound(r.models);
      setNote(r.ok ? undefined : r.detail);
    } catch (e) {
      setFound([]);
      setNote(errText(e));
    }
    setFinding(false);
  };

  const test = async (model: string) => {
    setChecks((c) => ({ ...c, [model]: { state: 'testing' } }));
    let next: ModelCheck;
    try {
      const r = await api().probeProviderModel({ ...target, model });
      next = r.ok ? { state: 'ok' } : { state: 'bad', detail: r.detail };
    } catch (e) {
      next = { state: 'bad', detail: errText(e) };
    }
    setChecks((c) => ({ ...c, [model]: next }));
    setChosen((c) => (next.state === 'ok' ? [...new Set([...c, model])] : c.filter((m) => m !== model)));
  };

  const add = async () => {
    const id = customProviderId(name, taken);
    setAdding(true);
    const ok = await save({ providers: { [id]: { type, name: name.trim(), baseUrl: target.baseUrl, models: passed } } });
    if (ok && target.apiKey) {
      try {
        await api().setSecret('providers', id, target.apiKey);
      } catch (e) {
        toast({ title: `${name.trim()} was added, but its key was not saved. ${errText(e)}`, level: 'error' });
      }
    }
    setAdding(false);
    if (!ok) return;
    await reloadConfig();
    void reloadModels();
    toast({ title: `${name.trim()} added with ${passed.length} ${passed.length === 1 ? 'model' : 'models'}.` });
    close();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      width={560}
      title="Add a custom provider"
      description="Any endpoint that speaks the OpenAI or Anthropic API."
      footer={
        <>
          <Button variant="quiet" onClick={close}>
            Cancel
          </Button>
          <Button variant="solid" disabled={!passed.length || !!problem} busy={adding ? 'Adding' : false} onClick={() => void add()}>
            {passed.length ? `Add with ${passed.length} ${passed.length === 1 ? 'model' : 'models'}` : 'Add'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name" error={tried && !name.trim() ? problem : undefined}>
          <Input value={name} placeholder="Experiential Labs" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="API style">
          <Segmented<Wire>
            label="API style"
            value={type}
            onChange={(v) => (setType(v), reset())}
            options={[
              { value: 'openai', label: 'OpenAI compatible' },
              { value: 'anthropic', label: 'Anthropic compatible' },
            ]}
          />
        </Field>
        <Field
          label="Base URL"
          help={type === 'openai' ? 'Up to the version, like https://api.example.com/v1. Models come from /models.' : 'Without /v1, like https://api.example.com. Models come from /v1/models.'}
          error={tried && name.trim() ? problem : undefined}
        >
          <Input mono value={baseUrl} placeholder={type === 'openai' ? 'https://api.example.com/v1' : 'https://api.example.com'} onChange={(e) => (setBaseUrl(e.target.value), reset())} onKeyDown={(e) => e.key === 'Enter' && void find()} />
        </Field>
        <Field label="API key" optional>
          <Input mono {...SECRET_FIELD} value={key} placeholder="Paste a key" onChange={(e) => (setKey(e.target.value), reset())} />
        </Field>
        <Button variant="outline" size="sm" busy={finding ? 'Finding models' : false} onClick={() => void find()}>
          Find models
        </Button>

        {note && <p className="m-0 text-[12px] leading-[1.4] text-fg-3 phone:text-[13px]">{note}</p>}
        {models.length > 0 && (
          <div className="rows">
            {models.map((m) => {
              const ck = checks[m];
              return (
                <div key={m} className="py-1.5">
                  <div className="flex items-center gap-3">
                    <Checkbox mono checked={chosen.includes(m)} disabled={ck?.state !== 'ok'} onChange={(v) => setChosen((c) => (v ? [...c, m] : c.filter((x) => x !== m)))} label={m} className="min-w-0 flex-1 py-0" />
                    {ck?.state === 'ok' && <Outcome word="Works" tone="ok" />}
                    {ck?.state === 'bad' && <Outcome word="Model is not valid" tone="fault" />}
                    <Button size="sm" variant="outline" busy={ck?.state === 'testing' ? 'Testing' : false} onClick={() => void test(m)}>
                      Test
                    </Button>
                  </div>
                  {ck?.state === 'bad' && <p className="m-0 mt-1 pl-6 text-[12px] leading-[1.4] text-fault phone:text-[13px]">{ck.detail}</p>}
                </div>
              );
            })}
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const v = extra.trim();
            setExtra('');
            if (v && !models.includes(v)) setManual((m) => [...m, v]);
          }}
        >
          <Input mono size="sm" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Add a model id by hand" aria-label="Model id to add" />
          <Button type="submit" size="sm" variant="outline" disabled={!extra.trim()}>
            Add id
          </Button>
        </form>
        <p className="m-0 text-[12px] leading-[1.4] text-fg-3 phone:text-[13px]">Test sends one tiny request to the model, a few tokens on your key. Only models that answer can be added.</p>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Several keys for one provider (core providers/pooled.ts): used in order,
// the next one after a 401, 429 or 402. Only labels and last 4 characters.
// ---------------------------------------------------------------------------

export function ProviderKeyList({ id, name }: { id: string; name: string }) {
  const mobile = useIsMobile();
  const size = mobile ? 'touch' : 'sm';
  const saved = useHub((s) => s.secrets?.providers.filter((n) => n === id || n.startsWith(`${id}#`)).length ?? 0);
  const [keys, setKeys] = useState<ProviderKeyDto[]>([]);
  // 'add' for a new key, or the index of the key being changed
  const [editing, setEditing] = useState<'add' | number>();
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState<string>();

  useEffect(() => {
    api()
      .providerKeys(id)
      .then((r) => setKeys(r.keys))
      .catch(() => {});
  }, [id, saved]);

  const call = async (what: string, u: ProviderKeysUpdate): Promise<boolean> => {
    setBusy(what);
    let done = false;
    try {
      setKeys((await api().editProviderKeys(id, u)).keys);
      done = true;
      await reloadConfig();
      void reloadModels();
    } catch (e) {
      toast({ title: `Could not save. ${errText(e)}`, level: 'error' });
    }
    setBusy(undefined);
    return done;
  };

  return (
    <div className="space-y-2">
      {keys.length > 1 && (
        <>
          <p className="m-0 text-[12px] leading-[1.45] text-fg-3 phone:text-[13px]">Used in this order. A key that is refused, rate limited or out of credit is skipped until it works again.</p>
          <KeyRows name={name} keys={keys} who="provider" busy={busy} size={size} mobile={mobile} onOrder={(order) => void call('order', { order })} onRemove={(i) => void call(`rm${i}`, { key: null, index: i })} onReplace={(i) => (setEditing(i), setKey(''), setLabel(''))} onRetry={(i) => void call(`retry${i}`, { index: i, retry: true })} />
        </>
      )}
      {editing !== undefined ? (
        <div className="flex flex-wrap items-center gap-2">
          {typeof editing === 'number' && <span className="text-[12.5px] text-fg-2 phone:text-[14px]">Change key {editing + 1}</span>}
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={typeof editing === 'number' ? (keys[editing]?.label ?? 'Label, optional') : 'Label, optional'} aria-label={`${name} key label`} className="w-[140px]!" size="sm" maxLength={40} />
          <Input mono {...SECRET_FIELD} value={key} onChange={(e) => setKey(e.target.value)} placeholder={typeof editing === 'number' ? 'New API key' : 'Another API key'} aria-label={`${name} another API key`} className="w-[220px]! phone:w-full!" size="sm" />
          <Button
            variant="solid"
            size={size}
            disabled={!key.trim()}
            busy={busy === 'save' ? 'Saving' : false}
            onClick={async () => {
              const lab = label.trim() ? { label: label.trim() } : {};
              // a change keeps the key's place and, with no new label, its label
              const u: ProviderKeysUpdate = typeof editing === 'number' ? { key: key.trim(), index: editing, ...lab } : { key: key.trim(), add: true, ...lab };
              if (await call('save', u)) (setKey(''), setLabel(''), setEditing(undefined));
            }}
          >
            Save
          </Button>
          <Button variant="quiet" size={size} onClick={() => (setEditing(undefined), setKey(''), setLabel(''))}>
            Cancel
          </Button>
        </div>
      ) : (
        <button type="button" className="text-[12.5px] text-fg-2 underline decoration-rule-2 underline-offset-[3px] hover:text-fg phone:text-[14px]" onClick={() => setEditing('add')}>
          Add another key
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// A provider that is turned off
// ---------------------------------------------------------------------------

function OffProviderRow({ id, name, menu }: { id: string; name: string; menu: MenuItem[] }) {
  const mobile = useIsMobile();
  const info = providerInfo(id);
  const ident = (
    <span className="flex min-w-0 items-center gap-3.5">
      <CompanyMark provider={id} size={22} tone="mono" fallbackName={name} className="text-fg-3" />
      <span className="min-w-0">
        <span className="block truncate text-[13.5px] font-medium text-fg-2 phone:text-[15px]">{name}</span>
        <span className="block truncate text-[12px] text-fg-3 phone:text-[13px]">Its models are hidden from pickers.</span>
      </span>
    </span>
  );
  const menuCell = (
    <Menu
      items={menu}
      label={`${name} actions`}
      trigger={({ ref, props }) => (
        <IconButton ref={ref} label="More actions" size={mobile ? 'touch' : 'sm'} {...props}>
          <MoreHorizontal />
        </IconButton>
      )}
    />
  );
  if (mobile)
    return (
      <div className="flex items-center gap-3 py-3">
        <span className="min-w-0 flex-1">{ident}</span>
        <Outcome word="Off" tone="dim" />
        {menuCell}
      </div>
    );
  return (
    <div className={cn('grid items-center gap-x-4 py-3', PROVIDER_COLS)}>
      {ident}
      <span className="text-[13px] text-fg-3">{info?.signIn === 'none' ? 'No key' : 'API key'}</span>
      <span className="text-[13px] text-fg-3">Turned off</span>
      <Outcome word="Off" tone="dim" />
      {menuCell}
    </div>
  );
}

// ---------------------------------------------------------------------------
// A plan signed in through a CLI
// ---------------------------------------------------------------------------

type LoginState = { state: 'testing' } | { state: 'ok'; detail: string } | { state: 'missing'; detail: string } | { state: 'off' };

function HarnessLoginRow({ login, cfg, onRetest }: { login: (typeof HARNESS_LOGINS)[number]; cfg?: ProviderCfg; onRetest: () => void }) {
  const mobile = useIsMobile();
  const devices = useHub((s) => s.devices);
  const hubName = useHub((s) => s.hub?.name ?? 'the hub');
  const off = cfg?.enabled === false;
  const [r, setR] = useState<LoginState>(off ? { state: 'off' } : { state: 'testing' });
  const on = Object.values(devices).filter((d) => d.info?.clis?.[login.cli]);

  useEffect(() => {
    if (off) return;
    let alive = true;
    api()
      .testProvider(login.id)
      .then((x) => alive && setR(x.ok ? { state: 'ok', detail: x.detail } : { state: 'missing', detail: x.detail }))
      .catch((e) => alive && setR({ state: 'missing', detail: errText(e) }));
    return () => {
      alive = false;
    };
  }, [login.id, off]);

  const result: ReactNode =
    r.state === 'testing' ? (
      <LiveStatus state="tool" label="Checking" />
    ) : r.state === 'ok' ? (
      <span title={r.detail}>
        <Outcome word="Signed in" tone="ok" />
      </span>
    ) : r.state === 'off' ? (
      <Outcome word="Off" tone="dim" />
    ) : (
      <Outcome word={on.length ? `Not on ${hubName}` : 'Not found'} tone="dim" />
    );

  const setOn = (on: boolean) => void save({ providers: { [login.id]: { enabled: on } } }).then((ok) => ok && (reloadModels(), onRetest()));
  const menu: MenuItem[] = [{ label: 'Check again', onSelect: onRetest, disabled: off }];
  const toggle = <OnOff label={`Use ${login.name} as an engine`} size={mobile ? 'touch' : 'sm'} checked={!off} onChange={setOn} />;

  const ident = (
    <span className="flex min-w-0 items-center gap-3.5">
      <HarnessMark harness={login.id} size={22} />
      <span className="min-w-0">
        <span className="block truncate text-[13.5px] font-medium text-fg phone:text-[15px]">{login.name}</span>
        <span className="block truncate text-[12px] text-fg-3 phone:text-[13px]">With your {login.plan} login</span>
      </span>
    </span>
  );
  const where = on.length ? `On ${on.map((d) => d.name).join(', ')}` : 'Not on a paired machine';
  const menuCell = (
    <Menu
      items={menu}
      label={`${login.plan} actions`}
      trigger={({ ref, props }) => (
        <IconButton ref={ref} label="More actions" size={mobile ? 'touch' : 'sm'} {...props}>
          <MoreHorizontal />
        </IconButton>
      )}
    />
  );

  return (
    <div className="py-3">
      {mobile ? (
        <>
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1">{ident}</span>
            {toggle}
          </div>
          <div className="mt-1.5 flex items-center gap-2 pl-[36px] text-[13px] text-fg-3">
            <span className="min-w-0 flex-1 truncate">{where}</span>
            <span className="shrink-0">{result}</span>
            {menuCell}
          </div>
        </>
      ) : (
        <div className={cn('grid items-center gap-x-4', PROVIDER_COLS)}>
          {ident}
          <span className="text-[13px] text-fg-3">CLI login</span>
          <span className="min-w-0 truncate text-[13px] text-fg-3" title={on.map((d) => `${d.name} ${d.info?.clis?.[login.cli] ?? ''}`).join(', ')}>
            {where}
          </span>
          <span className="flex min-w-0 items-center gap-2 text-[13px]">
            <span className="min-w-0 truncate">{result}</span>
            {toggle}
          </span>
          {menuCell}
        </div>
      )}
      {r.state === 'missing' && <p className={cn('mt-1.5 text-[12px] leading-[1.4] text-fg-3 phone:text-[13px]', !mobile && 'pl-[36px]')}>{r.detail}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Details under a provider row
// ---------------------------------------------------------------------------

function ProviderDetail({ id, cfg, onClose }: { id: string; cfg?: ProviderCfg; onClose: () => void }) {
  const groups = useHub((s) => s.models);
  const limits = useHub((s) => s.limits);
  const info = providerInfo(id);
  const group: ModelGroup | undefined = groups.find((g) => g.provider === id);
  const [baseUrl, setBaseUrl] = useState(cfg?.baseUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [extra, setExtra] = useState('');
  const chosen = cfg?.models ?? [];
  const ids = useMemo(() => {
    const fromGroup = (group?.models ?? []).map((m) => m.ref.slice(id.length + 1));
    return [...new Set([...fromGroup, ...chosen])];
  }, [group, chosen, id]);
  const isOn = (m: string) => !chosen.length || chosen.includes(m);
  const plan = cfg?.subscription ? limits[cfg.subscription] : undefined;

  const setModels = (next: string[]) => {
    // every model checked means "all of them": clear the list so new ones appear on their own
    const all = next.length === ids.length && ids.every((m) => next.includes(m));
    void save({ providers: { [id]: { models: all ? [] : next } } }).then((ok) => {
      if (ok) void reloadModels();
    });
  };

  const saveUrl = async () => {
    setSaving(true);
    const ok = await save({
      providers: { [id]: { baseUrl: baseUrl.trim() || undefined } },
    });
    setSaving(false);
    if (ok) {
      toast({ title: `Base URL for ${info?.name ?? id} saved.` });
      void reloadModels();
    }
  };

  return (
    <div className="space-y-5 border-l border-rule-2 pb-2 pl-4 anim-fade">
      <div>
        <label htmlFor={`url-${id}`} className="text-[12px] font-medium text-fg-2 phone:text-[13px]">
          Base URL
        </label>
        <div className="mt-1.5 flex gap-2">
          <Input
            id={`url-${id}`}
            mono
            size="sm"
            value={baseUrl}
            placeholder={info ? `https://${info.host}` : 'https://'}
            onChange={(e) => setBaseUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void saveUrl()}
          />
          <Button size="sm" variant="outline" disabled={(cfg?.baseUrl ?? '') === baseUrl.trim()} busy={saving ? 'Saving' : false} onClick={() => void saveUrl()}>
            Save
          </Button>
        </div>
        <p className="mt-1.5 text-[12px] text-fg-3">Leave empty for the provider's own address. Set it for a proxy or a compatible server.</p>
      </div>

      {ids.length > 0 && (
        <div>
          <div className="flex items-baseline gap-2">
            <span className="text-[12px] font-medium text-fg-2 phone:text-[13px]">Models in pickers</span>
            <span className="num text-[12px] text-fg-3">{chosen.length ? `${chosen.length} of ${ids.length}` : `all ${ids.length}`}</span>
          </div>
          <div className="mt-1 rows">
            {ids.map((m) => {
              const info = group?.models.find((x) => x.ref === `${id}/${m}`);
              return (
                <div key={m} className="flex items-center gap-3 py-1.5">
                  <Checkbox
                    checked={isOn(m)}
                    onChange={(v) => setModels(v ? [...(chosen.length ? chosen : ids.filter(isOn)), m] : (chosen.length ? chosen : ids).filter((x) => x !== m))}
                    label={<ModelName model={`${id}/${m}`} as="model" size={14} tone="brand" />}
                    className="min-w-0 flex-1 py-0"
                  />
                  <span className="font-mono text-[11.5px] text-fg-3">{m}</span>
                  {info && (
                    <span className="num w-[120px] shrink-0 text-right text-[12px] text-fg-3 phone:hidden">
                      {contextLabel(info.contextWindow)}
                      {info.inputPrice || info.outputPrice ? `, $${info.inputPrice} / $${info.outputPrice}` : ', plan'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const v = extra.trim();
              if (!v || ids.includes(v)) return setExtra('');
              setModels([...(chosen.length ? chosen : ids), v]);
              setExtra('');
            }}
          >
            <Input mono size="sm" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Add a model id" aria-label="Model id to add" />
            <Button type="submit" size="sm" variant="outline" disabled={!extra.trim()}>
              Add
            </Button>
          </form>
        </div>
      )}

      {(plan || cfg?.apiKeyEnv) && (
        <div className="space-y-1 text-[12px] text-fg-3 phone:text-[13px]">
          {plan && <p className="m-0">Usage counts toward the {plan.label.replace(/\s*·\s*/g, ', ')} limits.</p>}
          {cfg?.apiKeyEnv && (
            <p className="m-0">
              Without a saved key, the hub reads <span className="mono text-fg-2">${cfg.apiKeyEnv}</span>.
            </p>
          )}
        </div>
      )}
      <button type="button" className="text-[12px] text-fg-3 hover:text-fg" onClick={onClose}>
        Hide details
      </button>
    </div>
  );
}
