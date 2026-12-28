'use client';

import { useEffect } from 'react';
import { useMonthStore } from '@/features/month/store/month-store';

/** Una PWA puede quedar abierta días: revisa qué mes es al entrar en la pantalla y al volver a la app. */
export function useSyncCurrentMonth() {
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === 'visible') useMonthStore.getState().syncCurrent();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
}
