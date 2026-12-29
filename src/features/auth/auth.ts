import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { db } from '@/db';
import * as schema from '@/db/schema';
import { guardNewUser } from './auth-guard';
import { PASSWORD_MAX, PASSWORD_MIN } from './domain/credential-rules';

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
  }),
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID as string,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
    },
  },
  emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: PASSWORD_MIN, maxPasswordLength: PASSWORD_MAX },
  // Cierra solo el acceso por HTTP, que se saltaría los límites de server/actions.ts; `auth.api` sigue disponible.
  disabledPaths: [
    '/sign-in/email', '/sign-up/email', '/request-password-reset', '/reset-password', '/change-password', '/verify-password',
    '/delete-user', // también comprueba la contraseña si algún día se activa
  ],
  // Dos meses sin usar la app; al usarla se renueva como mucho una vez al día (`refreshSessionAction`).
  session: { expiresIn: 60 * 86_400, updateAge: 86_400 },
  databaseHooks: { user: { create: { before: guardNewUser } } },
  plugins: [nextCookies()],
});
