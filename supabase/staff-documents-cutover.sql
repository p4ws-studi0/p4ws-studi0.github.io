-- Apply after the private copies and viewer have been verified.
-- Preserve the existing active-staff check and the one intentionally live Sheet.
begin;
create policy hq_resource_links_chart_only on public.hq_resource_links
as restrictive for select to authenticated
using (resource_key = 'info-sheets-career-advancement-chart');
commit;
