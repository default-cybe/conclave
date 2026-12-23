/**
 * The hunt folder a Security mode session starts in (docs/design/SECURITY-MODE.md
 * 1.1): scope.yaml, targets/ and playbook/, made on the session's device when
 * missing. Nothing that exists is overwritten. The scope.yaml it writes lists
 * no hosts, so the scope guard asks before every network call until the
 * owner fills it in (session/scope-guard.ts).
 */
import { join } from 'node:path';
import type { Machine } from '../machine/types';
import { parseScope } from './scope';

export const SECURITY_AGENT = 'security';

/** Hosts the owner typed for a new project, already checked (security/project-desk.ts). */
export interface ScopeHosts {
  inScope?: string[];
  outOfScope?: string[];
}

/** The scope.yaml a new hunt folder gets: valid, and empty of hosts unless the owner gave some. JSON lists are YAML, so every host stays quoted. */
export function scopeTemplate(program: string, hosts: ScopeHosts = {}): string {
  return [
    '# What this hunt may touch. The scope guard reads it before every network call;',
    '# a host not listed here is asked about, out_of_scope is refused.',
    `program: ${JSON.stringify(program || 'hunt')}`,
    '# Hosts or globs, never IP ranges: app.example.com, *.api.example.com',
    `in_scope: ${JSON.stringify(hosts.inScope ?? [])}`,
    `out_of_scope: ${JSON.stringify(hosts.outOfScope ?? [])}`,
    '# Docker networks of the lab (sec-lab-<target>), never IPs',
    'lab: []',
    'rate_limit_rps: 1',
    '# Optional. Take the first # off a line to use it:',
    '# accounts: ["tenant-a", "tenant-b"]        # labels of the role logins on the Setup tab',
    '# testing_hours: ["Mon-Fri 09:00-18:00"]    # live hosts are refused outside them',
    '# timezone: Europe/Berlin                   # for testing_hours, else UTC',
    '# headers: {"X-Bug-Bounty": "your-handle"}  # on every live request; never a password',
    '# callback: ["oast.example.com"]            # your own Interactsh server, for DNS callbacks',
    '# expires: 2027-01-31                       # last day of the scope',
    '',
  ].join('\n');
}

/** Make what is missing; returns the names made, in order. */
export async function ensureHuntFolder(m: Machine, cwd: string, hosts?: ScopeHosts): Promise<string[]> {
  const made: string[] = [];
  if (!(await m.stat(cwd))) await m.mkdir(cwd);
  const scope = join(cwd, 'scope.yaml');
  if (!(await m.stat(scope))) {
    const text = scopeTemplate(cwd.split(/[\\/]/).filter(Boolean).pop() ?? 'hunt', hosts);
    // the template must stay a file the guard accepts
    parseScope(text);
    await m.writeFile(scope, text);
    made.push('scope.yaml');
  }
  for (const dir of ['targets', 'playbook']) {
    if (await m.stat(join(cwd, dir))) continue;
    await m.mkdir(join(cwd, dir));
    made.push(`${dir}/`);
  }
  return made;
}
