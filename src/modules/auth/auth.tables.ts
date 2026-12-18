import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Identity tables (DATABASE_DESIGN §3.1–3.2). Riders and staff are separate accounts with separate
// sessions and tokens (Q-02); nothing links a rider session to a staff route.

const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const at = () => timestamp({ withTimezone: true });
export type AccountStatus = 'active' | 'suspended' | 'deactivated';
const status = () => text().$type<AccountStatus>().notNull().default('active');

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text().notNull(),
    passwordHash: text().notNull(),
    emailVerifiedAt: at(),
    displayName: text().notNull(),
    username: text(),
    homeCity: text(),
    bio: text(),
    locale: text().$type<'en' | 'ne'>().notNull().default('en'),
    status: status(),
    statusReason: text(),
    passwordChangedAt: at(),
    createdAt: createdAt(),
    updatedAt: createdAt(),
  },
  (t) => [
    uniqueIndex('users_email_key').on(t.email),
    uniqueIndex('users_username_key').on(t.username),
    check('users_email_lower', sql`${t.email} = lower(${t.email})`),
    check('users_display_name_length', sql`char_length(${t.displayName}) between 2 and 60`),
    check('users_username_format', sql`${t.username} ~ '^[a-z0-9_]{3,30}$'`),
    check('users_home_city_length', sql`char_length(${t.homeCity}) <= 80`),
    check('users_bio_length', sql`char_length(${t.bio}) <= 500`),
    check('users_locale', sql`${t.locale} in ('en', 'ne')`),
    check('users_status', sql`${t.status} in ('active', 'suspended', 'deactivated')`),
  ],
);

export const riderSessions = pgTable(
  'rider_sessions',
  {
    // SHA-256 of the cookie token: a database leak reveals no usable session (TD-06).
    id: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastSeenAt: createdAt(),
    idleExpiresAt: at().notNull(),
    absoluteExpiresAt: at().notNull(),
    // Re-authentication for sensitive actions (SECURITY_ARCHITECTURE §2.5).
    confirmedAt: at(),
    userAgent: text(),
    ipHmac: text(),
  },
  (t) => [index('rider_sessions_user_id_idx').on(t.userId)],
);

export const riderTokens = pgTable(
  'rider_tokens',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text().notNull(),
    tokenHash: text().notNull(),
    expiresAt: at().notNull(),
    usedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('rider_tokens_token_hash_key').on(t.tokenHash),
    index('rider_tokens_user_id_purpose_idx').on(t.userId, t.purpose),
    check('rider_tokens_purpose', sql`${t.purpose} in ('email_verify', 'password_reset')`),
  ],
);

// Sign-in history for both audiences. No FK: kept after account deletion until the retention period.
export const loginEvents = pgTable(
  'login_events',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    occurredAt: createdAt(),
    accountType: text().notNull(),
    accountId: uuid(),
    outcome: text().notNull(),
    ipHmac: text(),
    userAgent: text(),
  },
  (t) => [
    index('login_events_account_idx').on(t.accountType, t.accountId, t.occurredAt.desc()),
    check('login_events_account_type', sql`${t.accountType} in ('rider', 'staff')`),
    check(
      'login_events_outcome',
      sql`${t.outcome} in ('success', 'bad_credentials', 'account_inactive', 'mfa_success', 'mfa_failed', 'enrolment_required')`,
    ),
  ],
);

export const staffAccounts = pgTable(
  'staff_accounts',
  {
    id: id(),
    linkedUserId: uuid()
      .unique()
      .references(() => users.id, { onDelete: 'set null' }),
    email: text().notNull(),
    passwordHash: text().notNull(),
    name: text().notNull(),
    status: status(),
    statusReason: text(),
    // TOTP secret, AES-256-GCM encrypted with MFA_ENCRYPTION_KEY. Set at setup, trusted once enrolled_at is set.
    mfaSecretEnc: text(),
    mfaEnrolledAt: at(),
    // Last accepted TOTP time step: a code is never accepted twice (replay).
    mfaLastStep: bigint({ mode: 'number' }),
    passwordChangedAt: at(),
    createdAt: createdAt(),
    updatedAt: createdAt(),
  },
  (t) => [
    uniqueIndex('staff_accounts_email_key').on(t.email),
    check('staff_accounts_email_lower', sql`${t.email} = lower(${t.email})`),
    check('staff_accounts_name_length', sql`char_length(${t.name}) between 2 and 80`),
    check('staff_accounts_status', sql`${t.status} in ('active', 'suspended', 'deactivated')`),
  ],
);

