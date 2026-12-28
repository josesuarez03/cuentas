'use client';

import { useRef, useState } from 'react';
import type { AuthFailure } from '@/features/auth/domain/credential-rules';

export const NETWORK_ERROR = 'No se ha podido completar. Revisa la conexión e inténtalo de nuevo.';

/** Una petición a la vez. `busy` dice cuál; `failure`, por qué no ha salido, también si se ha cortado la red. */
export function useAuthRequest<Name extends string>() {
  const running = useRef(false);
  const [busy, setBusy] = useState<Name | null>(null);
  const [failure, setFailure] = useState<AuthFailure | null>(null);

  /** Devuelve null si ya había otra en marcha. Con `hold`, si sale bien sigue ocupado: la página se va a otra. */
  async function run<Ok extends { ok: true }>(
    name: Name, request: () => Promise<Ok | AuthFailure>, { hold = false } = {},
  ): Promise<Ok | AuthFailure | null> {
    if (running.current) return null;
    running.current = true;
    setBusy(name);
    setFailure(null);
    const result = await request().catch((): AuthFailure => ({ ok: false, error: NETWORK_ERROR }));
    if (!result.ok) setFailure(result);
    if (!result.ok || !hold) {
      running.current = false;
      setBusy(null);
    }
    return result;
  }

  return { busy, failure, run, fail: (error: string) => setFailure({ ok: false, error }) };
}
