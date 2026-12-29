import { expect, test } from '@playwright/test';
import { ANA, readE2eData } from './support/fixtures';
import { editAmount, isAction } from './support/month';

test.use({ storageState: ANA });

test('editar un importe: se ve al momento y sigue al recargar', async ({ page }) => {
  // El guardado espera hasta que se ha visto el importe nuevo: así se sabe que no viene del servidor.
  let release = () => {};
  const seen = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/*', async (route) => {
    if (isAction(route.request())) await seen;
    await route.continue();
  });
  await page.goto('/mes');
  await page.getByRole('button', { name: /^Piso/ }).click();
  await editAmount(page, 'Alquiler', '850,00');
  await expect(page.getByRole('button', { name: 'Editar Alquiler' })).toContainText('850,00');
  const saved = page.waitForResponse((r) => isAction(r.request()));
  release();
  expect((await saved).ok()).toBe(true);
  await page.unroute('**/*');
  await page.reload();
  await page.getByRole('button', { name: /^Piso/ }).click();
  await expect(page.getByRole('button', { name: 'Editar Alquiler' })).toContainText('850,00');
});

test('confirmar la nómina desde el enlace con el neto real', async ({ page }) => {
  const { ym, nominaEntryId } = readE2eData();
  await page.goto(`/mes/${ym}?confirmar=${nominaEntryId}`);
  await expect(page.getByRole('dialog', { name: 'Confirmar Nómina' })).toBeVisible();
  const importe = page.getByRole('textbox', { name: 'Importe recibido (€)' });
  await expect(importe).toHaveValue('1.870,00');
  await importe.fill('1.790,00');
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Nómina confirmada.')).toBeVisible();
  await expect(page).toHaveURL('/mes');
  await page.goto(`/mes/${ym}?confirmar=${nominaEntryId}`);
  await expect(page.getByText('Nómina ya está confirmada.')).toBeVisible();
});
