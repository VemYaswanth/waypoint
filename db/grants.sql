-- Applied after every migration. Each service signs in as its own role and can reach only what its job needs.
revoke all on schema public from public;
grant usage on schema app to waypoint_web, waypoint_worker, waypoint_delivery;
grant usage on schema delivery to waypoint_delivery;

grant select, insert, update, delete on all tables in schema app to waypoint_web;
grant usage on all sequences in schema app to waypoint_web, waypoint_worker, waypoint_delivery;

-- Worker: finds and compares openings. No mail, no approvals, no sessions, no owner record.
grant select, insert, update on app.jobs, app.job_sources, app.comparisons, app.usage_days to waypoint_worker;
grant select, insert on app.events to waypoint_worker;
grant select, update on app.searches, app.work_queue, app.integrations to waypoint_worker;
grant select on app.evidence, app.profiles, app.profile_evidence, app.countries, app.settings to waypoint_worker;
grant select, insert, update on app.drafts to waypoint_worker;
grant select, insert on app.draft_versions to waypoint_worker;

-- Delivery: Gmail only. Reads what was approved, records the outcome. It cannot create an approval or a draft.
grant select, insert, update on app.threads, app.messages to waypoint_delivery;
grant select, update on app.approvals, app.work_queue, app.integrations, app.drafts to waypoint_delivery;
grant select on app.draft_versions, app.jobs, app.job_sources, app.settings to waypoint_delivery;
grant select, insert on app.events to waypoint_delivery;
grant select, insert, update, delete on all tables in schema delivery to waypoint_delivery;

grant usage on schema app, delivery to waypoint_backup;
grant select on all tables in schema app, delivery to waypoint_backup;
grant select on all sequences in schema app, delivery to waypoint_backup;
