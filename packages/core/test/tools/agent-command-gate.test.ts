/**
 * Local agent commands at once on the hub (server.agentCommands, #419,
 * tools/bash.ts through agentCommandGate): a second command waits for the
 * first, paired devices are never held, and workflows.adaptive false (the
 * kill switch) skips the gate, as before 0.4.117.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import { BashTool } from '../../src/tools/bash';
import { agentCommandGate } from '../../src/tools/heavy-gate';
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

/** Start a 0.4 s command, then a quick one; how long the quick one took. */
async function second(host: ReturnType<typeof fakeHost>, machine?: LocalMachine): Promise<{ ms: number; waited: number }> {
  const a = BashTool.run({ command: 'sleep 0.4; echo A' }, makeCtx({ cwd: dir, host, ...(machine ? { machine } : {}) }));
  await Bun.sleep(100);
  const waited = agentCommandGate.waiting;
  const t0 = performance.now();
  const b = BashTool.run({ command: 'echo B' }, makeCtx({ cwd: dir, host, ...(machine ? { machine } : {}) }));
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

  test('agentCommands 0 turns the gate off', async () => {
    const off = fakeHost({ cfg: { server: { ...DEFAULT_CONFIG.server, agentCommands: 0 } } });
    const r = await second(off);
    expect(r.waited).toBe(0);
  });
});
