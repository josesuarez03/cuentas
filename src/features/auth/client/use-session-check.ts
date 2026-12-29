'use client';

import { useEffect, useRef } from 'react';
import { authClient } from '@/features/auth/auth-client';

/**
 * PWA de iPhone: Google se abre en una ventana aparte que comparte cookies; al cerrarla, esta página sigue en /login.
 * Al volver a verla, si ya hay sesión, entramos. `onSignedOut` debe ser estable.
 */
export function useSessionCheck(next: string, active: boolean, onSignedOut: () => void): void {
  const checking = useRef(false);

  useEffect(() => {
    if (!active) return;
    async function check() {
      if (checking.current) return;
      checking.current = true;
      try {
        const { data } = await authClient.getSession();
        if (data?.session) {
          window.location.replace(next);
          return;
        }
      } catch {
        // Sin red: seguimos en /login.
      } finally {
        checking.current = false;
      }
      onSignedOut();
    }
    const onVisibility = () => { if (document.visibilityState === 'visible') void check(); };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) void check(); };
    const onFocus = () => void check();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onFocus);
    };
  }, [next, active, onSignedOut]);
}
