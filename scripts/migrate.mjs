import { readFile,readdir } from 'node:fs/promises';
import pg from 'pg';
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
await client.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(74219021)');
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const directory=new URL('../migrations/',import.meta.url);
  for(const file of (await readdir(directory)).filter(f=>/^\d{3}_[a-z_]+\.sql$/.test(f)).sort()){
    const version=file.slice(0,3);
    if((await client.query('SELECT 1 FROM schema_migrations WHERE version=$1',[version])).rows.length)continue;
    await client.query(await readFile(new URL(file,directory),'utf8'));
    await client.query('INSERT INTO schema_migrations(version) VALUES($1)',[version]);
  }
  await client.query('COMMIT');
} catch(error) {await client.query('ROLLBACK');throw error;}
finally {await client.end();}
