/**
 * Mock route for the Bug dashboard (core/src/client/bugs.ts): invented bugs in
 * invented products, covering every status and severity. A first-run hub has none.
 */
import type { Bug } from '@conclave/core/client';
import type { MockCtx } from './index';

const DAY = 24 * 60 * 60_000;

type Seed = Pick<Bug, 'title' | 'target' | 'status' | 'severity'> & Partial<Bug>;

const SEEDS: Seed[] = [
  { title: 'Any viewer reads another tenant invoice', target: 'Acme Invoices', vendor: 'Acme', status: 'to-report', severity: 'high', cvss: 7.7, cwe: 'CWE-639', foundAt: '2026-12-20', note: 'Two tenants, one viewer role in each. The invoice id comes from the search suggestions.\nWrite the report with the two-tenant steps first.' },
  { title: 'Webhook test follows a redirect to internal addresses', target: 'Acme Invoices', vendor: 'Acme', status: 'to-report', severity: 'medium', cwe: 'CWE-918', foundAt: '2026-12-18' },
  { title: 'Template preview runs code from a shared workspace before the person opening it has agreed to trust that workspace', target: 'Globex Studio', vendor: 'Globex bug bounty', status: 'reported', severity: 'critical', cvss: 9.6, cwe: 'CWE-94', ref: 'GLX-20417', url: 'https://bugs.globex.example/GLX-20417', reportedAt: '2026-12-15', note: 'Triage asked for a second machine. Sent a video on 17 December.' },
  { title: 'Password reset link stays valid after use', target: 'Initech Portal', vendor: 'Initech', status: 'reported', severity: 'high', cvss: 8.1, cwe: 'CWE-640', ref: 'INI-882', reportedAt: '2026-12-09' },
  { title: 'Export job name is written to the log unescaped', target: 'Hooli Sync', vendor: 'Hooli', status: 'reported', severity: 'low', cvss: 3.1, cwe: 'CWE-117', reportedAt: '2026-11-30' },
  { title: 'Archive import writes outside the project folder', target: 'Umbrella Notes', vendor: 'Umbrella', status: 'accepted', severity: 'high', cvss: 8.8, cwe: 'CWE-22', ref: 'GHSA-xxxx-acme-0001', url: 'https://advisories.example/GHSA-xxxx-acme-0001', reportedAt: '2026-11-21', reward: '$1,500', note: 'Fix is planned for the January release.' },
  { title: 'Session cookie is sent over plain HTTP on the status page', target: 'Initech Portal', vendor: 'Initech', status: 'accepted', severity: 'medium', cvss: 5.3, cwe: 'CWE-614', ref: 'INI-871', reportedAt: '2026-11-12' },
  { title: 'Length field in the thumbnail parser overflows a heap buffer', target: 'Acme Viewer', vendor: 'Acme', status: 'fixed', severity: 'critical', cvss: 9.8, cwe: 'CWE-787', ref: 'CVE-2099-10001', url: 'https://advisories.example/CVE-2099-10001', reportedAt: '2026-09-02', reward: '$5,000' },
  { title: 'Invite endpoint accepts a role above the sender', target: 'Hooli Teams', vendor: 'Hooli', status: 'fixed', severity: 'high', cvss: 8.1, cwe: 'CWE-269', ref: 'CVE-2099-10002', url: 'https://advisories.example/CVE-2099-10002', reportedAt: '2026-08-14' },
  { title: 'Stored script in the display name of a deleted member', target: 'Globex Chat', vendor: 'Globex bug bounty', status: 'duplicate', severity: 'medium', cvss: 5.4, cwe: 'CWE-79', ref: 'GLX-19880', url: 'https://bugs.globex.example/GLX-19880', reportedAt: '2026-10-28', note: 'Same root cause as an earlier report by someone else.' },
  { title: 'Search filter is built into the query as text', target: 'Umbrella CRM', vendor: 'Umbrella', status: 'duplicate', severity: 'high', cwe: 'CWE-89', ref: 'UMB-3310', reportedAt: '2026-10-03' },
  { title: 'Version banner on the login page', target: 'Initech Portal', vendor: 'Initech', status: 'closed', severity: 'low', cwe: 'CWE-200', ref: 'INI-840', reportedAt: '2026-09-19', note: 'Closed as informative.' },
  { title: 'Local helper trusts any process of the same user', target: 'Hooli Sync', vendor: 'Hooli', status: 'closed', severity: 'unknown', reportedAt: '2026-07-22' },
  { title: 'Crash when two clients rename the same folder', target: 'Acme Drive', status: 'parked', severity: 'unknown', foundAt: '2026-06-11', note: 'Not reproducible on the current build. Try again after the next release.' },
];

export function registerBugs({ on, FRESH }: MockCtx) {
  const now = Date.now();
  const items: Bug[] = SEEDS.map((s, i) => ({ id: `bug_${i + 1}`, vendor: '', cvss: null, cwe: '', ref: '', url: '', foundAt: '', reportedAt: '', reward: '', note: '', createdAt: now - (i + 1) * DAY, updatedAt: now - (i + 1) * DAY, ...s }));
  on('GET', '/api/bugs', () => ({ items: FRESH ? [] : items }));
}
