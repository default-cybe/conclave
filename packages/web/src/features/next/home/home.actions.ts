/**
 * Home ⋯ actions of the Next look (r8 DESIGN.md 4.6, calm area): Pick up,
 * Customize Home and Show the lake. Pick up and Customize open Home's own
 * popovers through a window event, so the actions hold no Home state.
 */
import { registerAction } from '@/lib/next/theme';
import { readLake, setLake } from './lake';

/** Home listens for this: { id: 'pickup.open' | 'home.customize' }. */
export const HOME_EVENT = 'conclave:home-action';
const fire = (id: string) => () => window.dispatchEvent(new CustomEvent(HOME_EVENT, { detail: { id } }));

registerAction({ id: 'pickup.open', label: 'Pick up where you left off', icon: 'history', home: 'home.more', run: fire('pickup.open') });
registerAction({ id: 'home.customize', label: 'Customize Home', icon: 'settings-2', home: 'home.more', run: fire('home.customize') });
registerAction({ id: 'lake.toggle', label: 'Show the lake', icon: 'sailboat', home: 'home.more', run: () => setLake(!readLake()) });
