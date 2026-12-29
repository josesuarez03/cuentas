'use client';

import { useEffect, useRef } from 'react';
import { lastRefresh, saveRefresh } from '@/features/auth/client/session-refresh';
import { refreshSessionAction } from '@/features/auth/server/actions';

const EVERY_MS = 12 * 3_600_000;

/** Las pantallas no pueden escribir la cookie: la sesión se renueva desde aquí al usar la app. */
export function SessionRefresher() {
  const running = useRef(false);
  useEffect(() => {
    async function refresh() {
      if (running.current || document.visibilityState !== 'visible' || !navigator.onLine) return;
      const age = Date.now() - lastRefresh();
      if (age >= 0 && age < EVERY_MS) return; // una fecha futura o ilegible no cuenta
      running.current = true;
      try {
        await refreshSessionAction();
        saveRefresh();
      } catch {
        // Sin avisos: se reintenta la próxima vez que la app vuelva a verse.
      } finally {
        running.current = false;
      }
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);
  return null;
}
