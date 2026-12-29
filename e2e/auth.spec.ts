import { expect, test } from '@playwright/test';
import { ANA, ANA_SALIR } from './support/fixtures';

test('sin sesión, el enlace de confirmar lleva al login con next', async ({ page }) => {
  await page.goto('/mes/2026-10?confirmar=e1');
  await expect(page).toHaveURL('/login?next=%2Fmes%2F2026-10%3Fconfirmar%3De1');
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
});

test('la portada enseña la cuenta; Entrar cabe entero, se abre sin conexión y «Volver» regresa', async ({ page, context }) => {
  await page.goto('/login');
  const ledger = page.getByText('Disponible para ahorrar');
  await expect(ledger).toBeVisible();
  await expect(page.getByRole('button', { name: 'Entrar con Google' })).toHaveCount(0);

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeFocused();
  await context.setOffline(false);
  await expect(page.getByText('Sin conexión')).toHaveCount(0);
  await expect(page).toHaveURL('/login');
  await expect(ledger).toBeHidden();
  await expect(page.getByRole('button', { name: 'Entrar con Google' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(844);

  await page.getByRole('button', { name: 'Volver' }).press('Enter'); // un toque tan seguido se ignora
  await expect(ledger).toBeVisible();
});

test('un doble toque en «Iniciar sesión» no pulsa el «Volver» que aparece debajo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 797 }); // iPhone con la app instalada
  await page.goto('/login');
  const box = (await page.getByRole('button', { name: 'Iniciar sesión' }).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + 8 };
  await page.mouse.dblclick(at.x, at.y);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.textContent, at)).toBe('Volver');
  await page.waitForTimeout(450);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
});

test('con un error de Google abre Entrar directamente', async ({ page }) => {
  await page.goto('/login?error=acceso');
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(page.getByText('Este email no tiene acceso.')).toBeVisible();
});

test('con un código pendiente, la portada no se ve ni antes de cargar la app', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kuadrix.codigo', JSON.stringify({
    mode: 'reset', email: 'ana@e2e.kuadrix.test', expiresAt: new Date(Date.now() + 300_000).toISOString(),
  })));
  let load!: () => void;
  const held = new Promise<void>((r) => { load = r; });
  await page.route('**/_next/static/**/*.js', async (route) => { await held; await route.continue(); });
  await page.goto('/login', { waitUntil: 'commit' });
  const open = page.getByText('Iniciar sesión');
  await expect(open).toHaveCount(1);
  await expect(open).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Kuadrix' })).toBeVisible();
  load();
  await expect(page.getByRole('heading', { name: 'Revisa tu correo' })).toBeVisible();
  await expect(open).toHaveCount(0);
});

test('si la app no llega a cargar con un código pendiente, la portada acaba saliendo', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kuadrix.codigo', '{}'));
  await page.route('**/_next/static/**/*.js', (route) => route.abort());
  await page.goto('/login', { waitUntil: 'commit' });
  const open = page.getByText('Iniciar sesión');
  await expect(open).toHaveCount(1);
  await expect(open).toBeHidden();
  await expect(open).toBeVisible({ timeout: 6_000 });
});

test('sin sesión, / va a /login en un salto', async ({ page }) => {
  const res = await page.goto('/');
  await expect(page).toHaveURL('/login');
  expect(res!.request().redirectedFrom()?.redirectedFrom() ?? null).toBeNull();
});

test.describe('con datos', () => {
  test.use({ storageState: ANA });
  test('/ va a /inicio en un salto', async ({ page }) => {
    const res = await page.goto('/');
    await expect(page).toHaveURL('/inicio');
    expect(res!.request().redirectedFrom()?.url()).toMatch(/:3100\/$/);
    expect(res!.request().redirectedFrom()?.redirectedFrom() ?? null).toBeNull();
  });
});

test.describe('cerrar sesión', () => {
  test.use({ storageState: ANA_SALIR });
  test('desde Ajustes va a /login y /inicio ya pide entrar', async ({ page }) => {
    await page.goto('/ajustes');
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL('/login');
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
    await page.goto('/inicio');
    await expect(page).toHaveURL('/login?next=%2Finicio');
  });
});
