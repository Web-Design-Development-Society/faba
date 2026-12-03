-- Clear the scheduled jobs' run history after 30 days (PRIV-02, ADR-019). pg_cron keeps a row in
-- cron.job_run_details for every run, about 100 a day, and never deletes them. On Supabase's free
-- plan, with its 500 MB limit, that history would grow about 6.5 MB a year with no use. The nightly
-- retention run now deletes runs that ended more than 30 days ago, and records how many in
-- retention_runs.

ALTER TABLE public.retention_runs
DROP CONSTRAINT retention_runs_target_check;

ALTER TABLE public.retention_runs
ADD CONSTRAINT retention_runs_target_check
  CHECK (target IN ('private_details', 'notifications', 'reports', 'audit_log', 'cron_history'));

-- Runs every retention rule, and returns how many rows it removed in total. The same as before,
-- with the cron history step added.
CREATE OR REPLACE FUNCTION private.enforce_retention()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
declare
  removed_details INTEGER;
  removed_notifications INTEGER;
  removed_reports INTEGER;
  removed_audit INTEGER;
  removed_cron INTEGER;
begin
  with gone as (
    delete from public.activity_private_details as d
    using public.activities as a
    where a.id = d.activity_id
      and coalesce(a.ends_at, a.starts_at) < now() - interval '30 days'
    returning 1
  )
  select count(*)::INTEGER into removed_details from gone;

  update public.activities as a
  set has_private_details = false
  where a.has_private_details
    and coalesce(a.ends_at, a.starts_at) < now() - interval '30 days';

  with gone as (
    delete from public.notifications as n
    where n.created_at < now() - interval '90 days'
    returning 1
  )
  select count(*)::INTEGER into removed_notifications from gone;

  with gone as (
    delete from public.reports as r
    where r.status <> 'open' and r.resolved_at < now() - interval '2 years'
    returning 1
  )
  select count(*)::INTEGER into removed_reports from gone;

  with gone as (
    delete from private.audit_log as l
    where l.created_at < now() - interval '3 years'
    returning 1
  )
  select count(*)::INTEGER into removed_audit from gone;

  -- A run that never finished has no end time, so its start counts instead.
  with gone as (
    delete from cron.job_run_details as j
    where coalesce(j.end_time, j.start_time) < now() - interval '30 days'
    returning 1
  )
  select count(*)::INTEGER into removed_cron from gone;

  insert into public.retention_runs (target, removed)
  values
    ('private_details', removed_details),
    ('notifications', removed_notifications),
    ('reports', removed_reports),
    ('audit_log', removed_audit),
    ('cron_history', removed_cron);

  return removed_details + removed_notifications + removed_reports + removed_audit + removed_cron;
end;
$$;
