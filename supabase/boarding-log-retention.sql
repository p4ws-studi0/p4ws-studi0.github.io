-- Install as the owner of the Paws HQ boarding refresh. Independent of widget updates.
select cron.schedule('paws-hq-boarding-log-retention','22 * * * *',$job$
  delete from cron.job_run_details as d
  using cron.job as j
  where d.jobid = j.jobid
    and j.jobname in ('paws-hq-boarding-warm','paws-hq-boarding-log-retention')
    and j.database = current_database() and d.database = j.database
    and j.username = current_user and d.username = j.username
    and d.status in ('succeeded','failed')
    and d.end_time < now() - interval '168 hours';
$job$);
