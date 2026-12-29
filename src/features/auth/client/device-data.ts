import { cachesToDelete } from '@/sw/policy';
import { clearLoginNotice } from './login-notice';
import { forgetRefresh } from './session-refresh';

/**
 * Al salir y antes de entrar: borra lo que dejó en el dispositivo quien lo usó antes. Las copias para usar sin conexión
 * se guardan por dirección, no por persona. La caché estática y la precache de Serwist no son datos de nadie y se quedan.
 * Nunca lanza: un fallo aquí no puede impedir entrar ni salir.
 */
export async function clearDeviceData(): Promise<void> {
  forgetRefresh(); // la próxima sesión se renueva, y su dispositivo queda recordado, nada más entrar
  clearLoginNotice();
  try {
    if (typeof caches === 'undefined') return;
    const names = await caches.keys();
    await Promise.all(cachesToDelete(names).map((name) => caches.delete(name)));
  } catch {
    // Sin Cache Storage utilizable: seguimos.
  }
}
