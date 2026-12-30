-- Only hq-document's server credential can read these files. An old HQ
-- session cannot list, download, sign, upload, or replace objects directly.
begin;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hq-staff-documents', 'hq-staff-documents', false, 12582912,
        array['application/pdf','image/jpeg','image/png']);

create policy hq_staff_documents_server_only on storage.objects
as restrictive for all to anon, authenticated
using (bucket_id <> 'hq-staff-documents')
with check (bucket_id <> 'hq-staff-documents');
commit;
