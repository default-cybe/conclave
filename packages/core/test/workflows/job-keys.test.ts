/**
 * Job keys (SPEC §4, gateway/jobKeys.ts): a workflow's lib.exec script on the
 * hub gets a cgw_ key for the run's model, and the key is revoked when the run ends.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { startTestEngine, type TestEngine } from '../engine/harness';
import { runScript, noHarnesses } from './helpers';
import { JOB_KEY_MAX_MS, mintJobKey, revokeJobKeys } from '../../src/gateway/jobKeys';

let t: TestEngine;
beforeAll(async () => {
  t = await startTestEngine({ script: [[{ text: 'fallback' }]] });
  noHarnesses(t.engine);
});
afterAll(async () => t?.close());

const hash = (k: string) => createHash('sha256').update(k).digest('hex');

test('lib.exec gets a job key for the run model; the key is revoked when the run ends', async () => {
  const run = await runScript(
    t,
    `export const meta = { name: 'jk', description: 'job key' }
const r = await lib.exec('printf "%s|%s|%s" "$OPENAI_API_KEY" "$OPENAI_BASE_URL" "$CONCLAVE_MODEL"')
const again = await lib.exec('printf "%s" "$OPENAI_API_KEY"')
return { out: r.stdout, again: again.stdout }`,
    { session: { permissionMode: 'bypass' } },
  );
  expect(run.status).toBe('done');
  const { out, again } = run.result as { out: string; again: string };
  const [key, base, model] = out.split('|');
  expect(key).toMatch(/^cgw_/);
  // one key per run, not per call
  expect(again).toBe(key);
  const ref = t.engine.config.get().defaultModel;
  expect(base).toBe(`http://127.0.0.1:${t.engine.config.get().server.port}/gw/p/${ref.split('/')[0]}/v1`);
  expect(model).toBe(ref.slice(ref.indexOf('/') + 1));
  const rows = t.engine.repos.gatewayKeys.list().filter((k) => k.jobId === run.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: 'job', models: [ref], network: ['loopback'], revoked: true });
  expect(rows[0].expiresAt! - rows[0].createdAt).toBeLessThanOrEqual(JOB_KEY_MAX_MS);
  expect(t.engine.repos.gatewayKeys.findByHash(hash(key))).toBeUndefined();
  // the job's audit lines name the key; nothing else shows it
  const audit = t.engine.repos.audit.list({ limit: 50 }).map((a) => `${a.action} ${a.detail}`);
  expect(audit.some((l) => l.startsWith('gateway.jobkey.mint') && l.includes(run.id))).toBe(true);
  expect(audit.some((l) => l.startsWith('gateway.jobkey.revoke') && l.includes(run.id))).toBe(true);
});

test('mintJobKey caps the life at 24 h; revokeJobKeys touches only that job', () => {
  const now = Date.now();
  const a = mintJobKey(t.engine.repos, { jobId: 'job_a', name: 'a', models: ['cliproxy/x'], ttlMs: 7 * 86_400_000, now });
  const b = mintJobKey(t.engine.repos, { jobId: 'job_b', name: 'b', models: ['cliproxy/x'] });
  expect(t.engine.repos.gatewayKeys.get(a.id)!.expiresAt).toBe(now + JOB_KEY_MAX_MS);
  expect(revokeJobKeys(t.engine.repos, 'job_a')).toBe(1);
  expect(t.engine.repos.gatewayKeys.findByHash(hash(a.key))).toBeUndefined();
  expect(t.engine.repos.gatewayKeys.findByHash(hash(b.key))?.id).toBe(b.id);
});
