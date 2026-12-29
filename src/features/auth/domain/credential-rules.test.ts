import { expect, it } from 'vitest';
import { maskEmail } from './credential-rules';

it.each([
  ['jose@gmail.com', 'jo…@gmail.com'],
  ['a@gmail.com', 'a…@gmail.com'],
])('enmascara %s', (email, masked) => expect(maskEmail(email)).toBe(masked));
