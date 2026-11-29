import { parseArgs } from 'node:util';
import { loadEnv } from '../config/env.js';
import { createDatabase } from '../database/client.js';
import { enrolmentUrl } from '../modules/auth/enrolment.js';
import { createStaffAccount, issueStaffEnrolmentLink, resetStaffMfa } from '../modules/admin/console.js';

// npm run staff -- create --email a@b.c --name "Name" --role admin     (password read from STAFF_PASSWORD or stdin)
// npm run staff -- enrolment-link --email a@b.c                      (a new one-time MFA set-up link)
// npm run staff -- reset-mfa --email a@b.c
// Links are printed to this terminal only (15 minutes, single use); never paste them into chat or tickets.
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', multiple: true } },
});

async function readPassword() {
  if (process.env.STAFF_PASSWORD) return process.env.STAFF_PASSWORD;
  process.stderr.write('Password (12–128 characters), then Enter: ');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

const env = loadEnv();
const printLink = (token: string) =>
  console.log(`MFA set-up link (15 minutes, works once):\n${enrolmentUrl(env.ADMIN_URL, token)}`);
const { db, pool } = createDatabase(env.DATABASE_URL);
try {
  if (!values.email) throw new Error('--email is required');
  if (positionals[0] === 'create') {
    if (!values.name) throw new Error('--name is required');
    const a = await createStaffAccount(
      db,
      {
        email: values.email,
        name: values.name,
        password: await readPassword(),
        roleSlugs: values.role ?? [],
      },
      env.IP_HMAC_SECRET,
    );
    console.log(`staff account created: ${a.email} (${a.id})`);
    printLink(await issueStaffEnrolmentLink(db, a.email, env.IP_HMAC_SECRET));
  } else if (positionals[0] === 'enrolment-link') {
    printLink(await issueStaffEnrolmentLink(db, values.email, env.IP_HMAC_SECRET));
  } else if (positionals[0] === 'reset-mfa') {
    const token = await resetStaffMfa(db, values.email, env.IP_HMAC_SECRET);
    console.log('authenticator cleared and sessions ended');
    if (token) printLink(token);
    else console.log('the account is not active, so no set-up link was issued');
  } else {
    throw new Error('usage: staff create|enrolment-link|reset-mfa --email … [--name … --role admin]');
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
