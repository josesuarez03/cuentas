import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { expect } from '@playwright/test';

// Buzón de pruebas: hace de Resend (`RESEND_BASE_URL` en e2e.env) y guarda en memoria lo que envía la app.
const PORT = 3101;
const MAILBOX_URL = `http://localhost:${PORT}/emails`;

type Email = { to: string; subject: string; text: string };

/** Lo arranca la global-setup; las pruebas corren en otro proceso y leen por HTTP. Devuelve cómo pararlo. */
export async function startMailbox(): Promise<() => Promise<void>> {
  const emails: Email[] = [];
  const server = createServer(async (req, res) => {
    if (req.url !== '/emails') {
      res.writeHead(404).end();
      return;
    }
    if (req.method === 'POST') emails.push(JSON.parse(await text(req)));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.method === 'POST' ? { id: `e2e-${emails.length}` } : emails));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); // p. ej. el puerto ocupado
    server.listen(PORT, 'localhost', resolve);
  });
  return () => new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

async function emailsTo(to: string): Promise<Email[]> {
  const emails: Email[] = await (await fetch(MAILBOX_URL)).json();
  return emails.filter((email) => email.to === to);
}

/** Hace `request` y devuelve el código del correo que llega después: uno anterior no cuenta. */
export async function codeSentTo(to: string, request: () => Promise<void>): Promise<string> {
  const before = (await emailsTo(to)).length;
  await request();
  await expect.poll(async () => (await emailsTo(to)).length, { message: `correo para ${to}` }).toBe(before + 1);
  const { subject } = (await emailsTo(to))[before];
  expect(subject).toMatch(/^Tu código de Kuadrix: \d{6}$/);
  return subject.slice(-6);
}
