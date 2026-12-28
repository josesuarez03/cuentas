'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Field } from './field';

export function PasswordField(props: { label: string; hint?: string; autoComplete: 'current-password' | 'new-password' }) {
  const [visible, setVisible] = useState(false);
  return (
    <Field
      {...props} type={visible ? 'text' : 'password'} name="password" className="pr-24"
      autoCapitalize="none" autoCorrect="off" spellCheck={false} required
      action={
        <Button type="button" variant="ghost" className="absolute inset-y-0.5 right-0.5 px-3 text-tinta" onClick={() => setVisible(!visible)}>
          {visible ? 'Ocultar' : 'Ver'}<span className="sr-only"> contraseña</span>
        </Button>
      }
    />
  );
}
