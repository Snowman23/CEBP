import { useCallback, useEffect, useState } from 'react';
import type { NavView } from '../types/cebp';

const VALID_VIEWS: ReadonlySet<NavView> = new Set([
  'analytics',
  'ingestion',
  'workers',
  'agent',
  'simulation'
]);

function parseHashView(userIsAdmin: boolean): NavView {
  if (typeof window === 'undefined') return 'analytics';
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  if (VALID_VIEWS.has(raw as NavView)) {
    const view = raw as NavView;
    if (view === 'simulation' && !userIsAdmin) return 'analytics';
    return view;
  }
  return 'analytics';
}

export function useHashRoute(userIsAdmin: boolean) {
  const [activeView, setActiveViewState] = useState<NavView>(() => parseHashView(userIsAdmin));

  const setActiveView = useCallback(
    (next: NavView) => {
      const target: NavView = next === 'simulation' && !userIsAdmin ? 'analytics' : next;
      setActiveViewState(target);
      const targetHash = `#/${target}`;
      if (typeof window !== 'undefined' && window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    },
    [userIsAdmin]
  );

  useEffect(() => {
    if (!userIsAdmin && activeView === 'simulation') {
      setActiveView('analytics');
    }
  }, [userIsAdmin, activeView, setActiveView]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveViewState(parseHashView(userIsAdmin));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [userIsAdmin]);

  return { activeView, setActiveView };
}
