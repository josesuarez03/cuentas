'use client';

import { useForm } from '@tanstack/react-form';
import { CHARGE_DAY_ERROR, DEFAULT_CHARGE_DAY, isChargeDay } from '@/features/cards/domain/schedule';
import { BusyForm, SelectField, SubmitButton, TextField } from '@/features/month/components/form-fields';
import { useSheetMutation } from '@/features/month/hooks/use-sheet-mutation';
import { parseEuros } from '@/lib/money';
import { ACCOUNT_TYPE_LABEL, type SettingsAccount } from '@/features/settings/domain/types';
import { useEditor } from '@/features/settings/hooks/use-editor';
import { createAccountAction, updateAccountAction } from '@/features/settings/server/general-actions';
import { groupByBank } from '@/features/wealth/domain/banks';
import type { AccountType } from '@/features/wealth/domain/types';
import { FormSheet } from '@/shared/components/form-sheet';
import { SwipeRow } from '@/shared/components/swipe-row';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';
import { SettingsSection } from './settings-section';

const NONE = 'none';
const ADD_ID = 'ajustes-cuentas-anadir';
const TYPE_OPTIONS = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((t) => ({ value: t, label: ACCOUNT_TYPE_LABEL[t] }));

const parseDay = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN);

function AccountForm({ account, accounts, onDone }: {
  account: SettingsAccount | null;
  accounts: SettingsAccount[];
  onDone: () => void;
}) {
  const online = useOnline();
  const { save, error, busy } = useSheetMutation(({ balanceCents, ...input }: Parameters<typeof createAccountAction>[0]) => (
    account ? updateAccountAction(account.id, input) : createAccountAction({ ...input, balanceCents })
  ));
  const payers = accounts.filter((a) => a.type !== 'credit_card' && a.id !== account?.id);

  const form = useForm({
    defaultValues: {
      name: account?.name ?? '',
      bank: account?.bank ?? '',
      type: (account?.type ?? 'checking') as AccountType,
      chargeDay: String(account?.chargeDay ?? DEFAULT_CHARGE_DAY),
      paymentAccountId: account?.paymentAccountId ?? NONE,
      balance: '',
    },
    // Al dejar de ser tarjeta, el error de un campo que ya no se ve no debe bloquear.
    canSubmitWhenInvalid: true,
    onSubmit: async ({ value }) => {
      const isCard = value.type === 'credit_card';
      const cents = value.balance.trim() === '' ? null : parseEuros(value.balance);
      await save({
        name: value.name.trim(),
        bank: value.bank.trim(),
        type: value.type,
        chargeDay: isCard ? parseDay(value.chargeDay) : null,
        paymentAccountId: isCard && value.paymentAccountId !== NONE ? value.paymentAccountId : null,
        balanceCents: cents !== null && isCard ? -cents : cents,
      }, onDone);
    },
  });

  return (
    <BusyForm busy={busy} onSubmit={() => void form.handleSubmit()}>
      <form.Field name="name" validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : 'Escribe un nombre.') }}>
        {(field) => <TextField field={field} label="Nombre" />}
      </form.Field>
      <form.Field name="bank">
        {(field) => <TextField field={field} label="Banco" />}
      </form.Field>
      <form.Field name="type">
        {(field) => <SelectField field={field} label="Tipo" options={TYPE_OPTIONS} emptyText="Sin tipos" disabled={busy} />}
      </form.Field>
      <form.Subscribe selector={(s) => s.values.type === 'credit_card'}>
        {(isCard) => (
          <>
            {isCard && (
              <>
                <form.Field name="chargeDay" validators={{ onSubmit: ({ value }) => (isChargeDay(parseDay(value)) ? undefined : CHARGE_DAY_ERROR) }}>
                  {(field) => <TextField field={field} label="Día de cobro" inputMode="numeric" />}
                </form.Field>
                <form.Field name="paymentAccountId">
                  {(field) => (
                    <SelectField
                      field={field} label="Se paga desde" disabled={busy}
                      emptyText="Aún no tienes otras cuentas" emptyHelp="Añade antes la cuenta desde la que se paga."
                      options={payers.length === 0 ? [] : [{ value: NONE, label: 'Ninguna' }, ...payers.map((a) => ({ value: a.id, label: a.name }))]}
                    />
                  )}
                </form.Field>
              </>
            )}
            {!account && (
              <form.Field
                name="balance"
                validators={{ onSubmit: ({ value }) => (value.trim() === '' || parseEuros(value) !== null ? undefined : 'Escribe un importe, por ejemplo 1.200,00.') }}
              >
                {(field) => <TextField field={field} label={isCard ? 'Lo que debes (€)' : 'Saldo de hoy (€)'} inputMode="decimal" />}
              </form.Field>
            )}
          </>
        )}
      </form.Subscribe>
      <SubmitButton label="Guardar" busyLabel="Guardando…" busy={busy} disabled={!online} error={error} />
    </BusyForm>
  );
}

export function AccountsSection({ accounts }: { accounts: SettingsAccount[] }) {
  const online = useOnline();
  const { item, add, edit, close, sheet, formKey } = useEditor<SettingsAccount>(ADD_ID);

  const row = (a: SettingsAccount) => (
    <li key={a.id}>
      <SwipeRow
        id={a.id}
        label={`Editar ${a.name}`}
        onPress={() => edit(a)}
        disabled={!online}
        actions={[{ label: 'Editar', tone: 'neutral', onSelect: () => edit(a) }]}
      >
        <span className="flex min-h-14 flex-col justify-center py-1.5">
          <span className="truncate text-[15px] text-ink">{a.name}</span>
          <span className="truncate text-[13px] leading-[18px] text-ink-muted">{[ACCOUNT_TYPE_LABEL[a.type], a.bank].filter(Boolean).join(' · ')}</span>
          {a.type === 'credit_card' && a.paymentAccountId === null && (
            <span className="text-[13px] leading-[18px] text-aviso">Elige desde qué cuenta se paga</span>
          )}
        </span>
      </SwipeRow>
    </li>
  );

  return (
    <SettingsSection
      id="ajustes-cuentas"
      title="Cuentas"
      action={<Button id={ADD_ID} variant="outline" className="min-h-11 text-[15px]" onClick={add}>Añadir cuenta</Button>}
    >
      <ul className="divide-y divide-line">
        {groupByBank(accounts).map((g) => {
          if (!g.grouped) return row(g.accounts[0]);
          const id = `ajustes-banco-${g.accounts[0].id}`;
          return (
            <li key={g.accounts[0].id}>
              <h3 id={id} className="flex min-h-11 items-center py-2 text-[15px] font-semibold text-ink">
                <span className="min-w-0 break-words">{`${g.bank} · ${g.accounts.length} cuentas`}</span>
              </h3>
              <ul aria-labelledby={id} className="divide-y divide-line border-t border-line pl-4">{g.accounts.map(row)}</ul>
            </li>
          );
        })}
      </ul>
      <FormSheet
        {...sheet}
        title={item ? 'Editar cuenta' : 'Añadir cuenta'}
        description={item ? 'El saldo se actualiza en Patrimonio.' : 'Podrás elegirla en Mes y en Recurrentes.'}
      >
        <AccountForm key={formKey} account={item} accounts={accounts} onDone={close} />
      </FormSheet>
    </SettingsSection>
  );
}
