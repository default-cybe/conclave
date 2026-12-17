/**
 * Theme pack zips (r8 DESIGN.md 4.4) on the hub's hardened zip reader
 * (attachments/zip.ts: names, links, zip64, sizes checked on inflate) and the
 * logs export writer, with the pack caps on top: 200 files, 4 MB a file,
 * 10 MB in all, at most 100:1 compression, safe pack paths only. theme.json
 * may sit at the root or in one top folder.
 */
import { ZipRefused, openZip, readEntry } from '../attachments/zip';
import { zipStream, type ZipEntry } from '../logs/zip';
import { CAPS, safePath } from './content';

export class ZipError extends Error {
  constructor(
    message: string,
    public status: 400 | 413 = 400,
  ) {
    super(message);
  }
}

/** A pack's files from a zip, by path inside the pack. Dotfiles and __MACOSX/ are skipped. */
export function readPackZip(buf: Uint8Array): Map<string, Uint8Array> {
  let zip;
  try {
    zip = openZip(buf, 'The zip');
  } catch (e) {
    throw new ZipError(e instanceof ZipRefused ? e.message : 'not a zip file');
  }
  const files = zip.files.filter((e) => !e.name.split('/').some((s) => s.startsWith('.')));
  if (files.length > CAPS.files) throw new ZipError(`The zip holds more than ${CAPS.files} files.`, 413);
  const top = files.some((e) => e.name === 'theme.json') ? '' : (files.find((e) => /^[^/]+\/theme\.json$/.test(e.name))?.name.replace('theme.json', '') ?? '');
  let total = 0;
  const out = new Map<string, Uint8Array>();
  for (const e of files) {
    if (top && !e.name.startsWith(top)) continue;
    const path = e.name.slice(top.length);
    if (!safePath(path)) throw new ZipError(`unsafe file name ${JSON.stringify(path.slice(0, 80))}`);
    if (e.size > CAPS.file) throw new ZipError(`${path} is over ${CAPS.file >> 20} MB`, 413);
    if (e.packed > 0 && e.size / e.packed > CAPS.ratio) throw new ZipError(`${path} is compressed more than ${CAPS.ratio}:1`, 413);
    total += e.size;
    if (total > CAPS.pack) throw new ZipError(`The pack is over ${CAPS.pack >> 20} MB.`, 413);
    let bytes: Uint8Array | undefined;
    try {
      bytes = readEntry(zip, e);
    } catch (err) {
      throw new ZipError(err instanceof Error ? err.message : 'damaged zip');
    }
    if (!bytes) throw new ZipError(`${path} is encrypted or uses a compression the hub cannot read`);
    out.set(path, bytes);
  }
  if (!out.has('theme.json')) throw new ZipError('The zip has no theme.json at its root or in one top folder.');
  return out;
}

/** A pack folder as a zip stream (files under "<id>/"). */
export function packZip(id: string, files: ReadonlyMap<string, Uint8Array>): ReadableStream<Uint8Array> {
  const entries: ZipEntry[] = [...files].map(([path, data]) => ({ name: `${id}/${path}`, data }));
  return zipStream(entries);
}
