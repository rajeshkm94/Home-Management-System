import { defineConfig } from 'drizzle-kit';

// Core schema. Modules use scripts/db-generate.mjs <module>, which sets MODULE.
const mod = process.env.MODULE;
export default defineConfig({
  dialect: 'postgresql',
  schema: mod ? `./src/modules/${mod}/schema.ts` : './src/core/db/schema.ts',
  out: mod ? `./src/modules/${mod}/migrations` : './drizzle/core',
  dbCredentials: { url: process.env.HOMEHUB_DATABASE_URL ?? 'postgres://homehub:homehub@localhost:5432/homehub' },
});
