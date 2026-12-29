'use server';

import { isAPIError } from 'better-auth/api';
import { cookies, headers } from 'next/headers';
import { db } from '@/db';
import { sendEmail } from '@/features/notifications/server/email';
import { isAllowedEmail } from '../allowlist';
import { auth } from '../auth';
import { codeEmail } from '../domain/code-email';
import { CODE_TTL_MS } from '../domain/code-rules';
import {
  type AuthFailure, CODE_ERROR, isValidCode, isValidName, isValidPassword, NAME_ERROR, PASSWORD_ERROR,
} from '../domain/credential-rules';
import { completeCodeSchema, loginSchema, requestCodeSchema } from '../domain/credentials';
import { getClient } from './client-context';
import { checkCode, discardCode, issueCode } from './codes';
import { rememberDevice } from './devices';
import { claimLoginAttempt, clearFailures } from './failures';
import type { Client } from './hash';
import { findUserId, keepSessionIfUnchanged, passwordHashOf, setPasswordFor } from './password';

const HOUR_MS = 3_600_000;

const fail = (error: string): AuthFailure => ({ ok: false, error });
const invalid = () => fail('No se ha podido completar. Inténtalo de nuevo.');
const noAccess = () => fail('Este email no tiene acceso.');
const noAccount = (): AuthFailure => ({ ok: false, error: 'Todavía no hay ninguna cuenta con este email.', reason: 'no_account' });
const savedButOut = (error: string): AuthFailure => ({ ok: false, error, reason: 'password_saved' });
const notSent = () => fail('No hemos podido enviar el código. Inténtalo de nuevo.');

/** Solo el nombre y el código: el mensaje de un error de Drizzle incluye los parámetros (email, sesión…). */
function logError(what: string, error: unknown): void {
  const e = error as { name?: string; body?: { code?: string }; cause?: { code?: string } } | null;
  console.error(what, e?.name, e?.body?.code ?? e?.cause?.code ?? '');
}

const BAD_CREDENTIALS = ['INVALID_EMAIL_OR_PASSWORD', 'PASSWORD_TOO_LONG'];
const isBadCredentials = (error: unknown) => isAPIError(error) && BAD_CREDENTIALS.includes(error.body?.code ?? '');

async function clearSessionCookie(): Promise<void> {
  const { name, attributes } = (await auth.$context).authCookies.sessionToken;
  const { path, domain, secure, httpOnly } = attributes;
  (await cookies()).set(name, '', { path, domain, secure, httpOnly, sameSite: 'lax', maxAge: 0 });
}

/**
 * Better Auth comprueba la contraseña, crea la sesión y escribe su cookie. Devuelve false si la contraseña no vale,
 * también si la han cambiado mientras tanto.
 */
async function signIn(email: string, password: string, client: Client): Promise<boolean> {
  const hash = await passwordHashOf(db, email);
  const requestHeaders = new Headers(await headers());
  requestHeaders.delete('x-forwarded-for'); // si no, guardaría la IP en claro en la sesión
  let session;
  try {
    session = await auth.api.signInEmail({ body: { email, password }, headers: requestHeaders });
  } catch (error) {
    if (isBadCredentials(error)) return false;
    throw error;
  }
  let kept = false;
  try {
    kept = await keepSessionIfUnchanged(db, { email, hash, token: session.token });
  } finally {
    if (!kept) await clearSessionCookie(); // también si no se ha podido comprobar
  }
  if (!kept) return false;
  try {
    await rememberDevice(db, session.token, client.deviceId);
    await clearFailures(db, email, client.deviceId);
  } catch (error) {
    logError('No se ha podido recordar el dispositivo:', error); // ya ha entrado: no es un fallo para el usuario
  }
  return true;
}

