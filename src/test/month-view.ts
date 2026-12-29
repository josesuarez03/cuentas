import type { EntryView } from '@/features/month/domain/month-view';

/** Partida de la vista con valores neutros; cada prueba da solo lo que mira. */
export const entryView = (over: Partial<EntryView> & Pick<EntryView, 'id'>): EntryView => ({
  kind: 'expense', name: over.id, note: '', amountCents: 0, status: null,
  categoryId: 'cat', categoryName: 'Categoría', accountId: 'acc',
  origin: 'one_off', recurringItemId: null, purchaseId: null, installmentId: null, locked: false, deletable: true, loanPerson: null,
  ...over,
});
