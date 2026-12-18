import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../database/client.js';
import { settings } from './settings.table.js';

function isTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const optionalText = (length: number) => z.string().trim().min(1).max(length).nullable();

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const page = z.enum(['destinations', 'routes', 'places', 'events', 'library']);
const front = z.strictObject({
  images: z
    .partialRecord(
      z.enum([
        'logo',
        'banner',
        'account',
        'places',
        'events',
        'library',
        'destinationsCover',
        'routesCover',
        'placesCover',
        'eventsCover',
        'libraryCover',
      ]),
      z.uuid(),
    )
    .optional(),
  labels: z
    .partialRecord(
      z.enum([
        'eyebrow',
        'primary',
        'secondary',
        'menu',
        'signIn',
        'signUp',
        'account',
        'signOut',
        'destinations',
        'routes',
        'places',
        'events',
        'library',
        'explore',
        'placesTitle',
        'eventsTitle',
        'libraryTitle',
        'contact',
        'status',
        'forgot',
        'reset',
        'verify',
        'signInTitle',
        'signUpTitle',
      ]),
      z.string().trim().min(1).max(80),
    )
    .optional(),
  copy: z
    .partialRecord(
      z.enum([
        'places',
        'events',
        'library',
        'footer',
        'signUp',
        'destinationsIntro',
        'routesIntro',
        'placesIntro',
        'eventsIntro',
        'libraryIntro',
      ]),
      z.string().trim().min(1).max(360),
    )
    .optional(),
  links: z.partialRecord(z.enum(['primary', 'secondary', 'places', 'events', 'library']), page).optional(),
  hidden: z
    .array(
      z.enum([
        'status',
        'contact',
        'shortcuts',
        'primary',
        'secondary',
        'banner',
        'accountImage',
        'footer',
        'blocks',
        'placesCard',
        'eventsCard',
        'libraryCard',
      ]),
    )
    .max(12)
    .optional(),
  navigation: z
    .array(page)
    .max(5)
    .refine((v) => new Set(v).size === v.length)
    .optional(),
});
export const generalSettings = z.strictObject({
  front: front.optional(),
  appearance: z
    .strictObject({
      primary: color,
      secondary: color,
      navigation: color,
      footer: color,
      hero: color.optional(),
      button: color.optional(),
      alternate: color.optional(),
      background: color.optional(),
      surface: color.optional(),
      field: color.optional(),
      focus: color.optional(),
      text: color.optional(),
    })
    .optional(),
  name: z.string().trim().min(1).max(80),
  tagline: optionalText(160),
  description: optionalText(1000),
  contactEmail: z.email().max(254).nullable(),
  contactPhone: optionalText(40),
  address: optionalText(240),
  language: z.literal('en'),
  timeZone: z.string().trim().max(80).refine(isTimeZone, 'Choose a valid time zone.'),
  dateFormat: z.enum(['day-month-year', 'year-month-day']),
});

export const registrationSettings = z.strictObject({ open: z.boolean() });

export const defaultGeneral: z.infer<typeof generalSettings> = {
  name: 'My Ride Nepal',
  tagline: 'Plan better. Ride prepared.',
  description: 'Motorcycle travel planning and dated rider knowledge for Nepal.',
  contactEmail: null,
  contactPhone: null,
  address: null,
  language: 'en',
  timeZone: 'Asia/Kathmandu',
  dateFormat: 'day-month-year',
};

export const maintenanceSettings = z.strictObject({ enabled: z.boolean() });
const storedMaintenance = maintenanceSettings.extend({ revision: z.uuid() });
const defaults = {
  maintenance: { enabled: false, revision: '' },
  general: defaultGeneral,
  registration: { open: true },
};

export async function readSettings(db: Db, group: 'maintenance'): Promise<z.infer<typeof storedMaintenance>>;
export async function readSettings(db: Db, group: 'general'): Promise<z.infer<typeof generalSettings>>;
export async function readSettings(
  db: Db,
  group: 'registration',
): Promise<z.infer<typeof registrationSettings>>;
export async function readSettings(db: Db, group: keyof typeof defaults) {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.group, group), eq(settings.key, 'config')))
    .limit(1);
  if (!row) return defaults[group];
  if (group === 'maintenance') return storedMaintenance.parse(row.value);
  return group === 'general' ? generalSettings.parse(row.value) : registrationSettings.parse(row.value);
}

export async function saveSettings(
  db: Db,
  group: keyof typeof defaults,
  value:
    | z.infer<typeof maintenanceSettings>
    | z.infer<typeof generalSettings>
    | z.infer<typeof registrationSettings>,
  staffId: string,
) {
  const update = {
    value: group === 'maintenance' ? { ...value, revision: randomUUID() } : value,
    updatedByStaffId: staffId,
    updatedAt: new Date(),
  };
  await db
    .insert(settings)
    .values({ group, key: 'config', ...update })
    .onConflictDoUpdate({
      target: [settings.group, settings.key],
      set: update,
    });
}
