import { AuthScreen } from '@/features/auth/components/auth-screen';
import { SAVED_STEP_SCRIPT } from '@/features/auth/client/saved-step';
import { safeNext } from '@/features/auth/safe-next';
import { OfflineBanner } from '@/shared/components/offline-banner';

const LEDGER_ROWS = [
  { op: '+', label: 'Ingresos' },
  { op: '−', label: 'Gastos' },
  { op: '−', label: 'Bolsas y huchas' },
] as const;

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string | string[] }> }) {
  const { error, next } = await searchParams;
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <script dangerouslySetInnerHTML={{ __html: SAVED_STEP_SCRIPT }} />
      <OfflineBanner />
      <main className="flex flex-1 justify-center px-4 pt-16 pb-10 sm:items-center sm:px-6 sm:py-10">
        <div className="group flex w-full max-w-sm flex-col gap-8 has-data-portada:mt-auto in-data-paso-guardado:mt-0! sm:has-data-portada:mt-0">
          <header>
            <h1 className="text-[40px] leading-[44px] font-semibold tracking-[-0.03em] text-ink">Kuadrix</h1>
            <div aria-hidden className="mt-2 h-1 w-full border-y border-ink" />
            <p className="mt-3 text-base text-ink-muted">Que el mes te cuadre.</p>
          </header>

          {/* Solo en la portada: con el formulario no cabría todo en la pantalla. */}
          <div aria-hidden="true" className="hidden rounded-lg border border-line bg-surface px-4 py-3 text-[15px] tabular-nums group-has-data-portada:block in-data-paso-guardado:hidden!">
            {LEDGER_ROWS.map((row) => (
              <div key={row.label} className="flex items-baseline gap-3 py-1">
                <span className="w-4 text-ink-muted">{row.op}</span>
                <span className="flex-1 text-ink">{row.label}</span>
                <span className="text-ink-muted">…</span>
              </div>
            ))}
            <div className="mt-1 border-t border-line pt-2">
              <div className="flex items-baseline gap-3 py-1 font-medium">
                <span className="w-4 text-ink-muted">=</span>
                <span className="flex-1 text-ink">Disponible para ahorrar</span>
                <span className="text-ink-muted">…</span>
              </div>
              <div className="mt-0.5 h-1 border-y border-ink" />
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div className="in-data-paso-guardado:invisible"><AuthScreen next={safeNext(next)} googleError={!!error} /></div>
            <p className="text-center text-[13px] text-ink-muted">Solo para cuentas autorizadas.</p>
          </div>
        </div>
      </main>
    </div>
  );
}
