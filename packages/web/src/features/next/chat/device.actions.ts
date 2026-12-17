/**
 * "From a device…" in the composer's + menu (#573, r8 DESIGN.md §5 D10). It
 * opens the @ file menu of the composer in view, whose device row reads and
 * attaches files from any online device (DeviceFiles.tsx). Typing "@" does
 * the same; this makes it findable from +.
 */
import { registerAction } from '@/lib/next/theme/slots';

/** Put "@" at the end of the composer's text as if typed, so its own @ menu opens. */
export function openDeviceFiles(doc: Document = document): boolean {
  const box = doc.querySelector<HTMLTextAreaElement>('textarea[data-composer]');
  if (!box) return false;
  const v = box.value;
  // React tracks the value through the prototype setter; a plain assignment would not reach its state
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, `${v}${v && !/\s$/.test(v) ? ' ' : ''}@`);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  return true;
}

registerAction({ id: 'attach.device', label: 'From a device…', icon: 'laptop', home: 'composer.plus', run: () => void openDeviceFiles() });
