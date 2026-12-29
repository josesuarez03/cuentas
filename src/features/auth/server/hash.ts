import { createHmac } from 'node:crypto';

export interface Client { deviceId: string; ip: string }

export function keyed(kind: 'device' | 'ip' | 'code', value: string): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('Falta BETTER_AUTH_SECRET');
  return createHmac('sha256', secret).update(`${kind}:${value}`).digest('hex');
}
