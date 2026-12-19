import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The hub opted in to the Next look: config ui.next, or a `ui-next` file in its home (both set by hand).
 * Only for the owner: callers check the account themselves (server scope.ts nextOn, the runner's transfer progress).
 */
export function hubNextOn(config: { get(): { ui?: unknown }; paths?: { home?: string } }): boolean {
  if ((config.get().ui as { next?: unknown } | undefined)?.next === true) return true;
  const home = config.paths?.home;
  return !!home && existsSync(join(home, 'ui-next'));
}

/** The Next look is on for this account's sessions: the owner's (no account or 'owner') on an opted-in hub. */
export function accountNextOn(accountId: string | undefined, config: Parameters<typeof hubNextOn>[0]): boolean {
  return (accountId ?? 'owner') === 'owner' && hubNextOn(config);
}
