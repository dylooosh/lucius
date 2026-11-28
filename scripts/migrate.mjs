import { readFile } from 'node:fs/promises';
import pg from 'pg';
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
await client.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(74219021)');
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  if (!(await client.query("SELECT 1 FROM schema_migrations WHERE version='001'")).rows.length) {
    await client.query(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
    await client.query("INSERT INTO schema_migrations(version) VALUES('001')");
  }
  await client.query('COMMIT');
} catch(error) {await client.query('ROLLBACK');throw error;}
finally {await client.end();}
