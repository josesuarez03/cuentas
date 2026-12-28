import * as z from 'zod';
import { normalizeEmail } from './code-rules';

const email = z.string().transform(normalizeEmail);
const mode = z.enum(['signup', 'reset']);

// Solo la forma de los datos: el código, la contraseña y el nombre se miran después de la lista de emails.
export const requestCodeSchema = z.object({ mode, email });
export const completeCodeSchema = z.object({
  mode,
  email,
  name: z.string().trim().optional(),
  code: z.string().transform((c) => c.replace(/\s/g, '')), // pegado puede venir como «481 902»
  password: z.string(),
});
export const loginSchema = z.object({ email, password: z.string() });
