-- Install as the Slack scheduler owner. Only completed pg_cron history is eligible.
select cron.schedule('paws-hq-slack-log-retention','8 * * * *',$job$
  delete from cron.job_run_details as d
  using cron.job as j
  where d.jobid = j.jobid
    and j.jobname in ('paws-hq-slack-access-sync','paws-hq-slack-log-retention')
    and j.database = current_database() and d.database = j.database
    and j.username = current_user and d.username = j.username
    and d.status in ('succeeded','failed')
    and d.end_time < now() - interval '168 hours';
$job$);
