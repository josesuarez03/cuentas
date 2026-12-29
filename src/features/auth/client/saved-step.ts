import { LOGIN_NOTICE_KEY } from './login-notice';
import { PENDING_CODE_KEY } from './pending-code';

/**
 * Va en el HTML de /login, antes del contenido: el servidor pinta la portada porque no conoce lo guardado en el
 * dispositivo. Si hay algo, la página espera oculta hasta que `AuthScreen` abre su paso y llama a `showSavedStep`.
 */
export const SAVED_STEP_SCRIPT =
  `try{if(localStorage.getItem('${PENDING_CODE_KEY}')||sessionStorage.getItem('${LOGIN_NOTICE_KEY}'))document.documentElement.dataset.pasoGuardado=''}catch(e){}`;

export function showSavedStep(): void {
  delete document.documentElement.dataset.pasoGuardado;
}
