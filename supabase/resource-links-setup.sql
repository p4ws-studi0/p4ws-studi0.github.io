-- Store destinations only in the private database. Never commit a data seed.
begin;
create table public.hq_resource_links (
  resource_key text primary key check (resource_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(resource_key) <= 96),
  url text not null check (
    url ~ '^https://(drive[.]google[.]com/file/d/[A-Za-z0-9_-]+/view|docs[.]google[.]com/(document|spreadsheets)/d/[A-Za-z0-9_-]+/edit)([?](usp=sharing|pli=1|gid=[0-9]+(#gid=[0-9]+)?))?$'
  )
);
alter table public.hq_resource_links enable row level security;
alter table public.hq_resource_links force row level security;
revoke all on table public.hq_resource_links from public, anon, authenticated;
grant select on table public.hq_resource_links to authenticated;

-- Same approval as the Knowledge Base, including Slack guests.
create policy hq_resource_links_staff_read on public.hq_resource_links
for select to authenticated using (exists (
  select 1 from public.hq_tour_staff s
  where s.user_id = (select auth.uid()) and s.active
));

notify pgrst, 'reload schema';
commit;
