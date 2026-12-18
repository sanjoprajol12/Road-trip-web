import { readEvidence } from '../verification/claims.routes.js';
import { and, eq, desc } from 'drizzle-orm';
import { z } from 'zod';
import type { ApiRegistry } from '../../http/api.js';
import type { AppContext } from '../../context.js';
import { NotFoundError } from '../../common/errors.js';
import { recordAudit } from '../../common/audit/audit.js';
import { users, loginEvents } from '../auth/auth.tables.js';
import { trips, members } from '../trips/trips.table.js';
import {
  serviceNotes,
  serviceFlags,
  inboxPreferences,
  reportPhotos,
  ridePreferences,
  flags,
  reports,
  notices,
} from '../community/community.table.js';
import { places, saved } from '../places/places.table.js';
import { claims, decisions } from '../verification/claims.table.js';
import { participants, events } from '../events/events.table.js';
import { deletionRequests as requests } from './privacy.table.js';
import { unseal } from '../settings/secrets.js';
import { seal } from '../settings/secrets.js';
import { settings } from '../settings/settings.table.js';
const tag = 'Privacy';
const path = '/api/v1/me/deletion-request';
const response = {
  description: 'Deletion request',
  schema: z.object({ data: z.object({ earliest: z.string().nullable() }) }).meta({ id: 'DeletionStatus' }),
};
const contact = z.strictObject({
  name: z.string().trim().min(1).max(100),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,32}$/),
});
const contacts = z.array(contact).max(5);
const emergency = '/api/v1/me/emergency-contacts';
const group = 'rider_emergency';
export function registerPrivacy(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  async function own(id: string) {
    const [row] = await db
      .select({ value: settings.value })
      .from(settings)
      .where(and(eq(settings.group, group), eq(settings.key, id)));
    return row ? contacts.parse(JSON.parse(unseal(ctx.mfaKey, group + ':' + id, String(row.value)))) : [];
  }
  const info = {
    description: 'Private contacts',
    schema: z.object({ data: contacts }).meta({ id: 'EmergencyContacts' }),
  };
  api.route({
    method: 'get',
    path: emergency,
    access: 'rider',
    tag,
    summary: 'Read your private contacts',
    response: info,
    handler: async ({ req }) => ({ data: await own(req.auth!.accountId) }),
  });
  api.route({
    method: 'put',
    path: emergency,
    access: 'rider-write',
    tag,
    summary: 'Update your private contacts',
    body: z.strictObject({ contacts }),
    response: info,
    handler: async ({ req, body }) => {
      const id = req.auth!.accountId;
      const value = seal(ctx.mfaKey, group + ':' + id, JSON.stringify(body.contacts));
      if (body.contacts.length)
        await db
          .insert(settings)
          .values({ group, key: id, value })
          .onConflictDoUpdate({
            target: [settings.group, settings.key],
            set: { value, updatedAt: new Date() },
          });
      else await db.delete(settings).where(and(eq(settings.group, group), eq(settings.key, id)));
      return { data: body.contacts };
    },
  });
  api.route({
    method: 'get',
    path,
    access: 'rider',
    tag,
    summary: 'Read your pending deletion request',
    response,
    handler: async ({ req }) => {
      const [row] = await db.select().from(requests).where(eq(requests.userId, req.auth!.accountId));
      return { data: { earliest: row?.earliest.toISOString() ?? null } };
    },
  });
  for (const method of ['post', 'delete'] as const) {
    api.route({
      method,
      path,
      access: 'rider',
      tag,
      recentPassword: true,
      summary:
        method === 'post'
          ? 'Request account deletion with a 30 day cooling-off period'
          : 'Withdraw a deletion request',
      response,
      handler: async ({ req }) =>
        db.transaction(async (tx) => {
          const userId = req.auth!.accountId;
          if (method === 'post')
            await tx
              .insert(requests)
              .values({ userId, earliest: new Date(Date.now() + 30 * 86400000) })
              .onConflictDoNothing();
          else await tx.delete(requests).where(eq(requests.userId, userId));
          await recordAudit(
            tx,
            {
              actor: { type: 'rider', id: userId },
              action: method === 'post' ? 'privacy.requested' : 'privacy.withdrawn',
              subject: { type: 'rider', id: userId },
            },
            ctx.ipSecret,
          );
          const [row] = await tx.select().from(requests).where(eq(requests.userId, userId));
          return { data: { earliest: row?.earliest.toISOString() ?? null } };
        }),
    });
  }
  api.route({
    method: 'post',
    path: '/api/v1/me/export',
    access: 'rider',
    tag,
    recentPassword: true,
    summary: 'Export your account data without credentials, staff identities or other riders’ private notes',
    response: { description: 'Personal data', schema: z.object({ data: z.record(z.string(), z.unknown()) }) },
    handler: async ({ req, res }) => {
      const id = req.auth!.accountId;
      res.set('Cache-Control', 'private, no-store');
      const [profile] = await db
        .select({
          displayName: users.displayName,
          username: users.username,
          email: users.email,
          homeCity: users.homeCity,
          bio: users.bio,
          locale: users.locale,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, id));
      if (!profile) throw new NotFoundError();
      const [
        tripPlans,
        membership,
        observations,
        serviceObservations,
        submittedServiceFlags,
        notificationPreferences,
        submittedFlags,
        routePreferences,
        ridePhotos,
        bookmarks,
        suggestions,
        applications,
        history,
        hosted,
        attendance,
        inbox,
        activity,
        emergencyContacts,
      ] = await Promise.all([
        db
          .select({ id: trips.id, name: trips.name, start: trips.start, end: trips.end, plan: trips.plan })
          .from(trips)
          .where(eq(trips.ownerId, id)),
        db
          .select({ tripId: members.tripId, role: members.role, privateNote: members.privateNote })
          .from(members)
          .where(eq(members.userId, id)),
        db.select().from(reports).where(eq(reports.authorId, id)),
        db.select().from(serviceNotes).where(eq(serviceNotes.authorId, id)),
        db
          .select({
            observationId: serviceFlags.observationId,
            kind: serviceFlags.kind,
            createdAt: serviceFlags.createdAt,
            resolvedAt: serviceFlags.resolvedAt,
          })
          .from(serviceFlags)
          .where(eq(serviceFlags.riderId, id)),
        db
          .select({ roadFlags: inboxPreferences.roadFlags, serviceFlags: inboxPreferences.serviceFlags })
          .from(inboxPreferences)
          .where(eq(inboxPreferences.userId, id)),
        db
          .select({
            reportId: flags.reportId,
            kind: flags.kind,
            createdAt: flags.createdAt,
            resolvedAt: flags.resolvedAt,
          })
          .from(flags)
          .where(eq(flags.riderId, id)),
        db
          .select({ preferences: ridePreferences.preferences })
          .from(ridePreferences)
          .where(eq(ridePreferences.userId, id)),
        db
          .select({
            id: reportPhotos.id,
            reportId: reportPhotos.reportId,
            alt: reportPhotos.alt,
            credit: reportPhotos.credit,
          })
          .from(reportPhotos)
          .innerJoin(reports, eq(reports.id, reportPhotos.reportId))
          .where(eq(reports.authorId, id)),
        db.select().from(saved).where(eq(saved.userId, id)),
        db.select().from(places).where(eq(places.authorId, id)),
        db.select().from(claims).where(eq(claims.userId, id)),
        db
          .select({
            claimId: decisions.claimId,
            status: decisions.status,
            reason: decisions.reason,
            createdAt: decisions.createdAt,
          })
          .from(decisions)
          .innerJoin(claims, eq(claims.id, decisions.claimId))
          .where(eq(claims.userId, id)),
        db.select().from(events).where(eq(events.hostId, id)),
        db.select().from(participants).where(eq(participants.userId, id)),
        db.select().from(notices).where(eq(notices.userId, id)),
        db
          .select({
            occurredAt: loginEvents.occurredAt,
            outcome: loginEvents.outcome,
            userAgent: loginEvents.userAgent,
          })
          .from(loginEvents)
          .where(and(eq(loginEvents.accountType, 'rider'), eq(loginEvents.accountId, id)))
          .orderBy(desc(loginEvents.occurredAt)),
        own(id),
      ]);
      await recordAudit(
        db,
        { actor: { type: 'rider', id }, action: 'privacy.exported', subject: { type: 'rider', id } },
        ctx.ipSecret,
      );
      return {
        data: {
          exportedAt: new Date().toISOString(),
          profile,
          tripPlans,
          membership,
          observations,
          serviceObservations,
          submittedServiceFlags,
          notificationPreferences,
          submittedFlags,
          routePreferences,
          ridePhotos,
          bookmarks,
          suggestions,
          applications: applications.map((v) => ({ ...v, evidence: readEvidence(ctx, v.id, v.evidence) })),
          history,
          hosted,
          attendance,
          inbox,
          activity,
          emergencyContacts,
        },
      };
    },
  });
}
