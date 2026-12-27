-- Windowed Past central catalog v1. Apply once in a dedicated Supabase project.
-- Public reads, private drafts, immutable asset uploads, admin-only publishing.
begin;
create schema if not exists wp_private;
revoke all on schema wp_private from public;
grant usage on schema wp_private to anon,authenticated;
create table if not exists public.wp_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('contributor','admin'))
);
create table if not exists public.wp_photos (
  id text primary key,
  revision uuid not null,
  record jsonb not null,
  historical_path text,
  modern_path text,
  published_at timestamptz not null default now()
);
create table if not exists public.wp_drafts (
  id text primary key,
  owner_id uuid not null references auth.users(id),
  version uuid not null,
  base_revision uuid,
  record jsonb not null,
  historical_path text,
  modern_path text,
  updated_at timestamptz not null default now()
);
create table if not exists public.wp_revisions (
  id text not null,
  revision uuid not null,
  record jsonb not null,
  historical_path text,
  modern_path text,
  actor uuid references auth.users(id) on delete set null,
  published_at timestamptz not null default now(),
  primary key(id,revision)
);
alter table public.wp_roles enable row level security;
alter table public.wp_photos enable row level security;
alter table public.wp_drafts enable row level security;
alter table public.wp_revisions enable row level security;
revoke all on public.wp_roles,public.wp_photos,public.wp_drafts,public.wp_revisions from anon,authenticated;
grant select on public.wp_photos to anon,authenticated;
grant select on public.wp_drafts,public.wp_revisions to authenticated;
create or replace function wp_private.wp_my_role() returns text
language sql stable security definer set search_path = ''
as $$ select coalesce((select role from public.wp_roles where user_id=auth.uid()),'viewer') $$;
revoke all on function wp_private.wp_my_role() from public;
grant execute on function wp_private.wp_my_role() to authenticated;
create policy wp_public_photos on public.wp_photos for select to anon,authenticated using (true);
create policy wp_own_drafts on public.wp_drafts for select to authenticated using (owner_id=auth.uid() or (select wp_private.wp_my_role())='admin');
create policy wp_admin_revisions on public.wp_revisions for select to authenticated using ((select wp_private.wp_my_role())='admin');
create index if not exists wp_photos_hist_idx on public.wp_photos(historical_path);
create index if not exists wp_photos_modern_idx on public.wp_photos(modern_path);
create index if not exists wp_drafts_owner_idx on public.wp_drafts(owner_id);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('wp-originals','wp-originals',false,20971520,array['image/jpeg','image/png','image/webp','image/gif'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
-- No public bucket: an asset is publicly readable only while a published photo references it.
create or replace function wp_private.wp_asset_readable(p_path text) returns boolean
language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.wp_photos where historical_path=p_path or modern_path=p_path)
 or (auth.uid() is not null and (split_part(p_path,'/',1)=auth.uid()::text or wp_private.wp_my_role()='admin'
 or exists(select 1 from public.wp_drafts where owner_id=auth.uid() and (historical_path=p_path or modern_path=p_path)))) $$;
revoke all on function wp_private.wp_asset_readable(text) from public;
grant execute on function wp_private.wp_asset_readable(text) to anon,authenticated;
create policy wp_asset_select on storage.objects for select to anon,authenticated
 using (bucket_id='wp-originals' and wp_private.wp_asset_readable(name));
create policy wp_asset_insert on storage.objects for insert to authenticated
 with check (bucket_id='wp-originals' and (select wp_private.wp_my_role()) in ('admin','contributor')
 and split_part(name,'/',1)=auth.uid()::text
 and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpeg|png|webp|gif)$');
-- No UPDATE/DELETE policy: clients cannot overwrite or remove an original or history asset.
create or replace function wp_private.wp_clean_record(p jsonb) returns jsonb
language plpgsql immutable set search_path=''
as $$
declare result jsonb; k text; v jsonb;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>262144 then raise exception 'Invalid or oversized metadata'; end if;
 result:='{}'::jsonb;
 for k,v in select key,value from jsonb_each(p) loop
  if k=any(array['id','siteId','siteName','siteHistory','photographer','modernDate','modernCredit','modernLat','modernLng','modernHeading','modernNotes','modernRights','title','url','source','rights','credit','precision','start','end','slat','slng','lat','lng','heading','confidence','description','sourceArchive','sourceId','sourceDateText','rightsHolder','licenseUrl','rightsReview','rightsCheckedAt','rightsEvidence','storageMode','permissionScope','collectionId','sourcePage']) then
    if jsonb_typeof(v) not in ('string','number','null') then raise exception 'Invalid field %',k; end if;
    result:=result||jsonb_build_object(k,coalesce(p->>k,''));
  elsif k='alignment' then
    if jsonb_typeof(v)<>'object' then raise exception 'Invalid alignment'; end if;
    -- Only bounded numeric alignment parameters; no arbitrary client data.
    result:=result||jsonb_build_object('alignment',(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(v)
      where key=any(array['opacity','scale','rotation','x','y','tiltX','tiltY']) and jsonb_typeof(value)='number'
      and (value::text)::numeric between -10000 and 10000));
  end if;
 end loop;
 if coalesce(result->>'id','') !~ '^[A-Za-z0-9_-]{1,100}$' or btrim(coalesce(result->>'title',''))='' then raise exception 'Photo ID and title required'; end if;
 return result;
end $$;
revoke all on function wp_private.wp_clean_record(jsonb) from public;
create or replace function wp_private.wp_valid_url(s text) returns boolean
language sql immutable set search_path='' as $$ select coalesce(s ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$',false) $$;
create or replace function wp_private.wp_valid_position(a text,b text) returns boolean
language plpgsql immutable set search_path='' as $$
begin
 if coalesce(a,'') !~ '^-?[0-9]+(\.[0-9]+)?$' or coalesce(b,'') !~ '^-?[0-9]+(\.[0-9]+)?$' then return false; end if;
 return a::numeric between -90 and 90 and b::numeric between -180 and 180;
exception when others then return false;
end $$;
create or replace function wp_private.wp_assert_publishable(p jsonb,h text,m text) returns void
language plpgsql set search_path='' as $$
declare rights text:=coalesce(p->>'rights',''); mode text:=coalesce(p->>'storageMode',''); scope text:=coalesce(p->>'permissionScope',''); review_date date;
begin
 if not (wp_private.wp_valid_position(p->>'lat',p->>'lng') or wp_private.wp_valid_position(p->>'slat',p->>'slng')) then raise exception 'Set valid photo or site coordinates'; end if;
 if coalesce(p->>'source','')<>'' and not wp_private.wp_valid_url(p->>'source') then raise exception 'Invalid source URL'; end if;
 if mode='Link only' or rights='External link only' then
   if h is not null or not wp_private.wp_valid_url(p->>'source') or coalesce(p->>'url','')<>'' then raise exception 'Link-only photo requires a source URL and no historical image'; end if;
 else
   if rights not in ('Public domain','CC0','CC BY','CC BY-SA','Own copyright','Permission granted') then raise exception 'Image rights not approved'; end if;
   if coalesce(p->>'rightsReview','')<>'Verified' or btrim(coalesce(p->>'rightsEvidence',''))='' or coalesce(p->>'rightsCheckedAt','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Rights review, date and evidence required'; end if;
   review_date:=(p->>'rightsCheckedAt')::date;
   if review_date>current_date then raise exception 'Rights review date cannot be in the future'; end if;
   if rights<>'Own copyright' and not wp_private.wp_valid_url(p->>'source') then raise exception 'Source URL required'; end if;
   if rights in ('CC0','CC BY','CC BY-SA') and not wp_private.wp_valid_url(p->>'licenseUrl') then raise exception 'License URL required'; end if;
   if rights in ('CC BY','CC BY-SA','Permission granted') and btrim(coalesce(p->>'credit',''))='' then raise exception 'Attribution or permission terms required'; end if;
   if rights='Permission granted' and (scope not in ('Public display and AR only','Public display, AR, storage and offline redistribution') or (mode='Hosted original' and scope<>'Public display, AR, storage and offline redistribution')) then raise exception 'Permission does not cover intended use'; end if;
   if mode='Hosted original' then
      if h is null then raise exception 'Original upload required'; end if;
   elsif mode='External image' then
      if h is not null or not wp_private.wp_valid_url(p->>'url') then raise exception 'Valid externally hosted image URL required'; end if;
   else raise exception 'Invalid storage mode';
   end if;
 end if;
 if m is not null and (coalesce(p->>'modernRights','') not in ('Own copyright','Permission granted','Public domain') or (p->>'modernRights'='Permission granted' and (btrim(coalesce(p->>'modernCredit',''))='' or btrim(coalesce(p->>'modernNotes',''))=''))) then raise exception 'Contemporary image rights or permission evidence required'; end if;
end $$;
revoke all on function wp_private.wp_assert_publishable(jsonb,text,text) from public;
create or replace function wp_private.wp_existing_asset(p_path text, p_id text) returns boolean
language sql stable security definer set search_path=''
as $$ select p_path is null or exists(select 1 from storage.objects o where o.bucket_id='wp-originals' and o.name=p_path
  and (split_part(o.name,'/',1)=auth.uid()::text or wp_private.wp_my_role()='admin'
    or exists(select 1 from public.wp_photos p where p.id=p_id and (p.historical_path=p_path or p.modern_path=p_path))
    or exists(select 1 from public.wp_drafts d where d.id=p_id and d.owner_id=auth.uid() and (d.historical_path=p_path or d.modern_path=p_path)))) $$;
revoke all on function wp_private.wp_existing_asset(text,text) from public;
create or replace function wp_private.wp_save_draft(p_record jsonb,p_historical text,p_modern text,p_expected uuid,p_base uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare r jsonb; k text; d public.wp_drafts%rowtype; pub uuid; new_version uuid:=gen_random_uuid();
begin
 if auth.uid() is null or wp_private.wp_my_role() not in ('admin','contributor') then raise exception 'Contributor or admin permission required'; end if;
 r:=wp_private.wp_clean_record(p_record); k:=r->>'id';
 perform pg_advisory_xact_lock(hashtextextended(k,0));
 select revision into pub from public.wp_photos where id=k;
 if pub is distinct from p_base then raise exception 'Published revision changed. Open latest version before editing.'; end if;
 select * into d from public.wp_drafts where id=k;
 if found then
   if d.owner_id<>auth.uid() and wp_private.wp_my_role()<>'admin' then raise exception 'Another user owns this draft'; end if;
   if d.version is distinct from p_expected then raise exception 'Central draft changed. Open latest draft before saving.'; end if;
 elsif p_expected is not null then raise exception 'Central draft no longer exists'; end if;
 if (r->>'storageMode' in ('Link only','External image') or r->>'rights'='External link only') and p_historical is not null then raise exception 'This storage mode cannot attach an original'; end if;
 if not wp_private.wp_existing_asset(p_historical,k) or not wp_private.wp_existing_asset(p_modern,k) then raise exception 'Image does not exist or is not accessible'; end if;
 insert into public.wp_drafts(id,owner_id,version,base_revision,record,historical_path,modern_path,updated_at)
 values(k,coalesce(d.owner_id,auth.uid()),new_version,p_base,r,p_historical,p_modern,now())
 on conflict(id) do update set version=excluded.version,base_revision=excluded.base_revision,record=excluded.record,historical_path=excluded.historical_path,modern_path=excluded.modern_path,updated_at=excluded.updated_at;
 return new_version;
end $$;
revoke all on function wp_private.wp_save_draft(jsonb,text,text,uuid,uuid) from public;
grant execute on function wp_private.wp_save_draft(jsonb,text,text,uuid,uuid) to authenticated;
create or replace function wp_private.wp_publish(p_id text,p_expected uuid) returns uuid
language plpgsql security definer set search_path=''
as $$
declare d public.wp_drafts%rowtype; pub uuid; r jsonb; new_version uuid:=gen_random_uuid();
begin
 if auth.uid() is null or wp_private.wp_my_role()<>'admin' then raise exception 'Admin permission required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id,0));
 select * into d from public.wp_drafts where id=p_id;
 if not found or d.version is distinct from p_expected then raise exception 'Draft changed or no longer exists'; end if;
 select revision into pub from public.wp_photos where id=p_id;
 if pub is distinct from d.base_revision then raise exception 'Published revision changed; review latest first'; end if;
 perform wp_private.wp_assert_publishable(d.record,d.historical_path,d.modern_path);
 if not wp_private.wp_existing_asset(d.historical_path,p_id) or not wp_private.wp_existing_asset(d.modern_path,p_id) then raise exception 'Original image missing'; end if;
 r:=d.record||jsonb_build_object('revision',new_version::text,'updatedAt',now());
 insert into public.wp_photos(id,revision,record,historical_path,modern_path,published_at)
 values(p_id,new_version,r,d.historical_path,d.modern_path,now())
 on conflict(id) do update set revision=excluded.revision,record=excluded.record,historical_path=excluded.historical_path,modern_path=excluded.modern_path,published_at=excluded.published_at;
 insert into public.wp_revisions(id,revision,record,historical_path,modern_path,actor)
 values(p_id,new_version,r,d.historical_path,d.modern_path,auth.uid());
 delete from public.wp_drafts where id=p_id;
 return new_version;
end $$;
revoke all on function wp_private.wp_publish(text,uuid) from public;
grant execute on function wp_private.wp_publish(text,uuid) to authenticated;
create or replace function wp_private.wp_discard_draft(p_id text,p_expected uuid) returns void
language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null or wp_private.wp_my_role() not in ('contributor','admin') then raise exception 'Permission required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id,0));
 delete from public.wp_drafts where id=p_id and version=p_expected and (owner_id=auth.uid() or wp_private.wp_my_role()='admin');
 if not found then raise exception 'Draft changed or access denied'; end if;
end $$;
revoke all on function wp_private.wp_discard_draft(text,uuid) from public;
grant execute on function wp_private.wp_discard_draft(text,uuid) to authenticated;
create or replace function wp_private.wp_restore_revision(p_id text,p_revision uuid) returns uuid
language plpgsql security definer set search_path=''
as $$
declare prior public.wp_revisions%rowtype; pub uuid; v uuid:=gen_random_uuid();
begin
 if auth.uid() is null or wp_private.wp_my_role()<>'admin' then raise exception 'Admin permission required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id,0));
 if exists(select 1 from public.wp_drafts where id=p_id) then raise exception 'A central draft already exists; review it first'; end if;
 select * into prior from public.wp_revisions where id=p_id and revision=p_revision;
 if not found then raise exception 'Revision not found'; end if;
 select revision into pub from public.wp_photos where id=p_id;
 insert into public.wp_drafts(id,owner_id,version,base_revision,record,historical_path,modern_path)
 values(p_id,auth.uid(),v,pub,prior.record-'revision'-'updatedAt',prior.historical_path,prior.modern_path);
 return v;
end $$;
revoke all on function wp_private.wp_restore_revision(text,uuid) from public;
grant execute on function wp_private.wp_restore_revision(text,uuid) to authenticated;
-- Public Data API endpoints use SECURITY INVOKER. Privileged
-- implementations remain outside the exposed schema and validate caller rights.
create function public.wp_my_role() returns text language sql stable security invoker set search_path='' as $$ select wp_private.wp_my_role() $$;
create function public.wp_save_draft(p_record jsonb,p_historical text,p_modern text,p_expected uuid,p_base uuid) returns uuid language sql security invoker set search_path='' as $$ select wp_private.wp_save_draft(p_record,p_historical,p_modern,p_expected,p_base) $$;
create function public.wp_publish(p_id text,p_expected uuid) returns uuid language sql security invoker set search_path='' as $$ select wp_private.wp_publish(p_id,p_expected) $$;
create function public.wp_discard_draft(p_id text,p_expected uuid) returns void language sql security invoker set search_path='' as $$ select wp_private.wp_discard_draft(p_id,p_expected) $$;
create function public.wp_restore_revision(p_id text,p_revision uuid) returns uuid language sql security invoker set search_path='' as $$ select wp_private.wp_restore_revision(p_id,p_revision) $$;
revoke all on function public.wp_my_role(),public.wp_save_draft(jsonb,text,text,uuid,uuid),public.wp_publish(text,uuid),public.wp_discard_draft(text,uuid),public.wp_restore_revision(text,uuid) from public,anon,authenticated;
grant execute on function public.wp_my_role(),public.wp_save_draft(jsonb,text,text,uuid,uuid),public.wp_publish(text,uuid),public.wp_discard_draft(text,uuid),public.wp_restore_revision(text,uuid) to authenticated;
create index if not exists wp_revisions_actor_idx on public.wp_revisions(actor);
commit;
