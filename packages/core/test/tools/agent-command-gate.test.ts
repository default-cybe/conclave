/**
 * Local agent commands at once on the hub (server.agentCommands, #419,
 * tools/bash.ts through agentCommandGate): a second command waits for the
 * first, paired devices are never held, and workflows.adaptive false (the
 * kill switch) skips the gate, as before 0.4.117.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import { BashTool } from '../../src/tools/bash';
import { agentCommandGate, heavyGate } from '../../src/tools/heavy-gate';
import { shellRegistry } from '../../src/tools/shells';
import { LocalMachine } from '../../src/machine/local';
import { DEFAULT_CONFIG } from '../../src/config/schema';
import { fakeHost, makeCtx, tempDir, text } from './helpers';

const { dir: rawDir, cleanup } = tempDir();
const dir = realpathSync(rawDir);
afterAll(async () => {
  await shellRegistry.disposeAll();
  cleanup();
});

const one = (workflows?: Record<string, unknown>) => fakeHost({ cfg: { server: { ...DEFAULT_CONFIG.server, agentCommands: 1 }, ...(workflows ? { workflows } : {}) } });

/** A subagent starts a 0.4 s command, then another (depth 0: the owner's chat) a quick one; how long the quick one took. */
async function second(host: ReturnType<typeof fakeHost>, machine?: LocalMachine, depthB = 1): Promise<{ ms: number; waited: number }> {
  const a = BashTool.run({ command: 'sleep 0.4; echo A' }, makeCtx({ cwd: dir, host, depth: 1, ...(machine ? { machine } : {}) }));
  await Bun.sleep(100);
  const waited = agentCommandGate.waiting;
  const t0 = performance.now();
  const b = BashTool.run({ command: 'echo B' }, makeCtx({ cwd: dir, host, depth: depthB, ...(machine ? { machine } : {}) }));
  await Bun.sleep(30);
  const waitedB = agentCommandGate.waiting;
  expect(text(await b)).toContain('B');
  const ms = performance.now() - t0;
  expect(text(await a)).toContain('A');
  return { ms, waited: Math.max(waited, waitedB) };
}

describe('agent command gate', () => {
  test('with agentCommands 1 a second command waits for the first and the slot comes back', async () => {
    const r = await second(one());
    expect(r.waited).toBe(1);
    expect(r.ms).toBeGreaterThan(200);
    expect(agentCommandGate.active).toBe(0);
    expect(agentCommandGate.waiting).toBe(0);
  });

  test('workflows.adaptive false skips the gate (kill switch)', async () => {
    const r = await second(one({ adaptive: false }));
    expect(r.waited).toBe(0);
    expect(r.ms).toBeLessThan(250);
    expect(agentCommandGate.active).toBe(0);
  });

  test('a paired device is never held', async () => {
    const r = await second(one(), new LocalMachine({ id: 'dev_pc' }));
    expect(r.waited).toBe(0);
    expect(r.ms).toBeLessThan(250);
  });

  test("the owner's own chat turn never waits behind agent commands", async () => {
    const r = await second(one(), undefined, 0);
    expect(r.waited).toBe(0);
    expect(r.ms).toBeLessThan(250);
    expect(agentCommandGate.active).toBe(0);
  });

  test('a waiting agent hears it is in line, and starts once the slot frees', async () => {
    const host = one();
    const a = BashTool.run({ command: 'sleep 0.3' }, makeCtx({ cwd: dir, host, depth: 1 }));
    await Bun.sleep(50);
    const ctx = makeCtx({ cwd: dir, host, depth: 1 });
    const out = await BashTool.run({ command: 'echo B' }, ctx);
    expect(text(out)).toContain('B');
    expect(ctx.progressLog.join('')).toContain('Waiting in line for a command slot');
    await a;
  });

  test('stopping an agent frees its slot and kills its command', async () => {
    const host = one();
    const ac = new AbortController();
    const a = BashTool.run({ command: 'sleep 30' }, makeCtx({ cwd: dir, host, depth: 1, signal: ac.signal }));
    await Bun.sleep(100);
    expect(agentCommandGate.active).toBe(1);
    ac.abort();
    expect(agentCommandGate.active).toBe(0); // at once, before the process is reaped
    const t0 = performance.now();
    expect(text(await a)).toContain('interrupted');
    expect(performance.now() - t0).toBeLessThan(5_000);
  });

  test('a suite waiting for the heavy gate holds no agent slot, so a quick command runs', async () => {
    const host = fakeHost({ cfg: { server: { ...DEFAULT_CONFIG.server, agentCommands: 2, heavyCommands: 1 } } });
    const suite = (label: string, secs: number) => `bun() { sleep ${secs}; echo ${label}; }; bun test`;
    const a = BashTool.run({ command: suite('A', 0.6) }, makeCtx({ cwd: dir, host, depth: 1 }));
    await Bun.sleep(100);
    const b = BashTool.run({ command: suite('B', 0) }, makeCtx({ cwd: dir, host, depth: 1 }));
    await Bun.sleep(50);
    expect(agentCommandGate.active).toBe(1);
    const t0 = performance.now();
    expect(text(await BashTool.run({ command: 'echo C' }, makeCtx({ cwd: dir, host, depth: 1 })))).toContain('C');
    expect(performance.now() - t0).toBeLessThan(300);
    expect(text(await a)).toContain('A');
    expect(text(await b)).toContain('B');
    expect(agentCommandGate.active).toBe(0);
  });

  test("an agent's suite waiting for an agent slot holds no heavy slot, so the owner's build runs", async () => {
    const host = fakeHost({ cfg: { server: { ...DEFAULT_CONFIG.server, agentCommands: 1, heavyCommands: 1 } } });
    const suite = (label: string) => `bun() { echo ${label}; }; bun test`;
    // a background shell fills the one agent slot
    const shell = agentCommandGate.hold();
    try {
      const a = BashTool.run({ command: suite('A') }, makeCtx({ cwd: dir, host, depth: 1 }));
      await Bun.sleep(50);
      expect(heavyGate.active).toBe(0);
      const t0 = performance.now();
      expect(text(await BashTool.run({ command: suite('O') }, makeCtx({ cwd: dir, host, depth: 0 })))).toContain('O');
      expect(performance.now() - t0).toBeLessThan(300);
      shell();
      expect(text(await a)).toContain('A');
    } finally {
      shell();
    }
    expect(agentCommandGate.active).toBe(0);
    expect(heavyGate.active).toBe(0);
  });

  test("stopping an agent's suite while it waits for both slots leaves no slot held", async () => {
    const host = fakeHost({ cfg: { server: { ...DEFAULT_CONFIG.server, agentCommands: 1, heavyCommands: 1 } } });
    const shell = agentCommandGate.hold();
    const ac = new AbortController();
    try {
      const a = BashTool.run({ command: 'bun() { echo A; }; bun test' }, makeCtx({ cwd: dir, host, depth: 1, signal: ac.signal }));
      await Bun.sleep(50);
      ac.abort();
      expect(text(await a)).toContain('never ran');
      expect(agentCommandGate.waiting).toBe(0);
      expect(heavyGate.waiting).toBe(0);
      expect(heavyGate.active).toBe(0);
    } finally {
      shell();
    }
    expect(agentCommandGate.active).toBe(0);
  });

  test('agentCommands 0 turns the gate off', async () => {
    const off = fakeHost({ cfg: { server: { ...DEFAULT_CONFIG.server, agentCommands: 0 } } });
    const r = await second(off);
    expect(r.waited).toBe(0);
  });
});
