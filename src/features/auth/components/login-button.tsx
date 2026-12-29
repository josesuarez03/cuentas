'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';
import { authClient } from '@/features/auth/auth-client';
import { clearDeviceData } from '@/features/auth/client/device-data';
import { NETWORK_ERROR } from '@/features/auth/client/use-auth-request';
import { FormError } from './field';

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="size-5">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function LoginButton({ callbackURL }: { callbackURL: string }) {
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const online = useOnline();
  const checking = useRef(false);

  // PWA de iPhone: Google se abre en una ventana aparte que comparte cookies; al cerrarla,
  // esta página sigue en /login. Al volver a verla, si ya hay sesión, entramos.
  useEffect(() => {
    async function check() {
      if (checking.current) return;
      checking.current = true;
      try {
        const { data } = await authClient.getSession();
        if (data?.session) {
          window.location.replace(callbackURL);
          return;
        }
      } catch {
        // Sin red: seguimos en /login.
      } finally {
        checking.current = false;
      }
      setLoading(false);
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
  }, [callbackURL]);

  async function open() {
    setLoading(true);
    setFailed(false);
    await clearDeviceData();
    try {
      const { error } = await authClient.signIn.social({ provider: 'google', callbackURL, errorCallbackURL: '/login?error=acceso' });
      if (!error) return;
    } catch {
      // Sin red: el mismo aviso.
    }
    setLoading(false);
    setFailed(true);
  }

  return (
    <>
      {failed && <FormError>{NETWORK_ERROR}</FormError>}
      <Button
        variant="outline"
        className="h-12 w-full gap-3 border-ink/30 bg-surface text-base font-medium text-ink hover:bg-surface-sunk hover:text-ink dark:border-ink/30 dark:bg-surface dark:hover:bg-surface-sunk"
        disabled={loading || !online}
        onClick={open}
      >
        <GoogleMark />
        {loading ? 'Abriendo Google…' : 'Entrar con Google'}
      </Button>
    </>
  );
}
