'use client';

import { useRef } from 'react';
import { useAuthRequest } from '@/features/auth/client/use-auth-request';
import { loginAction } from '@/features/auth/server/actions';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';
import { EmailField, FormError } from './field';
import { PasswordField } from './password-field';

export function LoginForm({ email, onSending, onDone, onForgot }: {
  email?: string;
  onSending: (sending: boolean) => void;
  onDone: () => void;
  onForgot: (email: string) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const online = useOnline();
  const { busy, failure, run } = useAuthRequest<'login'>();
  const typed = (name: string) => String(new FormData(form.current!).get(name));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    onSending(true);
    const result = await run('login', () => loginAction({ email: typed('email'), password: typed('password') }), { hold: true });
    if (result?.ok) onDone();
    else if (result) onSending(false); // null: el primer envío sigue en marcha
  }

  // method="post": si se envía antes de que cargue la página, la contraseña no acaba en la URL.
  return (
    <form ref={form} method="post" className="flex flex-col gap-4" onSubmit={submit}>
      <EmailField autoComplete="username" defaultValue={email} />
      <PasswordField label="Contraseña" autoComplete="current-password" />
      {failure && <FormError>{failure.error}</FormError>}
      <div className="flex flex-col gap-1">
        <Button type="submit" className="h-12 text-base" disabled={!online || busy !== null}>{busy ? 'Entrando…' : 'Entrar'}</Button>
        <Button type="button" variant="link" onClick={() => onForgot(typed('email'))}>He olvidado mi contraseña</Button>
      </div>
    </form>
  );
}