export const staffSessions = pgTable(
  'staff_sessions',
  {
    id: text().primaryKey(),
    staffAccountId: uuid()
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastSeenAt: createdAt(),
    idleExpiresAt: at().notNull(),
    absoluteExpiresAt: at().notNull(),
    // Null until the second factor is checked; staff routes need it (Q-27: MFA required).
    mfaVerifiedAt: at(),
    confirmedAt: at(),
    userAgent: text(),
    ipHmac: text(),
    // `enrol`: created only from an enrolment link or an accepted invitation; accepted only by MFA set-up.
    purpose: text().notNull().default('sign_in'),
  },
  (t) => [
    index('staff_sessions_staff_account_id_idx').on(t.staffAccountId),
    check('staff_sessions_purpose', sql`${t.purpose} in ('sign_in', 'enrol')`),
    // An enrolment session can never carry the second factor (it is replaced when MFA is enabled).
    check('staff_sessions_enrol_unverified', sql`${t.purpose} = 'sign_in' or ${t.mfaVerifiedAt} is null`),
  ],
);

export const staffTokens = pgTable(
  'staff_tokens',
  {
    id: id(),
    staffAccountId: uuid()
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'cascade' }),
    purpose: text().notNull(),
    tokenHash: text().notNull(),
    expiresAt: at().notNull(),
    usedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('staff_tokens_token_hash_key').on(t.tokenHash),
    index('staff_tokens_staff_account_id_purpose_idx').on(t.staffAccountId, t.purpose),
    check('staff_tokens_purpose', sql`${t.purpose} in ('password_reset', 'mfa_enrol')`),
  ],
);

export const staffRecoveryCodes = pgTable(
  'staff_recovery_codes',
  {
    id: id(),
    staffAccountId: uuid()
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'cascade' }),
    codeHash: text().notNull(),
    usedAt: at(),
  },
  (t) => [
    uniqueIndex('staff_recovery_codes_code_hash_key').on(t.codeHash),
    index('staff_recovery_codes_staff_account_id_idx').on(t.staffAccountId),
  ],
);

export const roles = pgTable(
  'roles',
  {
    id: id(),
    slug: text().notNull(),
    name: text().notNull(),
    // Built-in roles (admin, moderator) cannot be deleted; admin cannot be edited.
    isSystem: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('roles_slug_key').on(t.slug),
    check('roles_slug_format', sql`${t.slug} ~ '^[a-z][a-z0-9_]{1,39}$'`),
  ],
);

// Keys come from the code registry (src/common/authz/permissions.ts) and are validated by the service.
// `admin` has no rows here: it is checked in code as "every permission".
export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionKey: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })],
);

export const staffAccountRoles = pgTable(
  'staff_account_roles',
  {
    staffAccountId: uuid()
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'cascade' }),
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
  },
  (t) => [
    primaryKey({ columns: [t.staffAccountId, t.roleId] }),
    index('staff_account_roles_role_id_idx').on(t.roleId),
  ],
);

export const staffInvitations = pgTable(
  'staff_invitations',
  {
    id: id(),
    email: text().notNull(),
    name: text().notNull(),
    tokenHash: text().notNull(),
    invitedByStaffId: uuid()
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'restrict' }),
    expiresAt: at().notNull(),
    acceptedAt: at(),
    revokedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('staff_invitations_token_hash_key').on(t.tokenHash),
    // One open invitation per email.
    uniqueIndex('staff_invitations_open_email_key')
      .on(t.email)
      .where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
    check('staff_invitations_email_lower', sql`${t.email} = lower(${t.email})`),
    index('staff_invitations_invited_by_staff_id_idx').on(t.invitedByStaffId),
  ],
);

export const staffInvitationRoles = pgTable(
  'staff_invitation_roles',
  {
    invitationId: uuid()
      .notNull()
      .references(() => staffInvitations.id, { onDelete: 'cascade' }),
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.invitationId, t.roleId] })],
);
