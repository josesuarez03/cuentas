import { randomBytes } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import type { Client } from './hash';

const DEVICE_COOKIE = 'kuadrix_device';
const MAX_AGE_S = 400 * 86_400; // el máximo que aceptan los navegadores

/** Solo desde acciones: es donde Next deja escribir la cookie. */
export async function getClient(): Promise<Client> {
  const jar = await cookies();
  let deviceId = jar.get(DEVICE_COOKIE)?.value;
  if (!deviceId) {
    deviceId = randomBytes(32).toString('base64url');
    jar.set(DEVICE_COOKIE, deviceId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: MAX_AGE_S,
    });
  }
  // Vercel escribe siempre esta cabecera y pisa la que mande el cliente; `x-forwarded-for` puede cambiarla un proxy
  // intermedio. Sin ella (local y E2E) todos comparten el mismo valor.
  const ip = (await headers()).get('x-vercel-forwarded-for') || 'local';
  return { deviceId, ip };
}
