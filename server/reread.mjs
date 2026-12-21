// Reads every stored listing again with the current rules, after those rules improve. Fields the owner edited stay.
import { createDb } from './lib/db.mjs';
import { readListing } from './lib/extract.mjs';
const db = createDb();
let changed = 0;
for (const j of await db.q(`select * from app.jobs where length(description) > 0`)) {
  const read = Object.entries(readListing(j)).filter(([k, v]) => !j.owner_edited.includes(k) && !(k === 'work_mode' && v === 'unknown') && JSON.stringify(v) !== JSON.stringify(j[k]));
  if (!read.length) continue;
  await db.q(`update app.jobs set ${read.map(([k], i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [j.id, ...read.map(([, v]) => v)]);
  changed++;
}
console.log(`${changed} listings updated`);
await db.end();
