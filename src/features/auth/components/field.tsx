'use client';

import { useId } from 'react';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';
import { cn } from '@/lib/utils';

type FieldProps = React.ComponentProps<typeof Input> & { label: string; hint?: string; action?: React.ReactNode };

/** Campo de las pantallas de entrada. Siempre a 16 px: con menos, iOS amplía la página al enfocarlo. */
export function Field({ label, hint, action, className, ...props }: FieldProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input id={id} aria-describedby={hint && `${id}-hint`} className={cn('h-12 border-ink/30 bg-surface px-3 md:text-base', className)} {...props} />
        {action}
      </div>
      {hint && <p id={`${id}-hint`} className="text-[13px] text-ink-muted">{hint}</p>}
    </div>
  );
}

export function EmailField({ autoComplete, defaultValue }: { autoComplete: 'username' | 'email'; defaultValue?: string }) {
  return (
    <Field
      label="Email" type="email" name="email" autoComplete={autoComplete} defaultValue={defaultValue}
      autoCapitalize="none" autoCorrect="off" spellCheck={false} required
    />
  );
}

export function FormError({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="rounded-lg border border-alerta/30 px-3 py-2.5 text-[15px] text-alerta">{children}</p>;
}
