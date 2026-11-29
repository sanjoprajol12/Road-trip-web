import { writeFileSync } from 'node:fs';
import { createDatabase } from './database/client.js';
import { buildOpenApi } from './modules/docs/openapi.js';
import { buildApi } from './routes.js';

// `npm run openapi`: writes openapi.json (committed). CI regenerates it and fails if it differs.
// The pool below never connects: building the document runs no handler.
const document = buildOpenApi(buildApi(createDatabase('postgres://unused@127.0.0.1:1/unused')));
writeFileSync('openapi.json', JSON.stringify(document, null, 2) + '\n');
console.log('openapi.json written');
