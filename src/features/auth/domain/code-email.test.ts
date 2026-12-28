import { expect, it } from 'vitest';
import { codeEmail } from './code-email';

it('lleva el código en el asunto y en el texto, con su caducidad y el aviso', () => {
  const msg = codeEmail('481902');
  expect(msg.subject).toBe('Tu código de Kuadrix: 481902');
  for (const body of [msg.text, msg.html]) {
    expect(body).toContain('481902');
    expect(body).toContain('10 minutos');
    expect(body).toContain('Si no lo has pedido, ignora este correo.');
  }
});
