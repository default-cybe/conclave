/** ledger-web's right-panel mounts (r8 DESIGN.md §5 E2): the engine renders <Slot name="rightpanel.details.top" session=… /> in RightPanel. */
import { registerSlot } from '@/lib/next/slots';
import { ChatSpeed } from './ChatSpeed';

registerSlot('rightpanel.details.top', ChatSpeed);
