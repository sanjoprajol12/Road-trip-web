import { it, expect } from 'vitest';
import { rank, preferences } from '../src/modules/roads/matches.js';
const p = preferences.parse({
  days: 1,
  hours: 4,
  km: 200,
  experience: 'easy',
  price: 150,
  efficiency: 30,
  fuelBudget: 500,
});
const row = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'A',
  slug: 'a',
  difficulty: 'easy',
  season: null,
  version: 1,
  km: 100,
  minutes: 180,
  published: true,
  origin: 'A',
  surfaces: [],
  reported: null,
  covered: 0,
  hazard: false,
};
it('filters hazards, missing times and hard limits before ranking', () => {
  expect(rank([], p).data).toEqual([]);
  expect(
    rank(
      [
        row,
        { ...row, hazard: true },
        { ...row, published: false },
        { ...row, minutes: null },
        { ...row, minutes: 241 },
        { ...row, km: 101 },
        { ...row, difficulty: 'demanding' },
      ],
      p,
    ).data,
  ).toMatchObject([{ fuel: 500 }]);
  expect(preferences.safeParse({ ...p, price: undefined }).success).toBe(false);
});
it('prefers recent coverage and resolves equal scores consistently', () => {
  const other = { ...row, id: '00000000-0000-4000-8000-000000000002' };
  expect(rank([other, row], p)).toEqual(rank([row, other], p));
  expect(rank([row, { ...other, covered: 1 }], p).data[0]?.id).toBe(other.id);
});

it('applies interests after enforcing restrictions and explicit seasonal coverage', () => {
  const match = { ...row, interests: ['nature'], seasons: ['winter'] };
  const rival = { ...row, id: '00000000-0000-4000-8000-000000000002', seasons: ['winter'] };
  const result = rank([rival, match, { ...match, restricted: true }, row], {
    ...p,
    interest: 'nature',
    season: 'winter',
  });
  expect(result.data.map((x) => x.id)).toEqual([match.id, rival.id]);
  expect(result.data[0]!.score).toBeGreaterThan(result.data[1]!.score);
});
