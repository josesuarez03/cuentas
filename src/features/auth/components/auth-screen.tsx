'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { clearDeviceData } from '@/features/auth/client/device-data';
import { type LoginNotice, readLoginNotice } from '@/features/auth/client/login-notice';
import { clearPendingCode, type PendingCode, readPendingCode, savePendingCode } from '@/features/auth/client/pending-code';
import { currentPlatform, isInstalledIos } from '@/features/auth/client/platform';
import { Button } from '@/shared/components/ui/button';
import { CodeStep } from './code-step';
import { EmailStep } from './email-step';
import { FormError } from './field';
import { LoginButton } from './login-button';
import { LoginForm } from './login-form';

type Step =
  | { screen: 'login' | 'signup' | 'reset'; email?: string; name?: string }
  | { screen: 'code'; pending: PendingCode };

const TITLES: Record<Step['screen'], string> = {
  login: 'Entrar',
  signup: 'Crear cuenta',
  reset: 'He olvidado mi contraseña',
  code: 'Revisa tu correo',
};

const noSubscribe = () => () => {};

/** En la app instalada en iPhone o iPad, Google abre otra web y al cerrarla se pierde la sesión: no se ofrece. */
const useInstalledIos = () => useSyncExternalStore(noSubscribe, () => isInstalledIos(currentPlatform()), () => false);
// El servidor no sabe dónde se abre: hasta que carga la página, en iOS instalada lo oculta el CSS.
const HIDDEN_IF_INSTALLED_IOS = 'supports-[-webkit-touch-callout:none]:[@media(display-mode:standalone)]:hidden';

function GoogleError() {
  const installedIos = useInstalledIos();
  return (
    <FormError>
      Este email no tiene acceso.
      {!installedIos && <span className={HIDDEN_IF_INSTALLED_IOS}> Entra con la cuenta de Google autorizada.</span>}
    </FormError>
  );
}

function GoogleOption({ next }: { next: string }) {
  if (useInstalledIos()) return null;
  return (
    <div className={`flex flex-col gap-4 ${HIDDEN_IF_INSTALLED_IOS}`}>
      <div className="flex items-center gap-3 text-[13px] text-ink-muted">
        <span className="h-px flex-1 bg-line" /><span>o</span><span className="h-px flex-1 bg-line" />
      </div>
      <LoginButton callbackURL={next} />
    </div>
  );
}

/** `next` llega ya validado con `safeNext`. */
export function AuthScreen({ next, googleError = false }: { next: string; googleError?: boolean }) {
  const [step, setStep] = useState<Step>({ screen: 'login' });
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step.screen);

  function passwordSaved({ email, error }: LoginNotice) {
    setNotice(error);
    setStep({ screen: 'login', email });
  }

  // Después de montar: el servidor no conoce lo guardado en el dispositivo.
  useLayoutEffect(() => {
    const pending = readPendingCode();
    if (pending) return setStep({ screen: 'code', pending });
    const saved = readLoginNotice();
    if (saved) passwordSaved(saved);
  }, []);

  useEffect(() => {
    if (shown.current === step.screen) return;
    shown.current = step.screen;
    title.current?.focus();
  }, [step.screen]);

  async function enter() {
    await clearDeviceData();
    window.location.replace(next); // carga completa: no queda nada pintado sin sesión
  }
  const signup = (email?: string) => setStep({ screen: 'signup', email });

  // Los avisos con los que se llega se quitan al enviar cualquier formulario: ya no hablan de lo último que se ha hecho.
  return (
    <section className="flex flex-col gap-4" onSubmit={() => { setSubmitted(true); setNotice(null); }}>
      <h2 ref={title} tabIndex={-1} className="text-xl font-semibold text-ink outline-none">{TITLES[step.screen]}</h2>
      {step.screen === 'login' && (
        <>
          {googleError && !submitted && <GoogleError />}
          {notice && <FormError>{notice}</FormError>}
          {/* `key`: el email guardado llega con el formulario ya montado. */}
          <LoginForm key={step.email} email={step.email} onDone={enter} onForgot={(email) => setStep({ screen: 'reset', email })} />
          <GoogleOption next={next} />
          <Button variant="link" onClick={() => signup()}>Crear cuenta</Button>
        </>
      )}
      {(step.screen === 'signup' || step.screen === 'reset') && (
        <EmailStep
          key={step.screen}
          mode={step.screen}
          email={step.email}
          name={step.name}
          onSent={(pending) => { savePendingCode(pending); setStep({ screen: 'code', pending }); }}
          onSignup={signup}
          onBack={() => setStep({ screen: 'login' })}
        />
      )}
      {step.screen === 'code' && (
        <CodeStep
          pending={step.pending}
          onDone={enter}
          onPasswordSaved={(error) => passwordSaved({ email: step.pending.email, error })}
          onChangeEmail={() => {
            clearPendingCode();
            const { mode, email, name } = step.pending;
            setStep({ screen: mode, email, name });
          }}
        />
      )}
    </section>
  );
}
