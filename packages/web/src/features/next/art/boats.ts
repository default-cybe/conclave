/**
 * Home's device boats (r7 DESIGN §1.4, R56 §6): the r6 boatSvg, unbranded.
 * Sail colours are fixtures per kind of device, not platform logos.
 */
export type SailKind = 'cream' | 'peach' | 'blue' | 'web';
const SAIL: Record<SailKind, string> = { cream: '#fff6ee', peach: '#ffc9a8', blue: '#bfe0f5', web: '#ffffff' };
const INK = '#17303a';

/** The sail a device gets from its platform (MachineInfo.platform): computers cream, Apple tablets and phones blue, Android peach, anything else web. */
export function sailFor(platform: string | undefined): SailKind {
  const o = (platform ?? '').toLowerCase();
  if (/ios|ipad/.test(o)) return 'blue';
  if (/android/.test(o)) return 'peach';
  if (/mac|darwin|linux|windows|win32/.test(o)) return 'cream';
  return 'web';
}

/** 70x72; need adds the yellow flag on the mast. */
export function boatSvg(sail: SailKind, need = false): string {
  const c = SAIL[sail];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 70 72" width="70" height="72" aria-hidden="true">` +
    `<path d="M8 66q14-4 27-1t27 0q-12 5-27 4T8 66z" fill="${INK}" opacity=".35"/><path d="M34 6v46" stroke="${INK}" stroke-width="2.6"/>` +
    `<path d="M37 9q20 16 21 38q-11 3-21 1z" fill="${c}"/><path d="M31 14q-3 19-19 33q10 3 19 1z" fill="${c}" opacity=".82"/>` +
    `<path d="M5 52h60q-4 11-13 13H19Q9 63 5 52z" fill="${INK}"/><path d="M8 55h54" stroke="${c}" stroke-width="1.6"/>` +
    (need ? '<path d="M34 3h17l-5 5 5 5H34z" fill="#ffcf4a"/>' : '') +
    '</svg>'
  );
}

export const boatUrl = (sail: SailKind, need = false) => 'data:image/svg+xml,' + encodeURIComponent(boatSvg(sail, need));
