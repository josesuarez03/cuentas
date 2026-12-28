import * as z from 'zod';
import { normalizeEmail } from './code-rules';

export type AuthFailure = { ok: false; error: string; retryAt?: string; reason?: 'no_account' };

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
const NAME_MAX = 80;

export const PASSWORD_ERROR = `La contraseña debe tener entre ${PASSWORD_MIN} y ${PASSWORD_MAX} caracteres.`;
export const NAME_ERROR = 'Escribe tu nombre y apellido.';

const email = z.string().transform(normalizeEmail);
const mode = z.enum(['signup', 'reset']);

// Solo la forma de los datos: el largo de la contraseña y el nombre se miran después de la lista de emails.
export const requestCodeSchema = z.object({ mode, email });
export const completeCodeSchema = z.object({ mode, email, name: z.string().trim().optional(), code: z.string(), password: z.string() });
export const loginSchema = z.object({ email, password: z.string() });

export function isValidPassword(password: string): boolean {
  return password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX;
}

export function isValidName(name: string | undefined): name is string {
  return !!name && name.length <= NAME_MAX;
}
