import { CODE_TTL_MS, RESEND_MS } from '@/features/auth/domain/code-rules';
import type { AuthFailure } from '@/features/auth/domain/credential-rules';

export const PENDING_CODE_KEY = 'kuadrix.codigo';

/** Código pedido y sin confirmar. Se guarda porque el iPhone puede recargar la app al volver del correo. */
export type PendingCode = { mode: 'signup' | 'reset'; email: string; name?: string; expiresAt: string };

// El almacenamiento puede estar bloqueado: el paso sigue en pantalla, pero no aguanta una recarga.
export function savePendingCode({ mode, email, name, expiresAt }: PendingCode): void {
  // Campo a campo: la contraseña y el código no se guardan nunca.
  try { localStorage.setItem(PENDING_CODE_KEY, JSON.stringify({ mode, email, name, expiresAt })); } catch {}
}

export function clearPendingCode(): void {
  try { localStorage.removeItem(PENDING_CODE_KEY); } catch {}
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
  try { pending = parse(localStorage.getItem(PENDING_CODE_KEY)); } catch {}
  if (pending && Date.parse(pending.expiresAt) > now.getTime()) return pending;
  clearPendingCode();
  return null;
}

/**
 * `retryAt` significa que a este email le salió un código desde este dispositivo hace menos de 60 s: el iPhone pudo
 * suspender la app antes de la respuesta, o se cerró el diálogo de Ajustes. Ese código sirve, con su caducidad real.
 */
export function acceptSentCode(result: { ok: true; expiresAt: string } | AuthFailure): { ok: true; expiresAt: string } | AuthFailure {
  if (result.ok || !result.retryAt) return result;
  return { ok: true, expiresAt: new Date(Date.parse(result.retryAt) - RESEND_MS + CODE_TTL_MS).toISOString() };
}
