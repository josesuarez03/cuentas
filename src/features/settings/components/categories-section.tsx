'use client';

import { useForm } from '@tanstack/react-form';
import { BusyForm, SelectField, SubmitButton, TextField } from '@/features/month/components/form-fields';
import type { SettingsCategory } from '@/features/settings/domain/types';
import { useSheetMutation } from '@/features/month/hooks/use-sheet-mutation';
import { useEditor } from '@/features/settings/hooks/use-editor';
import { createCategoryAction, renameCategoryAction } from '@/features/settings/server/general-actions';
import { FormSheet } from '@/shared/components/form-sheet';
import { SwipeRow } from '@/shared/components/swipe-row';
import { Button } from '@/shared/components/ui/button';
import { Label } from '@/shared/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/shared/components/ui/toggle-group';
import { useOnline } from '@/shared/hooks/use-online';
import { cn } from '@/lib/utils';
import { SettingsSection } from './settings-section';

const NONE = 'none';
const ADD_ID = 'ajustes-categorias-anadir';
const KIND_LABEL = { expense: 'Gasto', income: 'Ingreso' } as const;

function CategoryForm({ category, categories, onDone }: {
  category: SettingsCategory | null;
  categories: SettingsCategory[];
  onDone: () => void;
}) {
  const online = useOnline();
  const { save, error, busy } = useSheetMutation((v: Parameters<typeof createCategoryAction>[0]) => (
    category ? renameCategoryAction(category.id, v.name) : createCategoryAction(v)
  ));

  const form = useForm({
    defaultValues: { name: category?.name ?? '', kind: 'expense' as 'expense' | 'income', parentId: NONE },
    onSubmit: async ({ value }) => {
      await save({ name: value.name.trim(), kind: value.kind, parentId: value.parentId === NONE ? null : value.parentId }, onDone);
    },
  });

  return (
    <BusyForm busy={busy} onSubmit={() => void form.handleSubmit()}>
      <form.Field name="name" validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : 'Escribe un nombre.') }}>
        {(field) => <TextField field={field} label="Nombre" />}
      </form.Field>
      {!category && (
        <>
          <form.Field name="kind" listeners={{ onChange: () => form.setFieldValue('parentId', NONE) }}>
            {(field) => (
              <div className="flex flex-col gap-1.5">
                <Label id="categoria-tipo">Tipo</Label>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  aria-labelledby="categoria-tipo"
                  className="grid w-full grid-cols-2 gap-2"
                  disabled={busy}
                  value={field.state.value}
                  onValueChange={(v) => { if (v) field.handleChange(v as 'expense' | 'income'); }}
                >
                  {(['expense', 'income'] as const).map((k) => (
                    <ToggleGroupItem
                      key={k}
                      value={k}
                      className={cn(
                        'min-h-11 w-full rounded-sm text-[15px] font-medium data-[state=on]:bg-transparent',
                        field.state.value === k ? 'border-tinta text-tinta' : 'border-line text-ink',
                      )}
                    >
                      {KIND_LABEL[k]}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            )}
          </form.Field>
          <form.Subscribe selector={(s) => s.values.kind}>
            {(kind) => (
              <form.Field name="parentId">
                {(field) => (
                  <SelectField
                    field={field}
                    disabled={busy}
                    label="Dentro de (opcional)"
                    emptyText="Sin categorías"
                    options={[
                      { value: NONE, label: 'Ninguna' },
                      ...categories.filter((c) => c.parentId === null && c.kind === kind).map((c) => ({ value: c.id, label: c.name })),
                    ]}
                  />
                )}
              </form.Field>
            )}
          </form.Subscribe>
        </>
      )}
      <SubmitButton label="Guardar" busyLabel="Guardando…" busy={busy} disabled={!online} error={error} />
    </BusyForm>
  );
}

export function CategoriesSection({ categories }: { categories: SettingsCategory[] }) {
  const online = useOnline();
  const { item, add, edit, close, sheet, formKey } = useEditor<SettingsCategory>(ADD_ID);
  const parents = categories.filter((c) => c.parentId === null);

  const row = (c: SettingsCategory, nested: boolean) => (
    <li key={c.id} className={cn(nested && 'pl-4')}>
      <SwipeRow
        id={c.id}
        label={`Editar ${c.name}`}
        onPress={() => edit(c)}
        disabled={!online}
        actions={[{ label: 'Editar', tone: 'neutral', onSelect: () => edit(c) }]}
      >
        <span className="flex min-h-12 items-center py-1">
          <span className="min-w-0 truncate text-[15px] text-ink">
            {c.name} <span className="text-[13px] text-ink-muted">· {KIND_LABEL[c.kind]}</span>
          </span>
        </span>
      </SwipeRow>
    </li>
  );

  return (
    <SettingsSection
      id="ajustes-categorias"
      title="Categorías"
      action={<Button id={ADD_ID} variant="outline" className="min-h-11 text-[15px]" onClick={add}>Añadir categoría</Button>}
    >
      <ul className="divide-y divide-line">
        {parents.flatMap((p) => [row(p, false), ...categories.filter((c) => c.parentId === p.id).map((c) => row(c, true))])}
      </ul>
      <FormSheet
        {...sheet}
        title={item ? 'Editar categoría' : 'Añadir categoría'}
        description={item ? 'El nombre cambia también en los meses anteriores.' : 'Sirve para agrupar tus partidas.'}
      >
        <CategoryForm key={formKey} category={item} categories={categories} onDone={close} />
      </FormSheet>
    </SettingsSection>
  );
}