export async function requestCodeAction(
  input: { mode: 'signup' | 'reset'; email: string },
): Promise<{ ok: true; expiresAt: string } | AuthFailure> {
  const parsed = requestCodeSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const { mode, email } = parsed.data;
  if (!isAllowedEmail(email)) return noAccess();
  try {
    if (mode === 'reset' && !(await findUserId(db, email))) return noAccount();
    const now = new Date();
    const issued = await issueCode(db, email, await getClient(), now);
    if (!issued.ok) {
      // Los cupos por hora y por día dan solo el peor caso (una hora o más); la espera de 60 s sí es exacta.
      return issued.retryAt.getTime() - now.getTime() < HOUR_MS
        ? { ...fail('Espera un minuto antes de pedir otro código.'), retryAt: issued.retryAt.toISOString() }
        : fail('Has pedido demasiados códigos. Prueba más tarde.');
    }
    if (!(await sendEmail(email, codeEmail(issued.code)))) {
      await discardCode(db, issued.codeId);
      return notSent();
    }
    return { ok: true, expiresAt: new Date(now.getTime() + CODE_TTL_MS).toISOString() };
  } catch (error) {
    logError('Error al pedir un código:', error);
    return notSent();
  }
}

export async function completeCodeAction(
  input: { mode: 'signup' | 'reset'; email: string; name?: string; code: string; password: string },
): Promise<{ ok: true } | AuthFailure> {
  const parsed = completeCodeSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const { mode, email, name, code, password } = parsed.data;
  if (!isAllowedEmail(email)) return noAccess();
  if (mode === 'signup' && !isValidName(name)) return fail(NAME_ERROR);
  if (!isValidPassword(password)) return fail(PASSWORD_ERROR);
  if (!isValidCode(code)) return fail(CODE_ERROR);
  let client: Client;
  try {
    if (mode === 'reset' && !(await findUserId(db, email))) return noAccount();
    client = await getClient();
    // Juntos: si la contraseña no se guarda, el código no se gasta. Un intento fallido sí se confirma.
    const checked = await db.transaction(async (tx) => {
      const result = await checkCode(tx, email, code, client.deviceId);
      if (result.status === 'ok') await setPasswordFor(tx, { email, name: mode === 'signup' ? name : undefined, password });
      return result;
    });
    if (checked.status === 'dead') return fail('Este código ya no vale. Pide otro.');
    if (checked.status === 'wrong') {
      return fail(`El código no es correcto. ${checked.left === 1 ? 'Te queda 1 intento' : `Te quedan ${checked.left} intentos`}.`);
    }
  } catch (error) {
    logError('Error al confirmar un código:', error);
    return fail('No hemos podido guardar la contraseña. Inténtalo de nuevo.');
  }
  try {
    if (await signIn(email, password, client)) return { ok: true };
    return savedButOut('La contraseña se ha cambiado a la vez desde otro dispositivo. Entra con la última que pusiste.');
  } catch (error) {
    logError('Error al entrar tras poner la contraseña:', error);
    return savedButOut('La contraseña está guardada, pero no hemos podido entrar. Entra con ella.');
  }
}

export async function loginAction(input: { email: string; password: string }): Promise<{ ok: true } | AuthFailure> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const { email, password } = parsed.data;
  if (!isAllowedEmail(email)) return noAccess();
  try {
    const client = await getClient();
    if (!(await claimLoginAttempt(db, email, client))) return fail('Demasiados intentos. Prueba en 15 minutos o cambia la contraseña.');
    if (await signIn(email, password, client)) return { ok: true };
    return fail('El email o la contraseña no son correctos.');
  } catch (error) {
    logError('Error al entrar:', error);
    return fail('No hemos podido entrar. Inténtalo de nuevo.');
  }
}

/** Alarga la sesión y su cookie mientras se usa la app; así también queda recordado un dispositivo que entró con Google. */
export async function refreshSessionAction(): Promise<void> {
  try {
    const requestHeaders = await headers();
    // Primero sin renovar: a quien ya no tiene acceso no se le alarga la sesión.
    const current = await auth.api.getSession({ headers: requestHeaders, query: { disableRefresh: true } });
    if (!current || !isAllowedEmail(current.user.email)) return;
    const session = await auth.api.getSession({ headers: requestHeaders });
    if (session) await rememberDevice(db, session.session.token, (await getClient()).deviceId);
  } catch (error) {
    logError('Error al renovar la sesión:', error);
  }
}
