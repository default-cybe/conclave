/**
 * Host guard (#419): the hub's own CPU and memory. Agents mostly wait on the
 * network, but their tool calls run commands on the hub. Two holds:
 *
 * - Local agent commands at once (server.agentCommands, default cores x 2):
 *   agentCommandGate in tools/heavy-gate.ts, taken by tools/bash.ts on the
 *   hub's own machine. The owner's own chat turn never waits (counted, runs
 *   at once); agents wait in a FIFO line; background shells are counted but
 *   never wait, and die with a stopped subagent; paired devices are never held.
 * - New-agent admission: a workflow agent, Task child or Delegate starts only
 *   while CPU pressure (/proc/pressure/cpu "some avg10") is under 60 % and at
 *   least 15 % of memory is free. Without PSI (macOS, Windows, old kernels)
 *   the CPU test is load1 < cores x 2. A running agent and a model request
 *   are never held, nor the owner's own turn.
 */
import { availableParallelism, freemem, loadavg, totalmem } from 'node:os';
import { readFileSync } from 'node:fs';
import { agentCommandGate } from '../tools/heavy-gate';
import { shellRegistry, type ShellInfo } from '../tools/shells';
import { logger } from '../util/log';
import type { RouteClass } from './routes';

const log = logger('host');

export const HOST_TUNING = {
  sampleMs: 2000,
  /** Admit new agents while CPU pressure "some avg10" is under this percent. */
  cpuSomeBusy: 60,
  /** Without PSI: admit new agents while load1 is under cores x this. */
  loadPerCore: 2,
  /** Admit new agents while at least this share of memory is available. */
  minFreeShare: 0.15,
  recheckMs: 2000,
  /** A new agent never waits longer than this: in a container load1 can be the whole host's, which may never drop. */
  maxWaitMs: 60_000,
};

export interface HostSample {
  load1: number;
  cores: number;
  /** /proc/pressure/cpu "some avg10" in percent; undefined without PSI. In an LXC container lxcfs gives the container's own, while load1 is the whole host's. */
  cpuSome?: number;
  memAvailable: number;
  memTotal: number;
  rss: number;
  at: number;
}

export interface HostSnapshot extends HostSample {
  commands: { running: number; waiting: number; cap: number };
  /** Background commands agents left running (servers, watchers): each holds a command slot until it ends or its session is stopped. */
  background: Array<Pick<ShellInfo, 'id' | 'sessionId' | 'command' | 'startedAt'>>;
  admission: { waiting: number; busy: boolean };
}

/**
 * MemAvailable and MemTotal from one /proc/meminfo text, else os.freemem()
 * and os.totalmem(). Both from the same file: in an LXC container lxcfs
 * gives /proc/meminfo the container's numbers, but os.totalmem() is the
 * whole host's, so mixing them held every new agent on a small container.
 */
export function memory(meminfo: string | undefined): { memAvailable: number; memTotal: number } {
  const kb = (key: string) => {
    const m = meminfo ? new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm').exec(meminfo) : null;
    return m ? Number(m[1]) * 1024 : undefined;
  };
  const avail = kb('MemAvailable');
  const total = kb('MemTotal');
  return avail !== undefined && total !== undefined ? { memAvailable: avail, memTotal: total } : { memAvailable: freemem(), memTotal: totalmem() };
}

/** "some avg10" from one /proc/pressure/cpu text, else undefined. */
export function cpuPressure(text: string | undefined): number | undefined {
  const m = text ? /^some avg10=(\d+(?:\.\d+)?)/m.exec(text) : null;
  return m ? Number(m[1]) : undefined;
}

function readProc(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined; // not Linux, or no PSI (old kernel, psi=0)
  }
}

/** read: tests pass fake /proc contents. */
export function sampleHost(read: (path: string) => string | undefined = readProc): HostSample {
  return { load1: loadavg()[0] ?? 0, cores: Math.max(1, availableParallelism()), cpuSome: cpuPressure(read('/proc/pressure/cpu')), ...memory(read('/proc/meminfo')), rss: process.memoryUsage().rss, at: Date.now() };
}

/** Default local agent commands at once: cores x 2, at least 2. */
export function agentCommandsDefault(cores = Math.max(1, availableParallelism())): number {
  return Math.max(2, cores * 2);
}

/** "cpu pressure 72 % (waits at 60 %), 0.9 GB free", or without PSI "load 4.6 / 2 cores, 0.9 GB free". */
export function loadWords(s: HostSample): string {
  const cpu = s.cpuSome !== undefined ? `cpu pressure ${Math.round(s.cpuSome)} % (waits at ${HOST_TUNING.cpuSomeBusy} %)` : `load ${s.load1.toFixed(1)} / ${s.cores} ${s.cores === 1 ? 'core' : 'cores'}`;
  return `${cpu}, ${(s.memAvailable / 1024 ** 3).toFixed(1)} GB free`;
}

interface AdmitWaiter {
  cls: RouteClass;
  seq: number;
  since: number;
  grant: () => void;
}

