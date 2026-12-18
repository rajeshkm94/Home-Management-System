// Writes docs/openapi.json (source for the Flutter typed client). Needs no database.
import { writeFileSync } from 'node:fs';
import { buildApp } from '../src/core/app.js';
import { loadConfig } from '../src/core/config.js';
import { connectPglite } from '../src/core/db/client.js';

const config = loadConfig({ ...process.env, HOMEHUB_ENV: 'test', HOMEHUB_LOAD_TEMPLATE_MODULES: 'true' });
const app = await buildApp({ config, dbHandle: await connectPglite(), logger: false });
await app.ready();
writeFileSync(new URL('../../../docs/openapi.json', import.meta.url), JSON.stringify(app.swagger(), null, 2));
console.log('wrote docs/openapi.json');
process.exit(0);
