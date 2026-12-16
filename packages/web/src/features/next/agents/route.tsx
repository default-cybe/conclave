/**
 * /dashboard: Next only. Until /api/me is back nothing draws (so a reload on
 * /dashboard does not bounce the owner home); then the Dashboard, or Classic's
 * not-found (a redirect home) for everyone else. The page's code loads only
 * for the owner with Next on.
 */
import { lazy, Suspense } from 'react';
import { Redirect } from 'wouter';
import { useHub } from '@/store/store';
import { useNextAllowed } from '@/lib/next/prefs';

const Dashboard = lazy(() => import('./Dashboard'));

export function DashboardRoute() {
  const loaded = useHub((s) => !!s.me);
  // the grant, not the look: the look hydrates a tick after /api/me, and a Classic owner may open it by link
  const allowed = useNextAllowed();
  if (!loaded) return null;
  if (!allowed) return <Redirect to="/" />;
  return (
    <Suspense fallback={null}>
      <Dashboard />
    </Suspense>
  );
}
