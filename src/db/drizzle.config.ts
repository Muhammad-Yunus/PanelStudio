import { defineConfig } from 'drizzle-kit';

const host = process.env.DB_HOST || '';
const port = Number(process.env.DB_PORT || 5432);
const database = process.env.DB_NAME || 'postgres';
const user = process.env.DB_USER || '';
const password = process.env.DB_PASSWORD || '';
const ssl = process.env.DB_SSL !== 'false' ? { rejectUnauthorized: false } : false;

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    host,
    port,
    database,
    user,
    password,
    ssl,
  },
});
