'use client';

import { useState } from 'react';
import type { AccountBalance } from '@/features/wealth/domain/types';
import { formatAmountInput, formatEuros, parseEuros } from '@/lib/money';
import { cn } from '@/lib/utils';
import { AmountInput } from '@/shared/components/amount-input';
import { Button } from '@/shared/components/ui/button';
import { Label } from '@/shared/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/shared/components/ui/sheet';
import { Switch } from '@/shared/components/ui/switch';
import { DESKTOP_QUERY, useMediaQuery } from '@/shared/hooks/use-media-query';
import { useOnline } from '@/shared/hooks/use-online';

const LEADING_MINUS = /^\s*[-\u2212]\s*/;

function BalanceForm({ account, savingId, onSave, onDone }: {
  account: AccountBalance;
  savingId: string | null;
  onSave: (balanceCents: number) => void;
  onDone: () => void;
}) {
  const online = useOnline();
  const isCard = account.type === 'credit_card';
  const initialCents = account.estimatedCents ?? account.realCents ?? 0;
  // Una tarjeta a favor no debe nada.
  const [value, setValue] = useState(() => formatAmountInput(isCard ? Math.max(0, -initialCents) : Math.abs(initialCents)));
  const [overdraft, setOverdraft] = useState(!isCard && initialCents < 0);
  const [error, setError] = useState<string | null>(null);
  const cents = parseEuros(value);
  const disabled = !online || savingId !== null;

  function change(text: string) {
    // El signo lo lleva el interruptor: un − escrito o pegado lo activa.
    const negative = !isCard && LEADING_MINUS.test(text);
    if (negative) setOverdraft(true);
    setValue(negative ? text.replace(LEADING_MINUS, '') : text);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (cents === null) {
      setError('Escribe un importe, por ejemplo 1.250,00.');
      return;
    }
    // Sin deuda se guarda 0, no −0.
    onSave((isCard || overdraft) && cents > 0 ? -cents : cents);
    onDone();
  }

  return (
    <form className="flex flex-col gap-4 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="balance-amount">{isCard ? 'Lo que debes (€)' : 'Saldo de hoy (€)'}</Label>
        <AmountInput
          id="balance-amount"
          className="min-h-11"
          value={value}
          onChange={(e) => change(e.target.value)}
          aria-invalid={error !== null}
        />
        {error && <p role="alert" className="text-[13px] text-alerta">{error}</p>}
      </div>
      {!isCard && (
        <div>
          <Label htmlFor="balance-overdraft" className="flex min-h-11 items-center justify-between gap-3 text-[15px] font-normal">
            En descubierto
            <Switch id="balance-overdraft" checked={overdraft} disabled={disabled} onCheckedChange={setOverdraft} />
          </Label>
          {/* Siempre en la página: así el lector de pantalla anuncia los cambios. */}
          <p aria-live="polite" className="text-[13px] text-ink-muted tabular-nums">
            {overdraft && cents !== null && cents > 0 && `Se guardará ${formatEuros(-cents)}`}
          </p>
        </div>
      )}
      <Button type="submit" className="min-h-12 text-base" disabled={disabled}>
        {savingId === account.accountId ? 'Guardando…' : 'Actualizar saldo'}
      </Button>
    </form>
  );
}

export function UpdateBalanceSheet({ account, open, savingId = null, onOpenChange, onSave }: {
  account: AccountBalance | null;
  open: boolean;
  /** Cuenta cuyo saldo se está guardando. */
  savingId?: string | null;
  onOpenChange: (open: boolean) => void;
  onSave: (balanceCents: number) => void;
}) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={desktop ? 'right' : 'bottom'}
        className={cn('overflow-y-auto shadow-sheet', !desktop && 'max-h-[90dvh] rounded-t-[14px]')}
      >
        <SheetHeader>
          <SheetTitle>Actualizar saldo</SheetTitle>
          <SheetDescription>{account?.name}</SheetDescription>
        </SheetHeader>
        {account && <BalanceForm key={account.accountId} account={account} savingId={savingId} onSave={onSave} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}
