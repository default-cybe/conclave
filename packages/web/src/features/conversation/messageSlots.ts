/** Where a reply's actions go under the Next look: the row and its ⋯ menu, from the pack's message.actions and message.more (test/ledger-slots.test.ts). */

export const MSG_IDS = ['msg.copy', 'msg.retry', 'msg.branch', 'msg.ask', 'msg.retry.with', 'msg.continue', 'msg.send.friend'] as const;

/**
 * The row's ids and the menu's ids. Another person's reply keeps Copy only.
 * "Continue as a session" joins the row when the reply suggests it, as in
 * Classic. Every reply action the row does not hold is in the menu, so a
 * pack can never make one unreachable.
 */
export function replyActions(bar: readonly string[], more: readonly string[], o: { copyOnly?: boolean; suggestsSession?: boolean }): { bar: string[]; menu: string[] } {
  if (o.copyOnly) return { bar: ['msg.copy'], menu: [] };
  const row = [...bar];
  if (o.suggestsSession && !row.includes('msg.continue')) {
    const at = row.indexOf('msg.more');
    row.splice(at < 0 ? row.length : at, 0, 'msg.continue');
  }
  const menu = [...more.filter((id) => !row.includes(id)), ...MSG_IDS.filter((id) => !row.includes(id) && !more.includes(id))];
  return { bar: row, menu };
}
