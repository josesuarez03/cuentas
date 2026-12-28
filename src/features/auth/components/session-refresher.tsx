'use client';

import { useEffect, useRef } from 'react';
import { refreshSessionAction } from '@/features/auth/server/actions';

const KEY = 'kuadrix:session-refreshed-at';
const EVERY_MS = 12 * 3_600_000;

// El almacenamiento puede estar bloqueado: entonces se renueva en cada vuelta a la app.
function lastRefresh(): number {
  try { return Number(localStorage.getItem(KEY)); } catch { return 0; }
}
function saveRefresh(): void {
  try { localStorage.setItem(KEY, String(Date.now())); } catch {}
}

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