export class HostGuard {
  private sample: HostSample;
  private timer?: ReturnType<typeof setInterval>;
  private admitTimer?: ReturnType<typeof setTimeout>;
  private admitWaiters: AdmitWaiter[] = [];
  private seq = 0;
  private busyLogged = false;

  constructor(
    private readonly opts: {
      /** Sampler; tests set one. */
      sampler?: () => HostSample;
      /** server.agentCommands: undefined for the default, 0 off. */
      agentCommands?: () => number | null | undefined;
      onChange?: () => void;
      /** Off (tests): no interval, sample on demand. */
      timer?: boolean;
    } = {},
  ) {
    this.sample = this.read();
    if (opts.timer !== false) {
      this.timer = setInterval(() => {
        this.sample = this.read();
        this.drainAdmit();
      }, HOST_TUNING.sampleMs);
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  /** Tests replace it to fake load and memory. */
  setSampler(fn: () => HostSample): void {
    this.opts.sampler = fn;
    this.sample = this.read();
  }

  private read(): HostSample {
    try {
      return (this.opts.sampler ?? sampleHost)();
    } catch (err) {
      log.warn('host sample failed', err);
      return this.sample ?? { load1: 0, cores: 1, memAvailable: 1, memTotal: 1, rss: 0, at: Date.now() };
    }
  }

  /** The cached sample (read again on each call when there is no timer). */
  current(): HostSample {
    if (this.opts.timer === false) this.sample = this.read();
    return this.sample;
  }

  /** True when new agents should wait. */
  busy(s = this.current()): boolean {
    const cpu = s.cpuSome !== undefined ? s.cpuSome >= HOST_TUNING.cpuSomeBusy : s.load1 >= s.cores * HOST_TUNING.loadPerCore;
    return cpu || s.memAvailable < s.memTotal * HOST_TUNING.minFreeShare;
  }

  /** Wait until the hub has room for a new agent. Class 0 never waits. Abort leaves the queue. */
  admit(cls: RouteClass, signal?: AbortSignal, onWait?: (words: string) => void): Promise<void> {
    if (signal?.aborted) return Promise.reject(new Error('aborted'));
    if (cls === 0 || (!this.admitWaiters.length && !this.busy())) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const w: AdmitWaiter = { cls, seq: this.seq++, since: Date.now(), grant: () => undefined };
      const onAbort = () => {
        const i = this.admitWaiters.indexOf(w);
        if (i === -1) return;
        this.admitWaiters.splice(i, 1);
        reject(new Error('aborted'));
      };
      w.grant = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      this.admitWaiters.push(w);
      signal?.addEventListener('abort', onAbort, { once: true });
      const words = `hub busy: ${loadWords(this.current())}; new agents wait`;
      if (!this.busyLogged) {
        this.busyLogged = true;
        log.info(words);
      }
      try {
        onWait?.(words);
      } catch {
        /* a listener's error is not the agent's */
      }
      this.opts.onChange?.();
      this.scheduleAdmit();
    });
  }

  private scheduleAdmit(): void {
    if (this.admitTimer || !this.admitWaiters.length) return;
    this.admitTimer = setTimeout(() => {
      this.admitTimer = undefined;
      this.drainAdmit();
    }, HOST_TUNING.recheckMs);
    (this.admitTimer as { unref?: () => void }).unref?.();
  }

  /** Let waiters in, lowest class first, while the hub has room. Tests call it after changing the sampler. */
  drainAdmit(): void {
    if (!this.admitWaiters.length) return;
    const overdue = this.admitWaiters.find((w) => Date.now() - w.since >= HOST_TUNING.maxWaitMs);
    if (this.busy(this.current()) && !overdue) {
      this.scheduleAdmit();
      return;
    }
    // one per check: the next sample sees what this agent added
    this.admitWaiters.sort((a, b) => a.cls - b.cls || a.seq - b.seq);
    if (overdue && this.busy()) {
      log.info(`a new agent waited ${Math.round(HOST_TUNING.maxWaitMs / 1000)} s for the hub (${loadWords(this.current())}); it starts anyway`);
      this.admitWaiters.splice(this.admitWaiters.indexOf(overdue), 1);
      overdue.grant();
    } else this.admitWaiters.shift()!.grant();
    if (!this.admitWaiters.length) this.busyLogged = false;
    else this.scheduleAdmit();
    this.opts.onChange?.();
  }

  snapshot(): HostSnapshot {
    const s = this.current();
    const v = this.opts.agentCommands?.();
    const cap = v === undefined || v === null ? agentCommandsDefault(s.cores) : Math.max(0, v);
    return { ...s, commands: { running: agentCommandGate.active, waiting: agentCommandGate.waiting, cap }, background: shellRegistry.running().map(({ id, sessionId, command, startedAt }) => ({ id, sessionId, command: command.slice(0, 200), startedAt })), admission: { waiting: this.admitWaiters.length, busy: this.busy(s) } };
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.admitTimer) clearTimeout(this.admitTimer);
    this.timer = undefined;
    this.admitTimer = undefined;
    // nobody is left to let them in: an agent waiting at a stop starts and ends with the hub
    for (const w of this.admitWaiters.splice(0)) w.grant();
  }
}
