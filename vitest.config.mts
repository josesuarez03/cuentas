import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts', 'e2e/**/*.test.ts'],
    passWithNoTests: true,
    // Así el `next/headers.js` que usa `nextCookies` también se puede simular: las pruebas ven la cookie que escribe.
    server: { deps: { inline: [/better-auth\/dist\/integrations\/next-js/] } },
    testTimeout: 60_000,
    // PGlite arranca una base nueva por test; con carga (agentes en paralelo, CI) tarda más de 10 s.
    hookTimeout: 60_000,
  },
});
