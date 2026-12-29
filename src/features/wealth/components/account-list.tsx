import { groupByBank } from '@/features/wealth/domain/banks';
import type { AccountBalance } from '@/features/wealth/domain/types';
import { formatEuros } from '@/lib/money';
import { formatShortDate } from '@/lib/year-month';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';

const listFormat = new Intl.ListFormat('es', { type: 'conjunction' });

interface RowProps { account: AccountBalance; onUpdate: (a: AccountBalance) => void }

function AccountRow({ account: a, onUpdate }: RowProps) {
  const online = useOnline();
  return (
    <li className="flex min-h-16 items-center gap-3 border-t border-line py-3">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium">{a.name}</p>
        <p className="text-[13px] text-ink-muted tabular-nums">
          {a.realCents !== null && a.realDate
            ? `Saldo real ${formatEuros(a.realCents)} · a ${formatShortDate(new Date(a.realDate))}`
            : 'Sin saldo todavía'}
        </p>
        {a.diffCents !== null && a.diffCents !== 0 && (
          <p className="text-[13px] text-ink-muted tabular-nums">Diferencia {formatEuros(a.diffCents, { sign: true })}</p>
        )}
        {a.stale && <p className="text-[13px] text-aviso">Hace más de 30 días</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end">
        <p className="text-[15px] font-semibold tabular-nums">
          <span className="sr-only">Estimado: </span>
          {a.estimatedCents !== null ? formatEuros(a.estimatedCents) : '—'}
        </p>
        <Button
          variant="ghost"
          className="min-h-11 text-tinta"
          aria-label={`Actualizar saldo de ${a.name}`}
          disabled={!online}
          onClick={() => onUpdate(a)}
        >
          Actualizar
        </Button>
      </div>
    </li>
  );
}

function BankHeader({ id, title, accounts }: { id: string; title: string; accounts: AccountBalance[] }) {
  const known = accounts.filter((a) => a.estimatedCents !== null);
  const missing = accounts.filter((a) => a.estimatedCents === null);
  return (
    <div className="flex min-h-11 items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <h3 id={id} className="text-[15px] font-semibold break-words">{title}</h3>
        {missing.length > 0 && (
          <p className="text-[13px] break-words text-aviso">Falta el saldo de {listFormat.format(missing.map((a) => a.name))}</p>
        )}
      </div>
      <p className="shrink-0 text-[15px] font-semibold tabular-nums">
        <span className="sr-only">Suma estimada: </span>
        {known.length > 0 ? formatEuros(known.reduce((sum, a) => sum + a.estimatedCents!, 0)) : '—'}
      </p>
    </div>
  );
}

export function AccountList({ accounts, onUpdate }: { accounts: AccountBalance[]; onUpdate: (a: AccountBalance) => void }) {
  return (
    <ul>
      {groupByBank(accounts).map((g) => {
        const [first] = g.accounts;
        if (!g.grouped) return <AccountRow key={first.accountId} account={first} onUpdate={onUpdate} />;
        const id = `patrimonio-banco-${first.accountId}`;
        return (
          <li key={first.accountId} className="border-t border-line">
            <BankHeader id={id} title={`${g.bank} · ${g.accounts.length} cuentas`} accounts={g.accounts} />
            <ul aria-labelledby={id} className="pl-4">
              {g.accounts.map((a) => <AccountRow key={a.accountId} account={a} onUpdate={onUpdate} />)}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
