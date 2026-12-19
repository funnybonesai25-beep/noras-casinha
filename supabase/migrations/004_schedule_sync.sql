-- ==============================================================================
-- MIGRATION 004 — Run the calendar sync every 15 minutes (replaces n8n)
-- Run AFTER the new code is live on production and SYNC_SECRET is set in Vercel.
-- Replace <SYNC_SECRET> below with the same value (it is stored encrypted in Vault).
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT vault.create_secret('<SYNC_SECRET>', 'nora_sync_secret');

SELECT cron.schedule(
  'nora-calendar-sync',
  '*/15 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://noras-casinha.vercel.app/api/sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'nora_sync_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- Keep the job history small.
SELECT cron.schedule('nora-cron-cleanup', '0 3 * * *',
  $$ DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days' $$);
