// A small job queue in Postgres. A task that was running when a service stopped is marked failed, never silently rerun.
export const enqueue = (t, lane, kind, payload = {}, dedupe = null) => t.one(`insert into app.work_queue (lane, kind, payload, dedupe) values ($1, $2, $3, $4)
  on conflict (lane, kind, dedupe) where status = 'queued' and dedupe is not null do update set payload = excluded.payload returning id`, [lane, kind, JSON.stringify(payload), dedupe]).then((r) => r.id);

export async function serve(db, lane, handlers, { every = 1500, onStuck, signal } = {}) {
  const stuck = await db.q(`update app.work_queue set status = 'failed', error = 'The service restarted during this task. Start it again.', finished_at = now() where lane = $1 and status = 'running' returning *`, [lane]);
  for (const s of stuck) await onStuck?.(s);
  while (!signal?.aborted) {
    let task = null;
    try {
      task = await db.one(`update app.work_queue set status = 'running', started_at = now() where id = (
        select id from app.work_queue where lane = $1 and status = 'queued' order by id for update skip locked limit 1) returning *`, [lane]);
      if (task) {
        const handler = handlers[task.kind];
        if (!handler) throw new Error(`Unknown task ${task.kind}`);
        await handler(task.payload, task);
        // Payloads can hold a one-time code or a pasted link, so they are not kept.
        await db.q(`update app.work_queue set status = 'done', finished_at = now(), payload = '{}' where id = $1`, [task.id]);
      }
    } catch (e) {
      console.error(`${lane} ${task?.kind || 'queue'}:`, e.message);
      if (task) await db.q(`update app.work_queue set status = 'failed', error = $2, finished_at = now(), payload = '{}' where id = $1`, [task.id, String(e.message).slice(0, 500)]).catch(() => {});
    }
    if (!task) await new Promise((r) => { const t = setTimeout(r, every); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
  }
}
export const setIntegration = (db, name, status, message = '', detail = null) => db.q(`update app.integrations set status = $2, message = $3, detail = coalesce($4, detail), checked_at = now() where name = $1`, [name, status, message, detail && JSON.stringify(detail)]);
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k).catch((e) => ({ error: e })); } }));
  return out;
}
