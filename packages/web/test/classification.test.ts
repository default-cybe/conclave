import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { indexCatalog, readCatalog, readNvd } from '../src/features/review/classification';

const feed = (...vulnerabilities: unknown[]) => new Blob([JSON.stringify({ format: 'NVD_CVE', version: '2.0', vulnerabilities })]);
const item = (id: string, ...labels: string[]) => ({ cve: { id, weaknesses: labels.map((value) => ({ description: [{ value }] })) } });

test('indexes direct edges by view, not peers, examples or categories', () => {
  const { window } = new JSDOM(`<Weakness_Catalog xmlns="urn:test"><Weaknesses>
    <Weakness ID="1" Name="First" Status="Deprecated"/>
    <Weakness ID="2" Name="Second" Status="Draft">
      <Mapping_Notes><Usage>Discouraged</Usage></Mapping_Notes>
      <Related_Weaknesses>
        <Related_Weakness Nature="ChildOf" View_ID="10" CWE_ID="1"/>
        <Related_Weakness Nature="ChildOf" View_ID="20" CWE_ID="1"/>
        <Related_Weakness Nature="PeerOf" View_ID="10" CWE_ID="3"/>
      </Related_Weaknesses>
      <Observed_Examples><Observed_Example><Reference>CVE-2025-1000</Reference></Observed_Example></Observed_Examples>
    </Weakness></Weaknesses><Categories><Category ID="3"/></Categories></Weakness_Catalog>`, { contentType: 'application/xml' });
  const { rows, deprecated, examples } = indexCatalog(window.document);
  expect(rows.size).toBe(2);
  expect(deprecated).toBe(1);
  expect(rows.get('CWE-2')?.usage).toBe('Discouraged');
  expect(rows.get('CWE-2')?.parents.get('10')).toEqual(new Set(['CWE-1']));
  expect(rows.get('CWE-1')?.children.get('20')).toEqual(new Set(['CWE-2']));
  expect(examples.get('CVE-2025-1000')).toEqual(new Set(['CWE-2']));
  window.close();
});

test('browses all names alphabetically and filters by name or ID', () => {
  const { window } = new JSDOM(`<Weakness_Catalog><Weaknesses>
    <Weakness ID="12" Name="Beta" Status="Deprecated"/>
    <Weakness ID="2" Name="Alpine" Status="Draft"/>
    <Weakness ID="1" Name="Alpha" Status="Draft"/>
  </Weaknesses></Weakness_Catalog>`, { contentType: 'application/xml' });
  const { groups } = indexCatalog(window.document);
  expect([...groups('')]).toEqual([['A', ['CWE-1', 'CWE-2']], ['B', ['CWE-12']]]);
  expect([...groups(' pIN ')]).toEqual([['A', ['CWE-2']]]);
  expect([...groups('cwe-12')]).toEqual([['B', ['CWE-12']]]);
  expect(groups('unknown').size).toBe(0);
  window.close();
});

test('keeps co-labels on their record and distinguishes placeholders and rejected records', async () => {
  const { records, assignments } = await readNvd(feed(
    item('CVE-2025-1000', 'CWE-1', 'CWE-2', 'CWE-1'), item('CVE-2025-1001', 'NVD-CWE-Other'),
    item('CVE-2025-1002', 'NVD-CWE-noinfo'), item('CVE-2025-1003'),
    { cve: { ...item('CVE-2025-1004', 'CWE-1').cve, vulnStatus: 'Rejected' } },
  ));
  expect(records.get('CVE-2025-1000')?.labels).toEqual(new Set(['CWE-1', 'CWE-2']));
  expect(assignments.get('CWE-1')).toEqual(new Set(['CVE-2025-1000']));
  expect(records.get('CVE-2025-1001')?.ambiguous).toBe(true);
  expect(records.get('CVE-2025-1002')?.missing).toBe(true);
  expect(records.get('CVE-2025-1003')?.missing).toBe(true);
});

test('counts flags once per record and excludes rejected rows from label totals', async () => {
  const { summary } = await readNvd(feed(
    item('CVE-2025-1000', 'CWE-1', 'CWE-1'), item('CVE-2025-1001', 'CWE-1', 'CWE-2', 'NVD-CWE-Other'),
    item('CVE-2025-1002'), { cve: { id: 'CVE-2025-1003', vulnStatus: 'Rejected' } },
  ));
  expect(summary).toEqual({ multi: 1, missing: 1, uncertain: 1, rejected: 1 });
});

test('rejects wrong bytes, duplicate IDs, malformed and oversized inputs', async () => {
  await expect(readCatalog(new Blob(['<!DOCTYPE x>']))).rejects.toThrow();
  await expect(readCatalog(new Blob([new Uint8Array(19_201_307)]))).rejects.toThrow();
  const row = item('CVE-2025-1000');
  for (const blob of [feed(row, row), feed(item('not an id')), feed({}), feed(...Array(2001).fill(row)), new Blob(['{']), new Blob([new Uint8Array(8 * 1024 * 1024 + 1)])]) {
    await expect(readNvd(blob)).rejects.toThrow();
  }
});
