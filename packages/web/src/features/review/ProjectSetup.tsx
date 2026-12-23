/**
 * The Setup tab of a Security project: what its chats are told, may test and
 * sign in with. A login's password and header values go to the hub once: they
 * live in the open form only, never in the store, a toast or an error.
 */
import { useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Link } from 'wouter';
import { ApiError } from '@conclave/core/client';
import type { SecurityLogin, SecurityLoginInput, SecurityProject, SecurityProjectDetail, SecurityProjectPatch } from '@conclave/core/client/security-projects';
import { LOGIN_MAX } from '@conclave/core/client/security-projects';
import { api } from '@/lib/api';
import { cn } from '@/lib/text';
import { useLoad } from '@/lib/hooks';
import { memberNow, toast, useHub } from '@/store/store';
import { Button, IconButton } from '@/components/ui/Button';
import { Field, Help, Input, Select, Textarea } from '@/components/ui/Field';
import { ConfirmDialog, Dialog } from '@/components/ui/Overlay';
import { SectionHeading } from '@/components/ui/Section';
import { changeLogins, hostsOf } from './projects';

const T13 = 'text-[13px] phone:text-[14px]';
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

const Quiet = ({ children }: { children: ReactNode }) => <p className={cn('m-0 pt-3 leading-[1.5] text-fg-3', T13)}>{children}</p>;
const Alert = ({ children }: { children: ReactNode }) => (
  <p role="alert" className={cn('m-0 pt-3 text-fault', T13)}>
    {children}
  </p>
);

