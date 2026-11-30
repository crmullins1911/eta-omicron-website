-- Private meeting minutes (Brothers Only).
-- Run once in the Supabase SQL editor (same project as app.etaomicron.org). Safe to run again.
--
-- Minutes PDFs go in a PRIVATE "minutes" storage bucket. There is no public link to them: the
-- Brothers Only page asks Supabase for a short-lived signed link, and Supabase only gives one to a
-- signed-in brother (public.is_member()). Officers (members.is_officer) upload and remove them with
-- the "Add minutes" form in Brothers Only → Meeting Minutes.
-- Needs public.is_member() and public.is_officer() from the earlier setup scripts
-- (20261028_editable_site_content.sql and 20261028_officer_media_upload.sql).

-- 1. Where the PDF lives in the bucket. file_url still works for older rows that link elsewhere.
alter table public.meeting_minutes add column if not exists storage_path text;

-- 2. Private bucket: PDFs only, 25 MB per file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('minutes', 'minutes', false, 26214400, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 3. Who can do what with files in the bucket.
drop policy if exists "Minutes bucket: members can read" on storage.objects;
create policy "Minutes bucket: members can read"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'minutes' and public.is_member());

drop policy if exists "Minutes bucket: officers can upload" on storage.objects;
create policy "Minutes bucket: officers can upload"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'minutes' and public.is_officer());

drop policy if exists "Minutes bucket: officers can remove" on storage.objects;
create policy "Minutes bucket: officers can remove"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'minutes' and public.is_officer());
