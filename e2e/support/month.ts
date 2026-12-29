import type { Page, Request } from '@playwright/test';

/** Llamada a una acción de servidor: así guarda la app. */
export const isAction = (request: Request) => request.method() === 'POST' && !!request.headers()['next-action'];

/** Abre la hoja de una partida, con su grupo ya desplegado, y guarda otro importe. */
export async function editAmount(page: Page, name: string, amount: string) {
  await page.getByRole('button', { name: `Editar ${name}` }).click();
  const sheet = page.getByRole('dialog', { name: `Editar ${name}` });
  await sheet.getByLabel('Importe (€)').fill(amount);
  await sheet.getByRole('button', { name: 'Guardar' }).click();
}
