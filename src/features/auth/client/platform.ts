export interface Platform { userAgent: string; maxTouchPoints: number; standalone: boolean }

/** iPadOS se presenta como un Mac, pero con pantalla táctil. */
export function isIos(env: Platform): boolean {
  return /iPhone|iPad|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.maxTouchPoints > 1);
}

export function isInstalledIos(env: Platform): boolean {
  return env.standalone && isIos(env);
}

export function currentPlatform(): Platform {
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone:
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true,
  };
}
