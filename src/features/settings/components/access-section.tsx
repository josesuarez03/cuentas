'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { saveLoginNotice } from '@/features/auth/client/login-notice';
import { acceptSentCode, clearPendingCode, type PendingCode, readPendingCode, savePendingCode } from '@/features/auth/client/pending-code';
import { useAuthRequest } from '@/features/auth/client/use-auth-request';
import { CodeStep } from '@/features/auth/components/code-step';
import { FormError } from '@/features/auth/components/field';
import { requestCodeAction } from '@/features/auth/server/actions';
import { type Access, settingsKey } from '@/features/settings/domain/types';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog';
import { Skeleton } from '@/shared/components/ui/skeleton';
import { useOnline } from '@/shared/hooks/use-online';
import { SettingsSection } from './settings-section';

/** `access` falta en una respuesta que el service worker guardó antes de existir. */
export function AccessSection({ access }: { access?: Access }) {
  return (
    <SettingsSection id="ajustes-acceso" title="Acceso">
      {access ? <AccessDetails {...access} /> : <div className="py-3" aria-busy="true"><Skeleton className="h-28 w-full" /></div>}
    </SettingsSection>
  );
}

/** El código pedido antes de que el iPhone recargase la app al ir a mirar el correo. */
function resumable(email: string): PendingCode | null {
  const pending = readPendingCode();
  return pending?.mode === 'reset' && pending.email === email ? pending : null;
}

function AccessDetails({ email, hasPassword, hasGoogle }: Access) {
  const queryClient = useQueryClient();
  const online = useOnline();
  const trigger = useRef<HTMLButtonElement>(null);
  const { busy, failure, run } = useAuthRequest<'code'>();
  const [pending, setPending] = useState(() => resumable(email));

  async function requestCode() {
    const result = await run('code', async () => acceptSentCode(await requestCodeAction({ mode: 'reset', email })));
    if (!result?.ok) return;
    const next: PendingCode = { mode: 'reset', email, expiresAt: result.expiresAt };
    savePendingCode(next);
    setPending(next);
  }

  // Se olvida el código: si no, /login se abriría en este paso.
  function close() {
    clearPendingCode();
    setPending(null);
  }

  function done() {
    close();
    toast.success('Contraseña guardada. Se han cerrado tus otras sesiones.');
    void queryClient.invalidateQueries({ queryKey: settingsKey });
  }

  // Guardarla ha cerrado todas las sesiones, también esta.
  function signInAgain(error: string) {
    close();
    saveLoginNotice({ email, error });
    window.location.replace('/login');
  }

  return (
    <div className="flex flex-col gap-3 py-3">
      <div className="flex flex-col gap-1 text-[15px] text-ink">
        <p className="font-medium break-all">{email}</p>
        <p>{`Contraseña: ${hasPassword ? 'puesta' : 'sin poner'}`}</p>
        <p>{`Google: ${hasGoogle ? 'conectado' : 'sin conectar'}`}</p>
      </div>
      {failure && <FormError>{failure.error}</FormError>}
      <Button ref={trigger} variant="outline" className="min-h-11 w-full" disabled={!online || busy !== null} onClick={() => void requestCode()}>
        {busy ? 'Enviando…' : hasPassword ? 'Cambiar contraseña' : 'Poner contraseña'}
      </Button>
      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) close(); }}>
        <DialogContent
          // Un toque sin querer no tira el código escrito.
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => { e.preventDefault(); trigger.current?.focus(); }}
        >
          <DialogHeader className="pr-12">
            <DialogTitle>Revisa tu correo</DialogTitle>
            <DialogDescription className="sr-only">Escribe el código y tu contraseña nueva</DialogDescription>
          </DialogHeader>
          {pending && <CodeStep pending={pending} onDone={done} onPasswordSaved={signInAgain} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
