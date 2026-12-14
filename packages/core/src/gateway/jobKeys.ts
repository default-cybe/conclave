/**
 * Job keys (SPEC §4): short-lived cgw_ gateway keys Conclave mints for its own
 * jobs when they need model access outside the hub's loop (a workflow's
 * lib.exec script, a coding harness). Scoped to the job's models and the
 * loopback network, live for the job's life with a hard max of 24 h, revoked
 * when the job ends. Never made through the HTTP API, never listed in the UI;
 * the job's audit lines name them.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Repos } from '../storage/repos';
import { newId } from '../util/ids';
import { OWNER_ID } from '../people/context';

/** The gateway key prefix (server/src/auth.ts GATEWAY_KEY_PREFIX). */
export const JOB_KEY_PREFIX = 'cgw_';
export const JOB_KEY_MAX_MS = 24 * 60 * 60_000;

export interface JobKey {
  id: string;
  key: string;
}

/** Mint a job key. ttlMs is capped at 24 h; models is the job's allowlist. */
export function mintJobKey(repos: Repos, opts: { jobId: string; name: string; models: string[]; ttlMs?: number; device?: string; now?: number }): JobKey {
  const now = opts.now ?? Date.now();
  const key = JOB_KEY_PREFIX + randomBytes(30).toString('base64url');
  const id = newId('gwk');
  repos.gatewayKeys.insert({
    id,
    name: opts.name.slice(0, 120),
    prefix: key.slice(0, JOB_KEY_PREFIX.length + 6),
    keyHash: createHash('sha256').update(key).digest('hex'),
    createdAt: now,
    revoked: false,
    kind: 'job',
    jobId: opts.jobId,
    expiresAt: now + Math.min(Math.max(1, opts.ttlMs ?? JOB_KEY_MAX_MS), JOB_KEY_MAX_MS),
    models: opts.models,
    network: ['loopback'],
    ...(opts.device ? { device: opts.device } : {}),
  });
  repos.audit.add({ actor: 'conclave', action: 'gateway.jobkey.mint', detail: `${id} for job ${opts.jobId}: ${opts.models.join(', ') || 'no models'}`, accountId: OWNER_ID });
  return { id, key };
}

/** Hub start: revoke every live job key whose job is not running. */
export function sweepJobKeys(repos: Repos, live: Set<string>): number {
  const jobs = repos.gatewayKeys.sweepJobs(live);
  if (jobs.length) repos.audit.add({ actor: 'conclave', action: 'gateway.jobkey.revoke', detail: `${jobs.length} key(s) left by stopped jobs: ${[...new Set(jobs)].join(', ')}`, accountId: OWNER_ID });
  return jobs.length;
}

/** Revoke every key of a job. Safe to call when it has none. */
export function revokeJobKeys(repos: Repos, jobId: string): number {
  const n = repos.gatewayKeys.revokeJob(jobId);
  if (n) repos.audit.add({ actor: 'conclave', action: 'gateway.jobkey.revoke', detail: `${n} key(s) of job ${jobId}`, accountId: OWNER_ID });
  return n;
}