export function Setup({ d, onEditBrief, onSave }: { d: SecurityProjectDetail; onEditBrief: () => void; onSave: (p: SecurityProjectPatch) => Promise<string | undefined> }) {
  const { project, scope, logins } = d;
  const member = useHub(() => memberNow());
  const hosts = [
    ['In scope', scope.inScope],
    ['Out of scope', scope.outOfScope],
    ['Lab', scope.lab],
    ['Hours', scope.hours ?? []],
    ['Headers', scope.headers ?? []],
    ['Until', scope.expires ? [scope.expires.slice(0, 10)] : []],
  ] as const;
  return (
    <div className="mt-5 grid max-w-[720px] grid-cols-[minmax(0,1fr)] gap-8">
      <section aria-label="Brief">
        <SectionHeading action={{ label: 'Edit brief', onClick: onEditBrief }}>Brief</SectionHeading>
        {project.brief ? <p className="m-0 pt-3 text-[14px] leading-[1.55] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere] phone:text-[15px]">{project.brief}</p> : <Quiet>No brief yet. New chats start with it: the goal, and what to leave alone.</Quiet>}
      </section>
      <section aria-label="Scope">
        <SectionHeading>Scope</SectionHeading>
        {scope.state === 'ok' && (
          <dl className={cn('m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 gap-y-2 pt-3', T13)}>
            {hosts.map(
              ([name, list]) =>
                list.length > 0 && (
                  <div key={name} className="contents">
                    <dt className="text-fg-3">{name}</dt>
                    <dd className={cn('m-0 text-fg-2 [overflow-wrap:anywhere]', name === 'Until' ? 'num' : 'mono')}>{list.join(', ')}</dd>
                  </div>
                ),
            )}
          </dl>
        )}
        <Quiet>Read from scope.yaml in the project's folder. Change it there.</Quiet>
      </section>
      {logins && !member && <Logins projectId={project.id} logins={logins} />}
      {project.inbox !== undefined && <TestInbox project={project} onSave={onSave} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Role logins
// ---------------------------------------------------------------------------

function Logins({ projectId, logins }: { projectId: string; logins: SecurityLogin[] }) {
  const [form, setForm] = useState<SecurityLogin | 'new'>();
  const [removing, setRemoving] = useState<SecurityLogin>();
  const [error, setError] = useState<string>();
  const box = useRef<HTMLElement>(null);
  const remove = async (l: SecurityLogin) => {
    setError(undefined);
    try {
      await api().removeSecurityLogin(projectId, l.id);
    } catch (e) {
      // gone already is what was asked for
      if (!(e instanceof ApiError && e.status === 404)) return setError(`${l.label} was not removed: ${words(e)}`);
    }
    changeLogins(projectId, (list) => list.filter((x) => x.id !== l.id));
    // its Remove button is gone: the section's first button takes the focus
    requestAnimationFrame(() => box.current?.querySelector('button')?.focus());
  };
  return (
    <section ref={box} aria-label="Role logins">
      <SectionHeading count={logins.length || undefined} action={{ label: 'Add login', onClick: () => setForm('new') }}>
        Role logins
      </SectionHeading>
      <Quiet>Chats use a login by its label and never see its password or header values.</Quiet>
      {error && <Alert>{error}</Alert>}
      {logins.length > 0 && (
        <ul className="rows mt-2" aria-label="Role logins">
          {logins.map((l) => (
            <li key={l.id} className="flex items-start gap-3 py-[var(--row-py)]">
              <div className="min-w-0 flex-1">
                <p className="t-row m-0 text-fg [overflow-wrap:anywhere]">{l.label}</p>
                <p className="m-0 mt-0.5 text-[12px] leading-[1.4] text-fg-3 [overflow-wrap:anywhere] phone:text-[13px]">
                  {l.username && `${l.username}, `}
                  <span className="mono">{l.hosts.join(', ')}</span>
                </p>
                <p className="m-0 mt-0.5 text-[12px] leading-[1.4] text-fg-3 [overflow-wrap:anywhere] phone:text-[13px]">
                  Saved: {[l.password && 'password', ...l.headers.map((h) => `${h} header`)].filter(Boolean).join(', ') || 'nothing'}
                </p>
              </div>
              <Button size="sm" variant="quiet" aria-label={`Edit ${l.label}`} onClick={() => setForm(l)}>
                Edit
              </Button>
              <Button size="sm" variant="quiet" aria-label={`Remove ${l.label}`} onClick={() => setRemoving(l)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {form && <LoginForm projectId={projectId} login={form === 'new' ? undefined : form} onClose={() => setForm(undefined)} />}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(undefined)}
        onConfirm={() => remove(removing!)}
        title={`Remove the login ${removing?.label}?`}
        body="Its password and headers are deleted from the hub. Chats can no longer act as this account."
        confirm="Remove"
        busy="Removing"
      />
    </section>
  );
}

type Header = { name: string; value: string };

function LoginForm({ projectId, login, onClose }: { projectId: string; login?: SecurityLogin; onClose: () => void }) {
  const [label, setLabel] = useState(login?.label ?? '');
  const [hosts, setHosts] = useState(login?.hosts.join('\n') ?? '');
  const [username, setUsername] = useState(login?.username ?? '');
  const [password, setPassword] = useState('');
  const [dropPassword, setDropPassword] = useState(false);
  /** Undefined: untouched, so the saved ones stay. */
  const [headers, setHeaders] = useState<Header[]>();
  const [error, setError] = useState<{ at?: 'label' | 'hosts' | 'headers'; text: string }>();
  const [busy, setBusy] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const saved = login?.headers ?? [];
  const at = (field: string) => error?.at === field && <span role="alert">{error.text}</span>;

  const save = async () => {
    if (busy) return;
    const list = hostsOf(hosts);
    const named = (headers ?? []).map((h) => ({ name: h.name.trim(), value: h.value })).filter((h) => h.name || h.value);
    if (!label.trim()) return setError({ at: 'label', text: 'Give the login a label.' });
    if (!list.length) return setError({ at: 'hosts', text: 'Name at least one host. The login is sent nowhere else.' });
    // checked here, so a value pasted into the name is never sent, or repeated in the hub's answer
    if (named.some((h) => !/^[A-Za-z0-9_-]+$/.test(h.name))) return setError({ at: 'headers', text: 'A header name has letters, digits and dashes only. The value goes in the second field.' });
    if (named.some((h) => !h.value)) return setError({ at: 'headers', text: 'Give every header a value, or take it off the list.' });
    if (new Set(named.map((h) => h.name.toLowerCase())).size < named.length) return setError({ at: 'headers', text: 'Each header can be there once.' });
    const input: SecurityLoginInput = {
      label: label.trim(),
      hosts: list,
      username: username.trim(),
      ...(password ? { password } : dropPassword ? { password: null } : {}),
      ...(headers && (login || named.length) ? { headers: Object.fromEntries(named.map((h) => [h.name, h.value])) } : {}),
    };
    setError(undefined);
    setBusy(true);
    try {
      const { id, label: name, hosts: to, username: user, headers: names, password: has, updatedAt } = await api().saveSecurityLogin(projectId, input, login?.id);
      const next: SecurityLogin = { id, label: name, hosts: to, username: user, headers: names, password: has === true, updatedAt };
      changeLogins(projectId, (l) => (l.some((x) => x.id === id) ? l.map((x) => (x.id === id ? next : x)) : [...l, next]));
      toast({ title: `Saved the login ${name}`, level: 'success' });
      onClose();
    } catch (e) {
      setBusy(false);
      setError({ text: words(e) });
    }
  };
  const setHeader = (i: number, patch: Partial<Header>) => setHeaders((l) => l?.map((h, n) => (n === i ? { ...h, ...patch } : h)));

  return (
    <Dialog
      open
      onClose={onClose}
      title={login ? `Edit ${login.label}` : 'Add login'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy ? 'Saving' : undefined} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Label" error={at('label') || undefined} help="One word for the role, like viewer or tenant-b.">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} autoCapitalize="off" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Hosts" error={at('hosts') || undefined} help="One per line. The login is sent to these only.">
          <Textarea rows={2} value={hosts} onChange={(e) => setHosts(e.target.value)} placeholder="app.acme.test" autoCapitalize="off" spellCheck={false} />
        </Field>
        <Field label="Username" optional>
          <Input value={username} onChange={(e) => setUsername(e.target.value)} maxLength={LOGIN_MAX.username} autoCapitalize="off" autoComplete="off" spellCheck={false} />
        </Field>
        <div>
          <Field label="Password" optional={!login?.password} help={!login?.password ? undefined : dropPassword ? 'The saved password is removed when you save.' : 'A password is saved. Type a new one to replace it.'}>
            <Input type="password" value={password} disabled={dropPassword} onChange={(e) => setPassword(e.target.value)} maxLength={LOGIN_MAX.value} autoComplete="off" placeholder={login?.password ? 'Leave empty to keep it' : ''} />
          </Field>
          {login?.password && (
            <button type="button" className={cn('link tap mt-1.5', T13)} onClick={() => (setPassword(''), setDropPassword(!dropPassword))}>
              {dropPassword ? 'Keep the saved password' : 'Remove the saved password'}
            </button>
          )}
        </div>
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-1.5 p-0 text-[12px] font-medium text-fg-2 phone:text-[13px]">
            Headers {!saved.length && <span className="ml-1 font-normal text-fg-3">optional</span>}
          </legend>
          {saved.length > 0 && <Help>{headers ? `Saving replaces all the saved headers: ${saved.join(', ')}.` : `Saved: ${saved.join(', ')}. The values stay on the hub.`}</Help>}
          {headers?.map((h, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input className="min-w-0 flex-1" aria-label={`Header ${i + 1} name`} autoFocus={!h.name} value={h.name} onChange={(e) => setHeader(i, { name: e.target.value })} placeholder="Cookie" autoCapitalize="off" autoComplete="off" spellCheck={false} />
              <Input className="min-w-0 flex-1" type="password" aria-label={`Header ${i + 1} value`} autoFocus={i === 0 && !!h.name} value={h.value} onChange={(e) => setHeader(i, { value: e.target.value })} maxLength={LOGIN_MAX.value} placeholder="Value" autoComplete="off" />
              <IconButton size="sm" label={`Remove header ${i + 1}`} onClick={() => (setHeaders(headers.filter((_, n) => n !== i)), addRef.current?.focus())}>
                <X aria-hidden />
              </IconButton>
            </div>
          ))}
          {error?.at === 'headers' && <Help error>{at('headers')}</Help>}
          <div className="flex flex-wrap gap-2">
            {saved.length > 0 && !headers ? (
              <Button size="sm" onClick={() => setHeaders(saved.map((name) => ({ name, value: '' })))}>
                Replace headers
              </Button>
            ) : (
              <Button ref={addRef} size="sm" disabled={(headers?.length ?? 0) >= LOGIN_MAX.headers} onClick={() => setHeaders([...(headers ?? []), { name: '', value: '' }])}>
                Add header
              </Button>
            )}
            {saved.length > 0 && headers && (
              <Button size="sm" variant="quiet" onClick={() => setHeaders(undefined)}>
                Keep the saved headers
              </Button>
            )}
          </div>
        </fieldset>
        {error && !error.at && (
          <p role="alert" className={cn('m-0 text-fault', T13)}>
            {error.text}
          </p>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Test inbox
// ---------------------------------------------------------------------------

function TestInbox({ project, onSave }: { project: SecurityProject; onSave: (p: SecurityProjectPatch) => Promise<string | undefined> }) {
  const { data, loading, error: unread, reload } = useLoad(() => api().pimSettings(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const accounts = data?.accounts.filter((a) => a.mail) ?? [];
  const inbox = project.inbox ?? '';
  const pick = async (next: string) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setError(await onSave({ inbox: next, updatedAt: project.updatedAt }));
    setBusy(false);
  };
  return (
    <section aria-label="Test inbox">
      <SectionHeading>Test inbox</SectionHeading>
      <Quiet>Chats get a separate plus address for each test account and read only mail sent to those addresses.</Quiet>
      {unread ? (
        <Alert>
          The mail accounts could not be read: {unread}.{' '}
          <button type="button" className="link" onClick={reload}>
            Try again
          </button>
        </Alert>
      ) : !data ? (
        loading && <Quiet>Loading the mail accounts…</Quiet>
      ) : !accounts.length && !inbox ? (
        <Quiet>
          No mail account is connected.{' '}
          <Link href="/settings/calmail" className="link">
            Settings, Calendar and mail
          </Link>
        </Quiet>
      ) : (
        <div className="flex flex-wrap items-center gap-3 pt-3">
          <Select aria-label="Mail account" className="w-[300px] max-w-full" value={inbox} onChange={(e) => void pick(e.target.value)}>
            <option value="">None</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
            {inbox && !accounts.some((a) => a.id === inbox) && <option value={inbox}>An account no longer connected</option>}
          </Select>
          <span role="status" className={cn('text-fg-3', T13)}>
            {busy && 'Saving…'}
          </span>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
    </section>
  );
}
