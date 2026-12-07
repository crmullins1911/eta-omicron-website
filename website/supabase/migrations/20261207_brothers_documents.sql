-- Brothers Only documents: one private place for chapter and committee files.
--
-- Run once in the Supabase SQL editor (same project as app.etaomicron.org). Safe to run again.
-- Needs public.is_member() and public.is_officer() from the earlier setup scripts.
--
--   brothers_documents   one row per file. Any signed-in brother can see and open them;
--                        only officers (members.is_officer) can add or remove them.
--   "brothers-docs"      private storage bucket for those files (25 MB each). Brothers get short-lived
--                        signed links; nothing in it is reachable from the public internet.
--   "committee-docs"     public bucket for forms an officer chooses to post on a public committee page
--                        (rows go in the existing committee_documents table).
--   "minutes" bucket     now also takes Word files, not just PDFs.

-- 1. The documents table ------------------------------------------------------------------------
create table if not exists public.brothers_documents (
  id             bigint generated always as identity primary key,
  title          text not null,
  category       text not null default 'Document',
  committee_slug text,                       -- null = chapter-wide; otherwise e.g. 'talent-hunt'
  storage_path   text not null,              -- file in the "brothers-docs" bucket
  file_name      text not null default '',
  mime_type      text not null default '',
  size_bytes     bigint not null default 0,
  uploaded_by    uuid default auth.uid(),
  created_at     timestamptz not null default now()
);
create index if not exists brothers_documents_committee_idx on public.brothers_documents (committee_slug, created_at desc);

alter table public.brothers_documents enable row level security;

drop policy if exists "Brothers docs: members can read" on public.brothers_documents;
create policy "Brothers docs: members can read"
  on public.brothers_documents for select
  to authenticated
  using (public.is_member());

drop policy if exists "Brothers docs: officers can add" on public.brothers_documents;
create policy "Brothers docs: officers can add"
  on public.brothers_documents for insert
  to authenticated
  with check (public.is_officer());

drop policy if exists "Brothers docs: officers can edit" on public.brothers_documents;
create policy "Brothers docs: officers can edit"
  on public.brothers_documents for update
  to authenticated
  using (public.is_officer())
  with check (public.is_officer());

drop policy if exists "Brothers docs: officers can remove" on public.brothers_documents;
create policy "Brothers docs: officers can remove"
  on public.brothers_documents for delete
  to authenticated
  using (public.is_officer());

revoke all on public.brothers_documents from anon;
grant select, insert, update, delete on public.brothers_documents to authenticated;

-- 2. Private bucket for those files -------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brothers-docs', 'brothers-docs', false, 26214400, array[
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/csv', 'text/plain',
  'image/jpeg', 'image/png', 'image/webp', 'image/gif'
])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Brothers docs bucket: members can read" on storage.objects;
create policy "Brothers docs bucket: members can read"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'brothers-docs' and public.is_member());

drop policy if exists "Brothers docs bucket: officers can upload" on storage.objects;
create policy "Brothers docs bucket: officers can upload"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'brothers-docs' and public.is_officer());

drop policy if exists "Brothers docs bucket: officers can remove" on storage.objects;
create policy "Brothers docs bucket: officers can remove"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'brothers-docs' and public.is_officer());

-- 3. Public committee forms ---------------------------------------------------------------------
alter table public.committee_documents add column if not exists storage_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('committee-docs', 'committee-docs', true, 26214400, array[
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/csv', 'text/plain',
  'image/jpeg', 'image/png', 'image/webp', 'image/gif'
])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Committee docs bucket: officers can upload" on storage.objects;
create policy "Committee docs bucket: officers can upload"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'committee-docs' and public.is_officer());

drop policy if exists "Committee docs bucket: officers can remove" on storage.objects;
create policy "Committee docs bucket: officers can remove"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'committee-docs' and public.is_officer());

-- 4. Minutes: Word files too --------------------------------------------------------------------
update storage.buckets
  set allowed_mime_types = array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
  where id = 'minutes';
