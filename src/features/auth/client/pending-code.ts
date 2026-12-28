const KEY = 'kuadrix.codigo';

/** Código pedido y sin confirmar. Se guarda porque el iPhone puede recargar la app al volver del correo. */
export type PendingCode = { mode: 'signup' | 'reset'; email: string; name?: string; expiresAt: string };

// El almacenamiento puede estar bloqueado: el paso sigue en pantalla, pero no aguanta una recarga.
export function savePendingCode({ mode, email, name, expiresAt }: PendingCode): void {
  // Campo a campo: la contraseña y el código no se guardan nunca.
  try { localStorage.setItem(KEY, JSON.stringify({ mode, email, name, expiresAt })); } catch {}
}

export function clearPendingCode(): void {
  try { localStorage.removeItem(KEY); } catch {}
}

function parse(stored: string | null): PendingCode | null {
  const p = JSON.parse(stored ?? 'null') as Partial<PendingCode> | null;
  if (!p || typeof p.email !== 'string' || typeof p.expiresAt !== 'string') return null;
  const { mode, email, name, expiresAt } = p;
  if (mode === 'reset') return { mode, email, expiresAt };
  return mode === 'signup' && typeof name === 'string' ? { mode, email, name, expiresAt } : null;
}

export function readPendingCode(now = new Date()): PendingCode | null {
  let pending: PendingCode | null = null;
  try { pending = parse(localStorage.getItem(KEY)); } catch {}
  if (pending && Date.parse(pending.expiresAt) > now.getTime()) return pending;
  clearPendingCode();
  return null;
}
