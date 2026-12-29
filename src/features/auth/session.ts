import 'server-only';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { isAllowedEmail } from '@/features/auth/allowlist';
import { auth } from '@/features/auth/auth';
import { safeNext } from '@/features/auth/safe-next';

// Una sola lectura de la sesión por petición (layout y página llaman a requireUser).
// Un login o logout en la misma petición solo pasa inadvertido si ese mismo render ya había leído antes la sesión.
export const getSessionState = cache(async () => {
  // Si una acción acaba de cambiar la sesión, Next repinta en la misma petición: `headers()` trae aún la cookie
  // anterior y solo `cookies()` tiene la nueva. Sin esto, cambiar la contraseña desde Ajustes llevaba a /login.
  const requestHeaders = new Headers(await headers());
  requestHeaders.set('cookie', (await cookies()).toString());
  // Sin renovar: una pantalla alargaría la fila sin poder escribir la cookie. Lo hace `refreshSessionAction`.
  const session = await auth.api.getSession({ headers: requestHeaders, query: { disableRefresh: true } });
  if (!session) return { user: null, denied: false };
  if (!isAllowedEmail(session.user.email)) return { user: null, denied: true };
  return { user: session.user, denied: false };
});

export async function getUserOrNull() {
  return (await getSessionState()).user;
}

export async function requireUser() {
  const { user, denied } = await getSessionState();
  if (!user) {
    if (denied) redirect('/login?error=acceso');
    const next = safeNext((await headers()).get('x-next-path'));   // lo fija el middleware
    redirect(next === '/inicio' ? '/login' : `/login?next=${encodeURIComponent(next)}`);
  }
  return user;
}
