'use client';

import { useSyncExternalStore } from 'react';

const noopSubscribe = () => () => {};

/**
 * true en el cliente tras la hidratacion, false durante SSR y en el primer
 * render de hidratacion (evita mismatches). Reemplaza el patron
 * `const [mounted, setMounted] = useState(false); useEffect(() => setMounted(true), [])`.
 */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}
