/**
 * Side panel and footer actions of the Next look (r8 DESIGN.md 4.6, calm
 * area). The rail draws its own rows for these ids (counts, the current
 * page); a theme pack may also put them in other slots, where they run as
 * plain actions. page:/<route> ids need no registration (the rail resolves
 * them from nav.ts).
 */
import { navigate } from 'wouter/use-browser-location';
import { openPalette, toggleTheme } from '@/store/ui';
import { openAssistantChat } from '@/lib/next';
import { registerAction } from '@/lib/next/theme';

const go = (to: string) => () => navigate(to);

registerAction({ id: 'new', label: 'New chat', icon: 'square-pen', home: 'sidepanel.more', run: go('/') });
registerAction({ id: 'search', label: 'Search', icon: 'search', home: 'sidepanel.more', run: () => openPalette('root') });
registerAction({ id: 'home', label: 'Home', icon: 'house', home: 'sidepanel.more', run: go('/') });
registerAction({ id: 'agents', label: 'Agents', icon: 'bot', home: 'sidepanel.more', run: go('/dashboard') });
registerAction({ id: 'inbox', label: 'Inbox', icon: 'inbox', home: 'sidepanel.more', run: go('/approvals') });
// Assistant has no row of its own by default: the mode row and the Assistant mode's New open the one chat
registerAction({ id: 'assistant', label: 'Assistant', icon: 'calendar-days', home: 'sidepanel.nav', run: () => void openAssistantChat(navigate) });
registerAction({ id: 'themes.open', label: 'Themes…', icon: 'palette', home: 'sidepanel.footer', run: go('/settings/appearance') });
registerAction({ id: 'theme.toggle', label: 'Light or dark', icon: 'moon', home: 'sidepanel.footer', run: toggleTheme });
