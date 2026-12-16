/** Slots the chat area fills (r5 DESIGN.md §13): the header's limits. A slot renders only under the Next look. */
import { registerSlot } from '@/lib/next';
import { HeaderLimits } from './Limits';
import './chat.css';

registerSlot('chat.header.limits', HeaderLimits);
