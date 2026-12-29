import { LOGIN_NOTICE_KEY } from './login-notice';
import { PENDING_CODE_KEY } from './pending-code';

/**
 * Va en el HTML de /login, antes del contenido: el servidor pinta la portada porque no conoce lo guardado en el
 * dispositivo. Si hay algo, la cuenta y el botón esperan ocultos hasta que `AuthScreen` abre su paso y llama a
 * `showSavedStep`. Si la app no llega a cargar, salen solos a los 4 s.
 */
export const SAVED_STEP_SCRIPT =
  `try{if(localStorage.getItem('${PENDING_CODE_KEY}')||sessionStorage.getItem('${LOGIN_NOTICE_KEY}')){var d=document.documentElement.dataset;d.pasoGuardado='';setTimeout(function(){delete d.pasoGuardado},4000)}}catch(e){}`;

export function showSavedStep(): void {
  delete document.documentElement.dataset.pasoGuardado;
}
