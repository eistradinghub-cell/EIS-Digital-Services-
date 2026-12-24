select cron.unschedule(jobid)
from cron.job
where jobname='eis-verification-provider-poller';

select cron.schedule(
  'eis-verification-provider-poller',
  '30 seconds',
  $job$
    select net.http_post(
      url:='https://mbihyrbfeatcynspzune.supabase.co/functions/v1/arewasmart-verification-poller',
      headers:=jsonb_build_object(
        'Content-Type','application/json',
        'apikey','sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-',
        'x-eis-poller-token',(select decrypted_secret from vault.decrypted_secrets where name='eis_verification_poller_token')
      ),
      body:='{}'::jsonb,
      timeout_milliseconds:=60000
    ) as request_id;
  $job$
);
