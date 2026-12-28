import type { EmailMessage } from '@/features/notifications/domain/messages';

export function codeEmail(code: string): EmailMessage {
  const intro = 'Tu código para entrar en Kuadrix:';
  const expiry = 'Caduca en 10 minutos y solo sirve una vez.';
  const footer = 'Si no lo has pedido, ignora este correo.';
  return {
    subject: `Tu código de Kuadrix: ${code}`,
    text: [intro, code, expiry, '', footer].join('\n'),
    html: [
      `<p>${intro}</p>`,
      `<p style="font-size:28px;font-weight:600;letter-spacing:4px">${code}</p>`,
      `<p>${expiry}</p>`,
      `<p style="color:#666;font-size:13px">${footer}</p>`,
    ].join('\n'),
  };
}
