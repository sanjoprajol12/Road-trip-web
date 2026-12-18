import { expect, it } from 'vitest';
import { nearestKm } from '../src/modules/places/places.routes.js';
it('measures to a segment interior without bridging gaps between recordings', () => {
  expect(
    nearestKm(85, 27, [
      [
        [84, 27],
        [86, 27],
      ],
    ]),
  ).toBe(0);
  expect(
    nearestKm(85, 27, [
      [
        [83, 27],
        [84, 27],
      ],
      [
        [86, 27],
        [87, 27],
      ],
    ]),
  ).toBeGreaterThan(90);
});
