import { expect, it } from 'vitest';
import { isInstalledIos } from './platform';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

it.each([
  ['iPhone instalada', IPHONE, 5, true, true],
  ['iPad instalada (se presenta como Mac)', MAC, 5, true, true],
  ['iPhone en Safari', IPHONE, 5, false, false],
  ['Mac instalada', MAC, 0, true, false],
  ['Android instalada', ANDROID, 5, true, false],
])('%s', (_, userAgent, maxTouchPoints, standalone, expected) => {
  expect(isInstalledIos({ userAgent, maxTouchPoints, standalone })).toBe(expected);
});
