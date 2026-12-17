/**
 * A reply's actions as slot ids (r8 DESIGN.md 4.6, message.actions and
 * message.more). The reply row (Reply.tsx ReplyFoot) draws each id itself,
 * since each acts on that one reply; they are registered here so a pack can
 * reorder them and move them between the row and its ⋯ menu. They apply on
 * the message surface only; a pack that lists one elsewhere has it dropped
 * there, and the row's menu still lists it (nothing becomes unreachable).
 */
import { MSG_IDS } from './messageSlots';
import { registerAction } from '@/lib/next/theme/slots';

const LABEL: Record<(typeof MSG_IDS)[number], [string, string]> = {
  'msg.copy': ['Copy', 'file-text'],
  'msg.retry': ['Retry', 'rotate-cw'],
  'msg.branch': ['Branch', 'corner-down-right'],
  'msg.ask': ['Ask another model', 'message-circle-question'],
  'msg.retry.with': ['Retry with…', 'rotate-cw'],
  'msg.continue': ['Continue as a session…', 'square-pen'],
  'msg.send.friend': ['Send to friend…', 'send'],
};

for (const id of MSG_IDS) {
  const [label, icon] = LABEL[id];
  // run: never called; the reply row draws and runs these for its own reply
  registerAction({ id, label, icon, home: 'message.more', when: (ctx) => ctx.surface === 'message', run: () => {} });
}
