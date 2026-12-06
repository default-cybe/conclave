/**
 * A text file in the media viewer (ImageViewer.tsx), drawn for its type as an
 * editor would: Markdown rendered, with Source; JSON pretty-printed; CSV and
 * TSV as a table; code and other text highlighted by extension with line
 * numbers, Wrap and Copy (components/ui/Code.tsx). Download is in the
 * viewer's bar. `viewerFor` is pure, so the tests read it.
 */
import { useMemo, useState } from 'react';
import { langFromPath } from '@/lib/highlight';
import { Markdown } from '@/features/chat/Markdown';
import { CodeBlock } from './Code';
import { Segmented } from './Field';

export type Viewer = 'image' | 'video' | 'audio' | 'pdf' | 'markdown' | 'json' | 'csv' | 'code' | 'other';

const ext = (name: string) => (/\.([^./\\]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/** How the viewer shows a file, from its type and then its name. */
export function viewerFor(mediaType: string, name = ''): Viewer {
  const e = ext(name);
  if (mediaType.startsWith('image/')) return 'image';
  if (mediaType.startsWith('video/')) return 'video';
  if (mediaType.startsWith('audio/')) return 'audio';
  if (mediaType === 'application/pdf' || e === 'pdf') return 'pdf';
  if (mediaType === 'text/markdown' || mediaType === 'text/x-markdown' || e === 'md' || e === 'markdown' || e === 'mdx') return 'markdown';
  if (/^application\/([\w.-]+\+)?json$/.test(mediaType) || e === 'json') return 'json';
  if (mediaType === 'text/csv' || mediaType === 'text/tab-separated-values' || e === 'csv' || e === 'tsv') return 'csv';
  if (mediaType.startsWith('text/') || /^application\/([\w.-]+\+)?(xml|javascript|x-javascript|typescript|yaml|x-yaml|toml|x-sh|sql)$/.test(mediaType) || langFromPath(name)) return 'code';
  return 'other';
}

/** JSON indented two spaces; as it came when it does not parse. */
export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Rows of a CSV (or TSV with `sep` a tab): quoted fields, doubled quotes and line breaks inside quotes. */
export function parseCsv(text: string, sep = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) rows.push([...row, cell]);
  return rows;
}

/** Most rows a CSV table draws; the rest is a Download away. */
const CSV_ROWS = 2000;

const PANEL = 'min-h-full rounded-[var(--r-2)] border border-rule bg-raise text-fg';

function CsvTable({ text, tab }: { text: string; tab: boolean }) {
  const rows = useMemo(() => parseCsv(text, tab ? '\t' : ','), [text, tab]);
  const [head, ...body] = rows;
  if (!head) return <p className="p-4 text-[13px] text-fg-3">Empty file.</p>;
  return (
    <div className={PANEL}>
      <div className="overflow-auto">
        <table className="w-full border-collapse text-[13px]" data-csv-table="">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} className="sticky top-0 border-b border-rule bg-raise px-3 py-2 text-left font-medium whitespace-nowrap text-fg-2">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.slice(0, CSV_ROWS).map((r, i) => (
              <tr key={i} className="border-b border-rule last:border-0">
                {head.map((_, j) => (
                  <td key={j} className="num px-3 py-1.5 align-top whitespace-nowrap">
                    {r[j] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {body.length > CSV_ROWS && <p className="px-3 py-2 text-[12.5px] text-fg-3">Showing the first {CSV_ROWS} of {body.length} rows. Download it for the rest.</p>}
    </div>
  );
}

function MarkdownFile({ text, name }: { text: string; name: string }) {
  const [mode, setMode] = useState<'rendered' | 'source'>('rendered');
  return (
    <div className="flex min-h-full flex-col gap-2">
      <Segmented
        label="Show markdown as"
        size="sm"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'rendered', label: 'Rendered' },
          { value: 'source', label: 'Source' },
        ]}
        className="self-start"
      />
      {mode === 'rendered' ? (
        <div className={`${PANEL} px-8 py-6 phone:px-4 phone:py-4`} data-markdown-view="">
          <Markdown text={text} />
        </div>
      ) : (
        <CodeBlock code={text} lang="markdown" title={name} lineNumbers className="flex-1" />
      )}
    </div>
  );
}

/** A text file drawn for its type. `highlight`: false past the size where highlighting would freeze the page. */
export function FileView({ text, name, mediaType, highlight = true }: { text: string; name: string; mediaType: string; highlight?: boolean }) {
  const v = viewerFor(mediaType, name);
  if (v === 'markdown') return <MarkdownFile text={text} name={name} />;
  if (v === 'csv') return <CsvTable text={text} tab={mediaType === 'text/tab-separated-values' || ext(name) === 'tsv'} />;
  if (v === 'json') return <CodeBlock code={prettyJson(text)} lang={highlight ? 'json' : undefined} title={name} lineNumbers className="min-h-full" />;
  const lang = highlight ? langFromPath(name) : undefined;
  return <CodeBlock code={text} lang={lang} title={name} lineNumbers className="min-h-full" />;
}
