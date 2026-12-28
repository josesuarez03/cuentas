const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DAY = 24 * HOUR;

export const RESEND_MS = 60 * SECOND;
export const CODE_TTL_MS = 10 * 60 * SECOND;
const MAX_DEVICE_HOUR = 5;
const MAX_IP_HOUR = 10;
const MAX_UNKNOWN_DAY = 10;

/** Envíos previos: `lastSentAt` es del mismo dispositivo y email; `unknownLastDay`, del email desde dispositivos no conocidos. */
export interface CodeCounts { lastSentAt: Date | null; deviceLastHour: number; ipLastHour: number; unknownLastDay: number }

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Con un cupo agotado, `retryAt` es el peor caso (la ventana entera): puede quedar hueco antes. */
export function canSendCode(c: CodeCounts, knownDevice: boolean, now: Date): { ok: true } | { ok: false; retryAt: Date } {
  const t = now.getTime();
  const waits: number[] = [];
  if (c.lastSentAt) waits.push(c.lastSentAt.getTime() + RESEND_MS);
  if (c.deviceLastHour >= MAX_DEVICE_HOUR || c.ipLastHour >= MAX_IP_HOUR) waits.push(t + HOUR);
  if (!knownDevice && c.unknownLastDay >= MAX_UNKNOWN_DAY) waits.push(t + DAY);
  const retryAt = Math.max(t, ...waits);
  return retryAt > t ? { ok: false, retryAt: new Date(retryAt) } : { ok: true };
}
