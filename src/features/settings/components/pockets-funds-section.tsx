'use client';

import { useForm } from '@tanstack/react-form';
import { BusyForm, SelectField, SubmitButton, TextField } from '@/features/month/components/form-fields';
import type { SettingsAccount, SettingsFund, SettingsPocket, SettingsView } from '@/features/settings/domain/types';
import { useSheetMutation } from '@/features/month/hooks/use-sheet-mutation';
import type { ActionResult } from '@/features/month/server/action-result';
import { useEditor } from '@/features/settings/hooks/use-editor';
import {
  createFundAction, createPocketAction, updateFundAction, updatePocketAction,
} from '@/features/settings/server/templates-actions';
import { formatAmountInput, formatEuros, parseEuros } from '@/lib/money';
import { FormSheet } from '@/shared/components/form-sheet';
import { SwipeRow } from '@/shared/components/swipe-row';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';
import { SettingsSection } from './settings-section';

interface Entry { id: string; name: string; accountId: string; cents: number }
interface Payload { name: string; accountId: string; cents: number }

function EntryForm({ entry, accounts, amountLabel, action, onDone }: {
  entry: Entry | null;
  accounts: SettingsAccount[];
  amountLabel: string;
  action: (v: Payload) => Promise<ActionResult>;
  onDone: () => void;
}) {
  const online = useOnline();
  const { save, error, busy } = useSheetMutation(action);

  const form = useForm({
    defaultValues: {
      name: entry?.name ?? '',
      accountId: entry?.accountId ?? accounts[0]?.id ?? '',
      amount: entry ? formatAmountInput(entry.cents) : '',
    },
    onSubmit: async ({ value }) => {
      await save({ name: value.name.trim(), accountId: value.accountId, cents: parseEuros(value.amount) ?? 0 }, onDone);
    },
  });

  return (
    <BusyForm busy={busy} onSubmit={() => void form.handleSubmit()}>
      <form.Field name="name" validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : 'Escribe un nombre.') }}>
        {(field) => <TextField field={field} label="Nombre" />}
      </form.Field>
      <form.Field name="accountId" validators={{ onSubmit: ({ value }) => (value ? undefined : 'Elige una cuenta.') }}>
        {(field) => (
          <SelectField
            field={field}
            disabled={busy}
            label="Cuenta"
            options={accounts.map((a) => ({ value: a.id, label: a.name }))}
            emptyText="Sin cuentas"
          />
        )}
      </form.Field>
      <form.Field
        name="amount"
        validators={{
          onSubmit: ({ value }) => {
            const cents = parseEuros(value);
            return cents !== null && cents >= 0 ? undefined : 'Escribe un importe, por ejemplo 50,00.';
          },
        }}
      >
        {(field) => <TextField field={field} label={amountLabel} inputMode="decimal" />}
      </form.Field>
      <SubmitButton label="Guardar" busyLabel="Guardando…" busy={busy} disabled={!online} error={error} />
    </BusyForm>
  );
}

interface ListProps {
  id: string;
  title: string;
  description: string;
  addLabel: string;
  noun: string;
  amountLabel: string;
  accounts: SettingsAccount[];
  items: { entry: Entry; detail: string }[];
  action: (id: string | null, v: Payload) => Promise<ActionResult>;
}

function EntrySection({ id, title, description, addLabel, noun, amountLabel, accounts, items, action }: ListProps) {
  const online = useOnline();
  const addId = `${id}-anadir`;
  const { item, add, edit, close, sheet, formKey } = useEditor<Entry>(addId);
  const accountName = (accountId: string) => accounts.find((a) => a.id === accountId)?.name ?? '';

  return (
    <SettingsSection
      id={id}
      title={title}
      description={description}
      action={<Button id={addId} variant="outline" className="min-h-11 text-[15px]" onClick={add}>{addLabel}</Button>}
    >
      {items.length === 0 && <p className="py-3 text-[15px] text-ink-muted">Todavía no hay {title.toLowerCase()}.</p>}
      <ul className="divide-y divide-line">
        {items.map(({ entry, detail }) => (
          <li key={entry.id}>
            <SwipeRow
              id={entry.id}
              label={`Editar ${entry.name}`}
              onPress={() => edit(entry)}
              disabled={!online}
              actions={[{ label: 'Editar', tone: 'neutral', onSelect: () => edit(entry) }]}
            >
              <span className="flex min-h-14 flex-col justify-center py-1.5">
                <span className="truncate text-[15px] text-ink">{entry.name} · {accountName(entry.accountId)}</span>
                <span className="text-[13px] leading-[18px] text-ink-muted tabular-nums">{detail}</span>
              </span>
            </SwipeRow>
          </li>
        ))}
      </ul>
      <FormSheet {...sheet} title={item ? `Editar ${noun}` : addLabel} description={description}>
        <EntryForm
          key={formKey} entry={item} accounts={accounts} amountLabel={amountLabel}
          action={(v) => action(item?.id ?? null, v)} onDone={close}
        />
      </FormSheet>
    </SettingsSection>
  );
}

const pocketEntry = (p: SettingsPocket): Entry => ({ id: p.id, name: p.name, accountId: p.accountId, cents: p.monthlyLimitCents });
const fundEntry = (f: SettingsFund): Entry => ({ id: f.id, name: f.name, accountId: f.accountId, cents: f.monthlyAllocationCents });

export function PocketsFundsSection({ settings }: { settings: SettingsView }) {
  const pocketInput = (v: Payload) => ({ name: v.name, accountId: v.accountId, monthlyLimitCents: v.cents });
  const fundInput = (v: Payload) => ({ name: v.name, accountId: v.accountId, monthlyAllocationCents: v.cents });

  return (
    <>
      <EntrySection
        id="ajustes-bolsas"
        title="Bolsas"
        description="El límite nuevo vale ya para este mes."
        addLabel="Añadir bolsa"
        noun="bolsa"
        amountLabel="Límite al mes (€)"
        accounts={settings.accounts}
        items={settings.pockets.map((p) => ({ entry: pocketEntry(p), detail: `límite ${formatEuros(p.monthlyLimitCents)}` }))}
        action={(id, v) => (id === null ? createPocketAction(pocketInput(v)) : updatePocketAction(id, pocketInput(v)))}
      />
      <EntrySection
        id="ajustes-huchas"
        title="Huchas"
        description="La aportación nueva vale desde el mes que viene."
        addLabel="Añadir hucha"
        noun="hucha"
        amountLabel="Aportación al mes (€)"
        accounts={settings.accounts}
        items={settings.funds.map((f) => ({
          entry: fundEntry(f),
          detail: `Aportas ${formatEuros(f.monthlyAllocationCents)} al mes · tienes ${formatEuros(f.balanceCents)}`,
        }))}
        action={(id, v) => (id === null ? createFundAction(fundInput(v)) : updateFundAction(id, fundInput(v)))}
      />
    </>
  );
}
