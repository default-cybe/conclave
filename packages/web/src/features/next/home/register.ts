/** Next Home's slot (r7 DESIGN.md §1.2): EmptyConversation and PhoneHome render <Slot name="home.page" />. */
import { registerSlot } from '@/lib/next/slots';
import { NextHome } from './NextHome';

registerSlot('home.page', NextHome);
