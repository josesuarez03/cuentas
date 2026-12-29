import type { QueryClient } from '@tanstack/react-query';
import { authClient } from '@/features/auth/auth-client';
import { clearDeviceData } from '@/features/auth/client/device-data';

// Cierra sesión y borra de este dispositivo los datos guardados para usar sin conexión.
export async function signOutAndClear(queryClient: QueryClient): Promise<{ ok: boolean }> {
  try {
    const { error } = await authClient.signOut();
    if (error) return { ok: false };
  } catch {
    return { ok: false };
  }
  await clearDeviceData();
  queryClient.clear();
  window.location.replace('/login');
  return { ok: true };
}
