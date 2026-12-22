import { useRef, useState } from 'react';
import { Button, Help, Input } from '@/components/ui';
import { readCatalog, readNvd } from './classification';

export default function ClassificationReference() {
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof readCatalog>>>();
  const [nvd, setNvd] = useState<Awaited<ReturnType<typeof readNvd>>>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [initial, setInitial] = useState('');
  const input = useRef<HTMLInputElement>(null);
  function select(key: string) {
    setQuery(key);
    setInitial('');
    input.current?.focus();
    input.current?.select();
  }
  const id = query.trim().toUpperCase();
  const row = catalog?.rows.get(id);
  const record = nvd?.records.get(id);
  const examples = catalog?.examples.get(id);
  const assignments = nvd?.assignments.get(id);
  const groups = catalog?.groups(id);
  const active = initial || groups?.keys().next().value;
  const detail = row || assignments || /^CVE-\d{4}-\d{4,19}$/.test(id) || (!groups?.size && /^CWE-\d+$/.test(id));

  function picker(xml: boolean, label: string) {
    return (
      <label className="flex min-w-0 flex-col gap-1">
        {label}
        <input type="file" accept={xml ? '.xml' : '.json'} disabled={busy} className="w-full text-fg-3 file:mr-2 file:cursor-pointer file:rounded-[var(--r-1)] file:border file:border-rule file:px-2 file:py-1 file:text-fg"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setBusy(true);
            setError('');
            try {
              if (xml) setCatalog(await readCatalog(file));
              else setNvd(await readNvd(file));
            } catch {
              setError(xml ? 'Use the original, uncompressed CWE 5.1 XML over HTTPS or localhost.' : 'Expected NVD JSON 2.0 with unique CVE IDs within the limits. Previous data unchanged.');
            } finally {
              setBusy(false);
            }
          }} />
      </label>
    );
  }

  function links(title: string, ids?: Set<string>) {
    if (!ids?.size) return null;
    return (
      <section key={title}>
        <h4 className="mb-1 text-fg-3">{title} · {ids.size}</h4>
        <div className="flex max-h-40 flex-wrap gap-1 overflow-auto">
          {[...ids].map((key) => {
            const label = catalog?.rows.get(key);
            return (
              <Button key={key} size="sm" variant="quiet" title={label?.name} aria-label={label && `${key} · ${label.name}`} onClick={() => select(key)}>
                {key}{label?.status === 'Deprecated' ? ' · Obsolete' : catalog && key.startsWith('CWE-') && !label ? ' · Unknown' : ''}
              </Button>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-3 text-[13px] text-fg">
      <div className="grid gap-2 sm:grid-cols-2">
        {picker(true, 'MITRE CWE 5.1 · full XML · 16 Dec 2026')}
        {picker(false, 'Optional NVD JSON 2.0 · 8 MiB / 2,000 CVEs')}
      </div>
      <Help><span role="status">{busy ? 'Reading locally…' : [catalog && `${catalog.rows.size} weaknesses (${catalog.deprecated} deprecated)`, nvd && `${nvd.records.size} CVE records`].filter(Boolean).join(' · ') || 'Import a file to look up labels from an existing report.'}</span></Help>
      {error && <Help error><span role="alert">{error}</span></Help>}
      {nvd && <Help>Multi-label {nvd.summary.multi} · Missing {nvd.summary.missing} · Uncertain {nvd.summary.uncertain} · Rejected {nvd.summary.rejected}. Flags may overlap. Rejected records count separately.</Help>}
      {(catalog || nvd) && (
        <div className="flex items-center gap-2">
          <Input ref={input} className="min-w-0 flex-1" aria-label="Weakness name or reference ID" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder={catalog ? 'Weakness name, CWE ID or exact CVE ID' : 'CWE ID or exact CVE ID'} maxLength={256} value={query} onChange={(e) => { setQuery(e.target.value); setInitial(''); }} />
          {query && <Button size="sm" variant="quiet" onClick={() => select('')}>Clear</Button>}
        </div>
      )}
      {!detail && catalog && groups && active && (
        <section aria-label="Weakness index" className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1">
            {[...groups].map(([letter, ids]) => (
              <Button key={letter} size="sm" variant={letter === active ? 'primary' : 'quiet'} aria-pressed={letter === active} onClick={() => setInitial(letter)}>
                {letter} · {ids.length}
              </Button>
            ))}
          </div>
          <div key={active + id} className="max-h-52 overflow-auto" aria-label={`Names starting with ${active}`} role="region">
            {groups.get(active)?.map((key) => (
              <Button key={key} size="sm" variant="quiet" className="h-auto w-full justify-start whitespace-normal py-2 text-left" onClick={() => select(key)}>
                {key} · {catalog.rows.get(key)?.name}
              </Button>
            ))}
          </div>
        </section>
      )}
      {id && !detail && !groups?.size && <Help><span role="status">No match in loaded files.</span></Help>}
      {detail && (
        <div key={id} className="flex flex-col gap-2 rounded-[var(--r-1)] border border-rule p-3">
          {row ? (
            <>
              <h3 role="status" className="font-medium">{id} · {row.name}</h3>
              <Help>{row.status} · Mapping: {row.usage}</Help>
              {[...row.parents].map(([view, ids]) => links(`Parents · View ${view}`, ids))}
              {[...row.children].map(([view, ids]) => links(`Children · View ${view}`, ids))}
              {links('MITRE Observed Examples (not assignments)', row.examples)}
            </>
          ) : id.startsWith('CWE-') ? (
            <Help>{catalog ? 'Not a weakness in this catalog.' : 'Import CWE XML for names and status.'}</Help>
          ) : (
            <>
              {links('MITRE Observed Examples (not assignments)', examples)}
              {!record ? <Help>{nvd ? 'No matching CVE in this import.' : 'Import NVD JSON to check assignments.'}</Help> : record.rejected ? <Help>Rejected CVE record.</Help> : (
                <>
                  {links('CWE assignments in imported NVD record', record.labels)}
                  {record.missing && <Help>Missing CWE information.</Help>}
                  {record.ambiguous && <Help>Ambiguous or non-specific label.</Help>}
                </>
              )}
            </>
          )}
          {links('Imported NVD records with this label', assignments)}
        </div>
      )}
      <div className="border-t border-rule pt-2">
        <Help>NIST SP 800-231 · Bugs Framework (BF): document cause, operation and consequence separately. No official BF crosswalk included.</Help>
        <Help>CWE © The MITRE Corporation · NIST National Vulnerability Database. MITRE observed examples are not assignments. NVD coverage is limited to your import, which is not authenticated.</Help>
      </div>
    </div>
  );
}
