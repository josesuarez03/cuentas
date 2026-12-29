import { expect, test, type Page } from '@playwright/test';
import { ANA } from './support/fixtures';
import { isAction } from './support/month';

test.describe.configure({ mode: 'serial' });
test.use({ storageState: ANA });

const saved = (page: Page) => page.waitForResponse((r) => isAction(r.request()) && r.ok());
const row = (page: Page, name: string) => page.getByRole('button', { name: `Editar ${name}`, exact: true });
const group = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) });

/** Desliza la fila a la izquierda con el dedo, como en el móvil: el gesto es el desplazamiento del navegador. */
async function swipeLeft(page: Page, name: string) {
  await row(page, name).scrollIntoViewIfNeeded();
  const box = (await row(page, name).boundingBox())!;
  const y = Math.round(box.y + box.height / 2);
  const from = Math.round(box.x + box.width * 0.8);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
  for (let moved = 10; moved <= 200; moved += 10) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from - moved, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Abre «Añadir al mes» y rellena lo común de un gasto. */
async function fillExpense(page: Page, expense: { name: string; amount: string; category: string }) {
  await page.getByRole('button', { name: 'Añadir', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Añadir al mes' });
  await sheet.getByLabel('Nombre').fill(expense.name);
  await sheet.getByLabel('Importe (€)').fill(expense.amount);
  await sheet.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: expense.category }).click();
  return sheet;
}

test('deslizar una recurrente y eliminarla solo este mes', async ({ page }) => {
  await page.goto('/mes');
  await group(page, 'Suscripciones').click();
  await expect(row(page, 'Gym')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Eliminar' })).toHaveCount(0); // oculto hasta deslizar
  await swipeLeft(page, 'Gym');
  await page.getByRole('button', { name: 'Eliminar' }).click();
  const deleted = saved(page);
  await page.getByRole('dialog', { name: '¿Eliminar Gym?' }).getByRole('button', { name: 'Solo este mes' }).click();
  await deleted;
  await expect(page.getByText('Gym eliminada.')).toBeVisible();
  await expect(row(page, 'Gym')).toHaveCount(0);

  await page.reload();
  await expect(group(page, 'Piso')).toBeVisible();
  // Gym era la única suscripción: sin ella, el grupo tampoco está.
  await expect(group(page, 'Suscripciones')).toHaveCount(0);
});

test('eliminar un gasto puntual y deshacerlo', async ({ page }) => {
  await page.goto('/mes');
  await group(page, 'Piso').click();
  const sheet = await fillExpense(page, { name: 'Bombillas', amount: '12,00', category: 'Piso' });
  await sheet.getByRole('button', { name: 'Añadir', exact: true }).click();
  await expect(row(page, 'Bombillas')).toContainText('−12,00 €');

  await swipeLeft(page, 'Bombillas');
  const deleted = saved(page);
  await page.getByRole('button', { name: 'Eliminar' }).click();
  await deleted;
  await expect(row(page, 'Bombillas')).toHaveCount(0);
  const restored = saved(page);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await restored;
  await expect(row(page, 'Bombillas')).toContainText('−12,00 €');

  await page.reload();
  await group(page, 'Piso').click();
  await expect(row(page, 'Bombillas')).toContainText('−12,00 €');
});

test('una compra en 3 cuotas sale en el recibo que la cobra', async ({ page }) => {
  await page.goto('/mes');
  const month = (await page.getByRole('heading', { level: 1 }).innerText()).split(' ')[0];
  const sheet = await fillExpense(page, { name: 'Zapatillas', amount: '60,00', category: 'Otros' });
  await sheet.getByRole('combobox', { name: 'Cuenta' }).click();
  await page.getByRole('option', { name: 'Tarjeta BBVA' }).click();
  await sheet.getByRole('radio', { name: 'Fraccionar' }).click();
  await sheet.getByLabel('Número de cuotas').fill('3');
  await expect(sheet.getByText('3 cuotas de 20,00 €')).toBeVisible();
  // La fecha es hoy: según el día, el cobro cae en este mes o en el siguiente.
  const charge = await sheet.getByText(/^Se cobra el 5 \S+( \d{4})? · cuenta en \S+$/).innerText();
  const receipt = charge.endsWith(`cuenta en ${month}`) ? 'Tarjeta BBVA' : 'Próximo recibo';
  await sheet.getByRole('button', { name: 'Añadir', exact: true }).click();
  await expect(sheet).toBeHidden();

  await expect(group(page, receipt)).toContainText('20,00 €');
  await group(page, receipt).click();
  await expect(row(page, 'Zapatillas')).toContainText('Cuota 1 de 3');
  await expect(row(page, 'Zapatillas')).toContainText('20,00 €');
});

test('en Ajustes, la compra a cuotas está en «Cuotas» y no en «Recurrentes»', async ({ page }) => {
  await page.goto('/ajustes');
  const purchase = page.getByRole('link', { name: 'Ver Zapatillas en Mes' });
  await expect(row(page, 'Gym')).toBeVisible();
  await expect(purchase).toHaveCount(0);
  await page.getByRole('radio', { name: 'Cuotas' }).click();
  await expect(purchase).toBeVisible();
  await expect(row(page, 'Gym')).toHaveCount(0);
});

test.describe('a 1280 px, con ratón y teclado', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('pulsar la fila abre la hoja y «Eliminar» se alcanza con el teclado', async ({ page }) => {
    await page.goto('/mes');
    await group(page, 'Piso').click();
    await row(page, 'Alquiler').click();
    const sheet = page.getByRole('dialog', { name: 'Editar Alquiler' });
    await expect(sheet).toBeFocused();
    const remove = sheet.getByRole('button', { name: 'Eliminar' });
    // Nombre, importe, categoría, cuenta, Guardar y Eliminar.
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    await expect(remove).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: '¿Eliminar Alquiler?' });
    await expect(dialog).toBeVisible();
    // Mientras la hoja termina de salir, Radix aún le manda a ella el primer Escape.
    await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(row(page, 'Alquiler')).toBeFocused();
  });
});
