import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { CARLA } from './support/fixtures';
import { codeSentTo } from './support/mailbox';
import { SESSION_COOKIE } from './support/session';

const DAY_S = 86_400;

/** De la portada a Entrar. Con el teclado: tras un toque, el formulario ignora otros durante 400 ms. */
const openForm = (page: Page) => page.getByRole('button', { name: 'Iniciar sesión' }).press('Enter');

async function login(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

async function requestSignupCode(page: Page, email: string): Promise<string> {
  await page.goto('/login');
  await openForm(page);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await page.getByLabel('Nombre').fill('Bea');
  await page.getByLabel('Apellido').fill('Prueba');
  await page.getByLabel('Email').fill(email);
  return codeSentTo(email, () => page.getByRole('button', { name: 'Continuar' }).click());
}

async function confirmCode(page: Page, code: string, password: string) {
  await page.getByLabel('Código').fill(code);
  await page.getByLabel('Contraseña nueva').fill(password);
  await page.getByRole('button', { name: 'Confirmar' }).click();
}

async function signOut(page: Page) {
  await page.goto('/ajustes');
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL('/login');
}

async function expectSessionLasts60Days(context: BrowserContext) {
  const cookie = (await context.cookies()).find((c) => c.name === SESSION_COOKIE);
  const days = (cookie!.expires - Date.now() / 1000) / DAY_S;
  expect(days).toBeGreaterThan(59.9);
  expect(days).toBeLessThanOrEqual(60);
}

// Los límites son los de producción: 60 s entre códigos por dispositivo y email, y 10 por hora en total, porque aquí
// todas las pruebas comparten IP. Cada prueba es un dispositivo nuevo y pide un solo código (4 en este archivo).
// Bea no llega a rellenar sus datos: al entrar, la app la lleva siempre a «Primer uso».
test.describe('Bea, sin cuenta al empezar', () => {
  test.describe.configure({ mode: 'serial' });
  const BEA = 'bea@e2e.kuadrix.test';
  const FIRST = 'primera-clave-e2e';
  const SECOND = 'segunda-clave-e2e';

  test('crea cuenta con código, sale y entra con contraseña en el destino pendiente', async ({ page, context }) => {
    const code = await requestSignupCode(page, BEA);
    await confirmCode(page, code, FIRST);
    await expect(page).toHaveURL('/primer-uso');

    await signOut(page);
    await page.goto('/login?next=%2Fajustes');
    await openForm(page);
    await login(page, BEA, FIRST);
    await expect(page).toHaveURL('/ajustes');
    await expect(page.getByText(BEA)).toBeVisible();
    await expectSessionLasts60Days(context);
  });

  test('olvida la contraseña, pone otra y la vieja ya no vale', async ({ page }) => {
    await page.goto('/login');
    await openForm(page);
    await page.getByRole('button', { name: 'He olvidado mi contraseña' }).click();
    await page.getByLabel('Email').fill(BEA);
    const code = await codeSentTo(BEA, () => page.getByRole('button', { name: 'Continuar' }).click());
    await confirmCode(page, code, SECOND);
    await expect(page).toHaveURL('/primer-uso');

    await signOut(page);
    await openForm(page);
    await login(page, BEA, FIRST);
    await expect(page.getByText('El email o la contraseña no son correctos.')).toBeVisible();
    await login(page, BEA, SECOND);
    await expect(page).toHaveURL('/primer-uso');
  });

  test('recargar en el paso del código lo conserva y se puede terminar', async ({ page }) => {
    const code = await requestSignupCode(page, BEA);
    await expect(page.getByRole('heading', { name: 'Revisa tu correo' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Revisa tu correo' })).toBeVisible();
    await confirmCode(page, code, 'tercera-clave-e2e');
    await expect(page).toHaveURL('/primer-uso');
  });
});

// Con usuaria propia y no con Ana: poner la contraseña cierra todas sus sesiones, y la de Ana la usan otras pruebas.
test.describe('Carla, con sesión y sin contraseña', () => {
  test.use({ storageState: CARLA });

  async function expectHerEntries(page: Page) {
    await page.goto('/mes');
    await page.getByRole('button', { name: /^Piso/ }).click();
    await expect(page.getByRole('button', { name: 'Editar importe de Alquiler' })).toContainText('640,00');
  }

  test('la pone desde Ajustes y sus partidas siguen ahí', async ({ page, browser }) => {
    const email = 'carla@e2e.kuadrix.test';
    const password = 'clave-de-carla-e2e';
    await expectHerEntries(page);

    await page.goto('/ajustes');
    await expect(page.getByText('Contraseña: sin poner')).toBeVisible();
    const sections = await page.getByRole('heading', { level: 2 }).allTextContents();
    expect(sections.slice(-2)).toEqual(['Acceso', 'Sesión']);

    const code = await codeSentTo(email, () => page.getByRole('button', { name: 'Poner contraseña' }).click());
    await expect(page.getByRole('dialog', { name: 'Revisa tu correo' })).toBeVisible();
    await confirmCode(page, code, password);
    await expect(page.getByText('Contraseña: puesta')).toBeVisible();
    await expect(page).toHaveURL('/ajustes');
    await expectHerEntries(page);

    // En otro dispositivo, la contraseña abre la misma cuenta.
    const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const otherPage = await other.newPage();
    await otherPage.goto('/login');
    await openForm(otherPage);
    await login(otherPage, email, password);
    await expect(otherPage).toHaveURL('/inicio');
    await expectHerEntries(otherPage);
    await other.close();
  });
});
