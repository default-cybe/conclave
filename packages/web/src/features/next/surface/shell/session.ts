import { createStore } from 'zustand/vanilla';
import { ApiError, type ConclaveClient } from '@conclave/core/client';
import { NOTE_LIMIT, submission, surfaceData, SUBMIT_TOO_LONG, validId, validateSurface, validSurfaceId, validValue, writable, type SurfaceLayout, type SurfaceSnapshot, type SurfaceState, type SurfaceTemplate } from '@conclave/core/surface/spec';

const templates = '/api/next/surface-templates';
type State = SurfaceSnapshot & { templates: SurfaceTemplate[]; error?: string; unavailable?: boolean; invoking?: string; busy?: boolean };
type Change = { field: string; value: unknown };
const empty: State = { surfaces: [], offers: [], templates: [] };

/** One mounted session, bound to the client that loaded it. Socket events invalidate, never execute. */
export function surfaceSession(client: ConclaveClient, id: string) {
  const root = `/api/sessions/${encodeURIComponent(id)}`;
  const path = `${root}/surfaces`;
  const scope = `?sessionId=${encodeURIComponent(id)}`;
  const store = createStore<State>(() => empty);
  const { getState: get, setState: set } = store;
  let disposed = false;
  let read = 0;
  let timer: ReturnType<typeof setTimeout>;
  const fail = (e: unknown) => {
    if (!disposed) set({ error: e instanceof ApiError && e.status === 409 ? 'Controls changed. Review the latest values before trying again.' : e instanceof Error ? e.message : 'Could not reach the hub.' });
  };
  async function refresh() {
    if (disposed) return;
    const n = ++read;
    try {
      const snapshot = await client.request<SurfaceSnapshot>('GET', path);
      if (disposed || n !== read) return;
      for (const s of snapshot.surfaces) {
        if (!Number.isSafeInteger(s.revision) || !validateSurface({ ...s.spec, dataModel: s.dataModel }).ok) throw new Error('Invalid controls from hub.');
      }
      set({ accepted: undefined, dismissedOffer: undefined, offerRevision: undefined, ...snapshot, unavailable: false });
    } catch (e) {
      if (disposed || n !== read) return;
      if (e instanceof ApiError && e.status === 404) set({ ...empty, unavailable: true }, true);
      else fail(e);
    }
  }
  function invalidate() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 80);
  }
  async function loadTemplates() {
    try {
      const { templates: list } = await client.request<{ templates: SurfaceTemplate[] }>('GET', templates + scope);
      if (!disposed) set({ templates: list });
    } catch (e) { fail(e); }
  }
  async function mutate(method: string, url: string, body?: unknown) {
    if (disposed || get().busy) return;
    set({ busy: true, error: undefined });
    try {
      await client.request(method, url, body);
    } catch (e) { fail(e); }
    if (disposed) return;
    if (url.startsWith(templates)) { await loadTemplates(); if (get().error) await refresh(); }
    else await refresh();
    if (!disposed) set({ busy: false });
  }

  // Advance queued edits only across our own acknowledged writes, never another device's revision.
  const acknowledged = new WeakMap<SurfaceState, number>();
  const chains = new Map<string, { done: Promise<void>; base: number; revision: number; failed: boolean }>();
  function input(s: SurfaceState, body: { changes: Change[] } | { invoke: string }) {
    const key = s.spec.surfaceId;
    if (disposed || get().invoking) return;
    const chain = chains.get(key) ?? { done: Promise.resolve(), base: s.revision, revision: acknowledged.get(s) ?? s.revision, failed: false };
    chains.set(key, chain);
    if ('invoke' in body) set({ invoking: key });
    const done = chain.done.then(async () => {
      if (disposed || chain.failed) return;
      try {
        if (s.revision !== chain.base && s.revision !== chain.revision) throw new ApiError(409, 'Conflict');
        if ('changes' in body && body.changes.some(({ field, value }) => !validId(field) || !writable(s.spec.fields[field]) || !validValue(s.spec.fields[field]!, value))) throw new Error('Check the control value.');
        set({ error: undefined });
        const reply = await client.request<{ revision: number }>('POST', `${path}/${key}/input`, { baseRevision: chain.revision, ...body });
        chain.revision = reply.revision;
        if ('changes' in body) acknowledged.set(s, reply.revision);
      } catch (e) {
        chain.failed = true;
        fail(e);
      }
    }).finally(async () => {
      if (chain.done !== done) return;
      chains.delete(key);
      clearTimeout(timer);
      await refresh();
      if (!disposed && 'invoke' in body) set({ invoking: undefined });
    });
    chain.done = done;
    return done;
  }
  return {
    id, store, refresh, invalidate, loadTemplates,
    retry() { set({ error: undefined }); return refresh(); },
    reopen: (offer: string, baseRevision: number) => validSurfaceId(offer) && mutate('POST', `${root}/surface-offers/${offer}`, { reopen: true, baseRevision }),
    decide: (offer: string, accept: boolean, baseRevision: number) => validSurfaceId(offer) && mutate('POST', `${root}/surface-offers/${offer}`, { accept, baseRevision }),
    close: (s: SurfaceState) => mutate('DELETE', `${path}/${s.spec.surfaceId}?baseRevision=${s.revision}`),
    layout: (s: SurfaceState, layout: SurfaceLayout) => mutate('PATCH', `${path}/${s.spec.surfaceId}/layout`, { ...layout, baseRevision: s.revision }),
    pin: (s: SurfaceState, name: string, labels?: Record<string,string>) => mutate('POST', templates, { sessionId: id, surfaceId: s.spec.surfaceId, baseRevision: s.revision, name, labels, pin: true }),
    changeTemplate(t: SurfaceTemplate, patch?: { name?: string; pinned?: boolean }) {
      const url = `${templates}/${encodeURIComponent(t.id)}${scope}`;
      return patch ? mutate('PATCH', url, { ...patch, baseRevision: t.revision }) : mutate('DELETE', `${url}&baseRevision=${t.revision ?? 0}`);
    },
    commit: (s: SurfaceState, changes: Change[]) => input(s, { changes }),
    invoke(s: SurfaceState, name: string, confirm: (question: string) => boolean) {
      const action = validId(name) && s.spec.actions?.[name];
      if (!action || get().invoking || get().error) return;
      if (action.submit) {
        const current = get().surfaces.find(item => item.spec.surfaceId === s.spec.surfaceId);
        if (!current || current.revision !== (acknowledged.get(s) ?? s.revision) || chains.has(s.spec.surfaceId)) return fail(new ApiError(409, 'Conflict'));
        const values = submission(current);
        if (surfaceData(values).length > NOTE_LIMIT) return fail(new Error(SUBMIT_TOO_LONG));
        if (!confirm(`Send these values to the agent, including hidden controls?\n${JSON.stringify(values, null, 2)}\n${action.confirm ?? ''}`)) return;
      } else if ((action.confirm || action.intent === 'danger' || s.spec.html) && !confirm(`${action.label}?\n${action.confirm ?? ''}`)) return;
      return input(s, { invoke: name });
    },
    // The guarded binary client method keeps authorization out of media URLs and the renderer.
    asset: (key: string, asset: string) => client['blob'](`${path}/${key}/assets/${asset}`),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      set(empty, true);
    },
  };
}
export type SurfaceSession = ReturnType<typeof surfaceSession>;
