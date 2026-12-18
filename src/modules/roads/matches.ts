import { z } from 'zod';
import { interest, seasonTag, summary } from './roads.js';

export const preferences = z
  .strictObject({
    season: seasonTag.optional(),
    interest: interest.optional(),
    start: z.string().trim().min(1).max(120).optional(),
    experience: z.enum(['easy', 'moderate', 'demanding']),
    days: z.coerce.number().int().min(1).max(60),
    hours: z.coerce.number().min(0.5).max(12),
    km: z.coerce.number().positive().max(100000),
    surface: z.string().trim().min(1).max(80).optional(),
    fuelBudget: z.coerce.number().positive().max(100000000).optional(),
    price: z.coerce.number().positive().max(10000).optional(),
    efficiency: z.coerce.number().positive().max(300).optional(),
  })
  .refine((x) => [x.price, x.efficiency, x.fuelBudget].filter((v) => v !== undefined).length % 3 === 0);
const candidate = summary.extend({
  origin: z.string(),
  surfaces: z.array(z.string()),
  reported: z.string().nullable(),
  hazard: z.boolean(),
  covered: z.number(),
});
export const matches = z
  .object({
    version: z.string(),
    data: z.array(
      summary.extend({
        origin: z.string(),
        surfaces: z.array(z.string()),
        reported: z.string().nullable(),
        covered: z.number(),
        score: z.number(),
        fuel: z.number().nullable(),
        surfaceMatch: z.boolean().nullable(),
      }),
    ),
  })
  .meta({ id: 'RouteMatches' });
const weight = z.number().int().min(0).max(100);
export const weights = z
  .strictObject({
    time: weight,
    distance: weight,
    surface: weight,
    coverage: weight,
    budget: weight,
    interest: weight,
  })
  .refine((w) => Object.values(w).reduce((n, x) => n + x, 0) === 100);
export const ranking = z
  .strictObject({ version: z.number().int().positive(), weights })
  .meta({ id: 'RankingRules' });
export const defaults = {
  version: 1,
  weights: { time: 20, distance: 15, surface: 15, coverage: 25, budget: 15, interest: 10 },
};
const levels = ['easy', 'moderate', 'demanding'];
export function rank(
  rows: unknown,
  p: z.infer<typeof preferences>,
  config: z.infer<typeof ranking> = defaults,
) {
  const rules = config.weights;
  const minutes = p.days * p.hours * 60;
  const data = z
    .array(candidate)
    .parse(rows)
    .flatMap((r) => {
      if (
        !r.published ||
        r.restricted ||
        (p.season && !r.seasons.includes(p.season)) ||
        r.hazard ||
        levels.indexOf(r.difficulty) > levels.indexOf(p.experience) ||
        r.km > p.km ||
        r.minutes === null ||
        r.minutes > minutes
      )
        return [];
      if (p.start && r.origin.toLowerCase() !== p.start.toLowerCase()) return [];
      const fuel = p.price && p.efficiency ? (r.km * p.price) / p.efficiency : null;
      if (fuel !== null && p.fuelBudget && fuel > p.fuelBudget) return [];
      const surfaceMatch = p.surface
        ? r.surfaces.some((s) => s.toLowerCase().includes(p.surface!.toLowerCase()))
        : null;
      const score = Math.round(
        rules.interest * (p.interest ? Number(r.interests.includes(p.interest)) : 0.5) +
          rules.time * (1 - r.minutes / minutes) +
          rules.distance * (1 - r.km / p.km) +
          rules.coverage * r.covered +
          rules.surface * (surfaceMatch === null ? 0.5 : Number(surfaceMatch)) +
          rules.budget * (fuel !== null && p.fuelBudget ? 1 - fuel / p.fuelBudget : 0.5),
      );
      return [{ ...r, score, surfaceMatch, fuel: fuel === null ? null : Number(fuel.toFixed(2)) }];
    })
    .sort((a, b) => b.score - a.score || a.km - b.km || a.id.localeCompare(b.id))
    .slice(0, 10);
  return matches.parse({ version: String(config.version), data });
}
