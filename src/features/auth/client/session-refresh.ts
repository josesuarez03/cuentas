const KEY = 'kuadrix:session-refreshed-at';

// El almacenamiento puede estar bloqueado: entonces se renueva en cada vuelta a la app.
export function lastRefresh(): number {
  try { return Number(localStorage.getItem(KEY)); } catch { return 0; }
}

export function saveRefresh(): void {
  try { localStorage.setItem(KEY, String(Date.now())); } catch {}
}

export function forgetRefresh(): void {
  try { localStorage.removeItem(KEY); } catch {}
}
