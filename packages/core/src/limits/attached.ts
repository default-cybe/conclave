/**
 * The engine's route gates and host guard (#419), attached the way
 * workflows/attached.ts attaches the workflow service, so an engine built
 * without them (server test fakes) runs every call ungated.
 */
import type { ConclaveConfig } from '../config/schema';
import { DEFAULTS } from '../workflows/limits';
import { HostGuard, type HostSample } from './host';
import { RouteGates } from './routes';

const routes = new WeakMap<object, RouteGates>();
const hosts = new WeakMap<object, HostGuard>();

export function routesOf(engine: object): RouteGates | undefined {
  return routes.get(engine);
}

export function hostOf(engine: object): HostGuard | undefined {
  return hosts.get(engine);
}

/** True unless the owner turned adaptive limits off (workflows.adaptive false: the fixed caps of 0.4.116). */
export function adaptiveOn(cfg: Pick<ConclaveConfig, 'workflows'>): boolean {
  return cfg.workflows?.adaptive !== false;
}

/** An idle hub, for engines with no background timers (tests set their own sampler). */
const IDLE: () => HostSample = () => ({ load1: 0, cores: 2, memAvailable: 8 * 1024 ** 3, memTotal: 8 * 1024 ** 3, rss: 0, at: Date.now() });

interface Host {
  config: { get(): ConclaveConfig; onChange(fn: () => void): () => void };
  repos: { kv: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void } };
  bus: { emit(e: { type: 'routes.updated' }): void };
}

export function attachRoutes(engine: Host, opts: { timer?: boolean } = {}): { routes: RouteGates; host: HostGuard } {
  const cfg = () => engine.config.get();
  const r = new RouteGates({
    kv: engine.repos.kv,
    perProvider: () => cfg().workflows?.perProvider ?? DEFAULTS.perProvider,
    onChange: () => engine.bus.emit({ type: 'routes.updated' }),
  });
  const h = new HostGuard({
    ...(opts.timer === false ? { sampler: IDLE, timer: false } : {}),
    agentCommands: () => cfg().server.agentCommands,
    onChange: () => r.changed(),
  });
  const off = engine.config.onChange(() => r.refresh());
  routes.set(engine, r);
  hosts.set(engine, h);
  offs.set(engine, off);
  return { routes: r, host: h };
}

const offs = new WeakMap<object, () => void>();

export function detachRoutes(engine: object): void {
  offs.get(engine)?.();
  routes.get(engine)?.dispose();
  hosts.get(engine)?.dispose();
  routes.delete(engine);
  hosts.delete(engine);
  offs.delete(engine);
}
