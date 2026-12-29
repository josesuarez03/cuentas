export const LOGIN_NOTICE_KEY = 'kuadrix.aviso-entrar';

/** Lo que hay que decir en Entrar cuando se llega desde otra pantalla. */
export type LoginNotice = { email: string; error: string };

// El almacenamiento puede estar bloqueado: se llega a Entrar igual, pero sin el aviso.
export function saveLoginNotice({ email, error }: LoginNotice): void {
  try { sessionStorage.setItem(LOGIN_NOTICE_KEY, JSON.stringify({ email, error })); } catch {}
}

/** No lo borra: Next puede pintar /login un momento antes de la carga completa, y el aviso se perdería. */
export function readLoginNotice(): LoginNotice | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(LOGIN_NOTICE_KEY) ?? 'null') as Partial<LoginNotice> | null;
    if (typeof p?.email === 'string' && typeof p.error === 'string') return { email: p.email, error: p.error };
  } catch {}
  return null;
}

export function clearLoginNotice(): void {
  try { sessionStorage.removeItem(LOGIN_NOTICE_KEY); } catch {}
}
