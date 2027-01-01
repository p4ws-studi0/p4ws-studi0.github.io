-- One private aggregate shared by all HQ sessions. Install before the edge function.
begin;
create schema if not exists hq_boarding_private;
revoke all on schema hq_boarding_private from public,anon,authenticated,service_role;
create table if not exists hq_boarding_private.counter (
  singleton boolean primary key default true check(singleton),
  snapshot jsonb, updated_at timestamptz, started timestamptz,
  public_key text, ticket uuid, issued timestamptz
);
alter table hq_boarding_private.counter enable row level security;
revoke all on hq_boarding_private.counter from public,anon,authenticated,service_role;
insert into hq_boarding_private.counter(singleton) values(true) on conflict do nothing;

create or replace function public.hq_boarding_today_snapshot()
returns jsonb language sql stable security definer set search_path='' as $$
  select snapshot from hq_boarding_private.counter
  where updated_at > now()-interval '15 minutes'
    and snapshot->>'day'=to_char(now() at time zone 'America/New_York','YYYY-MM-DD')
    and exists(select 1 from public.hq_tour_staff where user_id=auth.uid() and active);
$$;

create or replace function public.hq_boarding_claim(p_anon text,p_ticket uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c hq_boarding_private.counter;
  today text:=to_char(now() at time zone 'America/New_York','YYYY-MM-DD');
begin
  select * into strict c from hq_boarding_private.counter for update;
  if p_ticket is not null then
    if c.ticket is distinct from p_ticket or c.issued < now()-interval '90 seconds' then return null; end if;
    update hq_boarding_private.counter set ticket=null, issued=null where singleton;
  end if;
  if c.snapshot->>'day'=today and (c.updated_at >= date_trunc('minute',now())
      or (p_ticket is null and c.updated_at > now()-interval '5 minutes')) then
    return jsonb_build_object('refresh',false,'snapshot',c.snapshot);
  end if;
  if c.started > now()-interval '2 minutes'
     and to_char(c.started at time zone 'America/New_York','YYYY-MM-DD')=today then
    return jsonb_build_object('refresh',false,'pending',true);
  end if;
  update hq_boarding_private.counter set started=now(),public_key=p_anon where singleton;
  return jsonb_build_object('refresh',true);
end;
$$;

create or replace function public.hq_boarding_save(p_snapshot jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  stamp timestamptz:=(p_snapshot->>'updatedAt')::timestamptz;
  today text:=to_char(now() at time zone 'America/New_York','YYYY-MM-DD');
begin
  if p_snapshot->>'day' is distinct from today or to_char(stamp at time zone 'America/New_York','YYYY-MM-DD') is distinct from today
    or stamp > now()+interval '10 seconds' or stamp < now()-interval '2 minutes'
    or jsonb_typeof(p_snapshot->'count') is distinct from 'number' or (p_snapshot->>'count') !~ '^[0-9]+$'
    or not (p_snapshot ? 'through') or p_snapshot-array['day','updatedAt','through','count'] <> '{}'::jsonb then
    return false;
  end if;
  update hq_boarding_private.counter set snapshot=p_snapshot,updated_at=stamp,started=null
    where singleton and started is not null and stamp >= started-interval '10 seconds'
      and (updated_at is null or updated_at < stamp);
  return found;
end;
$$;
revoke all on function public.hq_boarding_today_snapshot() from public,anon,authenticated,service_role;
revoke all on function public.hq_boarding_claim(text,uuid) from public,anon,authenticated,service_role;
revoke all on function public.hq_boarding_save(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.hq_boarding_today_snapshot() to authenticated;
grant execute on function public.hq_boarding_claim(text,uuid), public.hq_boarding_save(jsonb) to service_role;

-- Keep the cron command short because PostgreSQL stores it on each run.
create or replace function hq_boarding_private.warm()
returns bigint language sql set search_path='' as $$
  with local_time as (
    select now() at time zone 'America/New_York' as et
  ), request as (
    update hq_boarding_private.counter set ticket=gen_random_uuid(),issued=now()
    from local_time
    where singleton and public_key is not null
      and (started is null or started < now()-interval '2 minutes')
      and (issued is null or issued < date_trunc('minute',now()))
      and (updated_at is null or updated_at < date_trunc('minute',now()))
      and (
        (et::time >= time '06:00' and et::time < time '20:00')
        or (extract(minute from et)::integer % 3=0 and
          (updated_at is null or updated_at <= now()-interval '9 minutes'
            or snapshot->>'day'<>to_char(et,'YYYY-MM-DD')))
      )
    returning ticket,public_key
  )
  select net.http_post(
    url:='https://dppjgglaeieevsfwsbii.supabase.co/functions/v1/hq-boarding-today',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||public_key,'apikey',public_key),
    body:=jsonb_build_object('ticket',ticket),timeout_milliseconds:=110000
  ) from request;
$$;
revoke all on function hq_boarding_private.warm() from public,anon,authenticated,service_role;
select cron.schedule('paws-hq-boarding-warm','* * * * *','select hq_boarding_private.warm()');
commit;
