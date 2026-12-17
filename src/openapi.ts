import { writeFileSync } from 'node:fs';
import { DEFAULT_AUTH_LIMITS } from './context.js';
import { createDatabase } from './database/client.js';
import { noBreachCheck } from './modules/auth/password.js';
import { buildOpenApi } from './modules/docs/openapi.js';
import { buildApi } from './routes.js';

// `npm run openapi`: writes openapi.json (committed). CI regenerates it and fails if it differs.
// Nothing below connects or sends: building the document runs no handler.
const document = buildOpenApi(
  buildApi({
    database: createDatabase('postgres://unused@127.0.0.1:1/unused'),
    ipSecret: 'unused',
    mfaKey: 'unused',
    appUrl: 'http://unused',
    adminUrl: 'http://unused',
    secureCookies: true,
    sendMail: async () => {},
    breachCheck: noBreachCheck,
    limits: DEFAULT_AUTH_LIMITS,
    riderEmailVerification: 'required',
  }),
);
writeFileSync('openapi.json', JSON.stringify(document, null, 2) + '\n');
console.log('openapi.json written');
