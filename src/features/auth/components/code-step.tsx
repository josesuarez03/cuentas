'use client';

import { useEffect, useRef, useState } from 'react';
import { clearPendingCode, type PendingCode, savePendingCode } from '@/features/auth/client/pending-code';
import { useAuthRequest } from '@/features/auth/client/use-auth-request';
import { CODE_TTL_MS, RESEND_MS } from '@/features/auth/domain/code-rules';
import {
  CODE_ERROR, isValidCode, isValidPassword, maskEmail, PASSWORD_ERROR, PASSWORD_MIN,
} from '@/features/auth/domain/credential-rules';
import { completeCodeAction, requestCodeAction } from '@/features/auth/server/actions';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';
import { Field, FormError } from './field';
import { PasswordField } from './password-field';

const resendTime = (expiresAt: string) => Date.parse(expiresAt) - CODE_TTL_MS + RESEND_MS;

/** Segundos que faltan. Nunca más de la espera real, aunque el reloj del dispositivo vaya retrasado. */
function useSecondsUntil(time: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return Math.ceil(Math.min(RESEND_MS, Math.max(0, time - now)) / 1000);
}

/** Sin título ni navegación: también se usa dentro de un diálogo en Ajustes. */
export function CodeStep({ pending, onDone, onPasswordSaved, onChangeEmail }: {
  pending: PendingCode;
  onDone: () => void;
  /** La contraseña nueva ya vale, pero no se ha podido entrar: `error` pide entrar con ella. */
  onPasswordSaved: (error: string) => void;
  onChangeEmail?: () => void;
}) {
  const { mode, email, name } = pending;
  const codeInput = useRef<HTMLInputElement>(null);
  const online = useOnline();
  const { busy, failure, run, fail } = useAuthRequest<'confirm' | 'resend'>();
  const [resendAt, setResendAt] = useState(() => resendTime(pending.expiresAt));
  const [resent, setResent] = useState(false);
  const wait = useSecondsUntil(resendAt);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true; // aquí y no al crearlo: en desarrollo React desmonta y monta los efectos dos veces
    return () => { mounted.current = false; };
  }, []);

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const code = String(data.get('code')).replace(/\s/g, ''); // pegado puede venir como «481 902»
    const password = String(data.get('password'));
    setResent(false);
    if (!isValidCode(code)) return fail(CODE_ERROR);
    if (!isValidPassword(password)) return fail(PASSWORD_ERROR);
    const result = await run('confirm', () => completeCodeAction({ mode, email, name, code, password }), { hold: true });
    if (!result || (!result.ok && result.reason !== 'password_saved')) return;
    clearPendingCode(); // el código ya está gastado
    if (result.ok) onDone();
    else onPasswordSaved(result.error);
  }

  async function resend() {
    setResent(false);
    const result = await run('resend', () => requestCodeAction({ mode, email }));
    if (!result || !mounted.current) return; // con el diálogo ya cerrado, guardarlo lo reabriría en /login
    if (result.ok) {
      savePendingCode({ ...pending, expiresAt: result.expiresAt });
      setResendAt(resendTime(result.expiresAt));
      setResent(true);
      if (codeInput.current) codeInput.current.value = ''; // el anterior ya no vale
    } else if (result.retryAt) {
      setResendAt(Date.parse(result.retryAt));
    }
  }

  return (
    <form method="post" className="relative flex flex-col gap-4" onSubmit={confirm}>
      <p className="text-[15px] text-ink-muted">
        Hemos enviado un código a <strong className="font-medium break-all text-ink">{maskEmail(email)}</strong>
      </p>
      {/* Para que el gestor de contraseñas sepa de qué cuenta es la nueva. */}
      <input type="email" name="email" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
      <Field
        ref={codeInput} label="Código" name="code" inputMode="numeric" autoComplete="one-time-code"
        className="text-xl tracking-[0.3em] md:text-xl" required
      />
      <PasswordField label="Contraseña nueva" hint={`Al menos ${PASSWORD_MIN} caracteres.`} autoComplete="new-password" />
      {failure && <FormError>{failure.error}</FormError>}
      <div className="flex flex-col gap-1">
        <Button type="submit" className="h-12 text-base" disabled={!online || busy !== null}>
          {busy === 'confirm' ? 'Confirmando…' : 'Confirmar'}
        </Button>
        <p role="status" className="text-center text-[15px] text-ink">{resent && 'Te hemos enviado otro código.'}</p>
        <Button
          type="button" variant="link" className="disabled:text-ink-muted disabled:opacity-100"
          disabled={!online || busy !== null || wait > 0} onClick={resend}
        >
          {busy === 'resend' ? 'Enviando…' : wait > 0 ? `Reenviar código (en ${wait} s)` : 'Reenviar código'}
        </Button>
        {onChangeEmail && <Button type="button" variant="link" disabled={busy !== null} onClick={onChangeEmail}>Cambiar email</Button>}
      </div>
    </form>
  );
}
