// Runs once before the services start: creates the per-service database roles, applies new migrations, sets grants.
import fs from 'node:fs';
import path from 'node:path';
import { createDb, readSecret } from './lib/db.mjs';

export const ROLES = ['web', 'worker', 'delivery', 'backup'];

export async function migrate(db, { dir, passwords }) {
  for (const role of ROLES) {
    const pw = passwords[role];
    if (!pw || !/^[\w-]{20,}$/.test(pw)) throw new Error(`Missing or weak database password for ${role}`);
    const exists = await db.one('select 1 from pg_roles where rolname = $1', [`waypoint_${role}`]);
    await db.q(`${exists ? 'alter' : 'create'} role waypoint_${role} login password '${pw}'`);
  }
  await db.q('create table if not exists public.schema_migrations (name text primary key, at timestamptz not null default now())');
  const done = new Set((await db.q('select name from public.schema_migrations')).map((r) => r.name));
  const applied = [];
  for (const name of fs.readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort()) {
    if (done.has(name)) continue;
    await db.tx(async (t) => {
      await t.q(fs.readFileSync(path.join(dir, name), 'utf8'));
      await t.q('insert into public.schema_migrations (name) values ($1)', [name]);
    });
    applied.push(name);
  }
  await db.q(fs.readFileSync(path.join(dir, 'grants.sql'), 'utf8'));
  return applied;
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) {
  const env = process.env;
  const db = createDb({ ...env, DB_USER: env.DB_USER || 'postgres' });
  const passwords = Object.fromEntries(ROLES.map((r) => [r, readSecret(`${env.SECRETS_DIR || '/run/waypoint'}/db-${r}`)]));
  const applied = await migrate(db, { dir: new URL('../db', import.meta.url).pathname, passwords });
  console.log(applied.length ? `applied ${applied.join(', ')}` : 'database is up to date');
  await db.end();
}
