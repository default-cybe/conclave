// What the start page does when the saved hub does not open (main.js), kept
// apart so `bun test packages/desktop/test` can check it. At login the app
// often starts before the network is up: a saved hub and token then wait and
// try again, and only the hub turning the token away asks to sign in.

/** The words hub.rs REJECTED gives for a 401 or 403 from the hub. */
const REJECTED = 'The hub rejected this token or code.';

/**
 * After open_hub failed on start: "retry" stays on the Connecting screen,
 * "form" shows the sign-in form. `s` is get_settings' reply.
 */
function afterOpenFailed(s, err) {
  if (!s.hubUrl || !s.hasToken) return 'form';
  return String(err).includes(REJECTED) ? 'form' : 'retry';
}

/** Milliseconds before try `n` again (0 first): 1, 2, 4, 8 s, then every 15 s. */
function retryDelay(n) {
  return n < 4 ? 1000 * 2 ** n : 15_000;
}

/** The same hub address, whatever the case of scheme and host or a trailing slash (a path keeps its case). */
function sameHub(a, b) {
  const clean = (u) => {
    try {
      return new URL(String(u || '').trim()).href.replace(/\/+$/, '');
    } catch {
      return '';
    }
  };
  return !!clean(a) && clean(a) === clean(b);
}

/**
 * Whether "Let the hub use this computer" starts checked on the setup form.
 * A hub here stays on unless the owner turned it off; the hub the app already
 * uses is on only when the owner turned it on; a hub not paired yet starts off,
 * so pairing alone never shares this computer.
 */
function shareByDefault(s, mode, hubUrl) {
  if (s.computer === false) return false;
  return mode === 'local' || (s.computer === true && !s.runHub && sameHub(s.hubUrl, hubUrl));
}

/**
 * What a conclave://pair link does on the setup page: "connect" at once when
 * it carries the hub's fingerprint (the Rust side checks the address against
 * it), "ask" when it has none (an older hub's link): the form shows and says
 * the hub cannot be checked. "confirm" while a hub runs here (`runHub`): connecting
 * stops it, so the owner presses Connect. null when it is not a pairing link.
 */
function pairLink(params, runHub) {
  const has = (k) => !!(params.get(k) || '').trim();
  if (params.get('auto') !== '1' || !has('code')) return null;
  if (!has('fp')) return 'ask';
  return runHub ? 'confirm' : 'connect';
}

/**
 * What connecting does to "Let the hub use this computer": "enable" when the box
 * is checked and the app connected to the address on the form (not another
 * address of a pairing link), "disable" only when the owner unchecked it by
 * hand, else null: an untouched default leaves the daemon as it is.
 */
function shareAfterConnect(s, checked, touched, asTyped) {
  if (!s.daemon) return null;
  if (checked) return asTyped ? 'enable' : null;
  return touched && s.computer !== false ? 'disable' : null;
}

if (typeof module !== 'undefined') module.exports = { afterOpenFailed, retryDelay, sameHub, shareByDefault, pairLink, shareAfterConnect };
