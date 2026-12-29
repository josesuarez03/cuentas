'use client';

import { acceptSentCode, type PendingCode } from '@/features/auth/client/pending-code';
import { useAuthRequest } from '@/features/auth/client/use-auth-request';
import { normalizeEmail } from '@/features/auth/domain/code-rules';
import { isValidName, NAME_ERROR } from '@/features/auth/domain/credential-rules';
import { requestCodeAction } from '@/features/auth/server/actions';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';
import { EmailField, Field, FormError } from './field';

export function EmailStep({ mode, email: initialEmail, name = '', onSent, onSignup, onBack }: {
  mode: PendingCode['mode'];
  email?: string;
  name?: string;
  onSent: (pending: PendingCode) => void;
  onSignup: (email: string) => void;
  onBack: () => void;
}) {
  const online = useOnline();
  const { busy, failure, run, fail } = useAuthRequest<'send'>();
  // Se guardan juntos: al volver atrás, dónde se parte no cambia el resultado.
  const [firstName, ...lastName] = name.split(' ');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const typed = (field: string) => String(data.get(field)).trim();
    const email = normalizeEmail(typed('email'));
    let fullName: string | undefined;
    if (mode === 'signup') {
      fullName = `${typed('firstName')} ${typed('lastName')}`;
      if (!typed('firstName') || !typed('lastName') || !isValidName(fullName)) return fail(NAME_ERROR);
    }
    const result = await run('send', async () => acceptSentCode(await requestCodeAction({ mode, email })));
    if (result?.ok) onSent({ mode, email, name: fullName, expiresAt: result.expiresAt });
  }

  return (
    <form method="post" className="flex flex-col gap-4" onSubmit={submit}>
      {mode === 'signup' ? (
        <>
          <Field label="Nombre" name="firstName" autoComplete="given-name" defaultValue={firstName} required />
          <Field label="Apellido" name="lastName" autoComplete="family-name" defaultValue={lastName.join(' ')} required />
        </>
      ) : (
        <p className="text-[15px] text-ink-muted">Te enviaremos un código para poner otra.</p>
      )}
      <EmailField autoComplete="email" defaultValue={initialEmail} />
      {failure && <FormError>{failure.error}</FormError>}
      <div className="flex flex-col gap-1">
        <Button type="submit" className="h-12 text-base" disabled={!online || busy !== null}>{busy ? 'Enviando…' : 'Continuar'}</Button>
        {failure?.reason === 'no_account' && (
          <Button
            type="button" variant="outline" className="mt-2 h-12 text-base"
            onClick={(e) => onSignup(String(new FormData(e.currentTarget.form!).get('email')))}
          >
            Crear cuenta
          </Button>
        )}
        {/* Mientras se envía no: la respuesta sacaría de Entrar a quien ya hubiera vuelto. */}
        <Button type="button" variant="link" disabled={busy !== null} onClick={onBack}>
          {mode === 'signup' ? 'Ya tengo cuenta' : 'Volver a Entrar'}
        </Button>
      </div>
    </form>
  );
}
