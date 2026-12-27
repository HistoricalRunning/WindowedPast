
begin;
-- Synthetic identities and records are rolled back; no email is sent.
insert into auth.users(id,aud,role,email,created_at,updated_at)
values ('10000000-0000-4000-8000-000000000001','authenticated','authenticated','wp-test-admin@example.invalid',now(),now()),
('10000000-0000-4000-8000-000000000002','authenticated','authenticated','wp-test-contributor@example.invalid',now(),now()),
('10000000-0000-4000-8000-000000000003','authenticated','authenticated','wp-test-other@example.invalid',now(),now()),
('10000000-0000-4000-8000-000000000004','authenticated','authenticated','wp-test-viewer@example.invalid',now(),now());
insert into public.wp_roles(user_id,role) values
('10000000-0000-4000-8000-000000000001','admin'),
('10000000-0000-4000-8000-000000000002','contributor'),
('10000000-0000-4000-8000-000000000003','contributor');
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
do $$ begin
 if public.wp_my_role()<>'viewer' then raise exception 'viewer role check failed'; end if;
 begin
   perform public.wp_save_draft('{"id":"wp_smoke_viewer","title":"Synthetic"}'::jsonb,null,null,null,null);
   raise exception 'viewer write was not blocked';
 exception when others then if sqlerrm not like '%Contributor or admin permission required%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$ declare v uuid;
begin
 if public.wp_my_role()<>'contributor' then raise exception 'contributor role check failed'; end if;
 v:=public.wp_save_draft('{"id":"wp_smoke_link","title":"Synthetic link only","rights":"External link only","storageMode":"Link only","source":"https://example.invalid/photo","lat":"32.1","lng":"35.1","history":[{"private":true}]}'::jsonb,null,null,null,null);
 perform set_config('wp.test_version',v::text,true);
 if (select count(*) from public.wp_drafts where id='wp_smoke_link')<>1 then raise exception 'owner cannot see draft'; end if;
 if exists(select 1 from public.wp_drafts where id='wp_smoke_link' and record ? 'history') then raise exception 'private field not stripped'; end if;
 begin
   perform public.wp_publish('wp_smoke_link',v);
   raise exception 'contributor publish was not blocked';
 exception when others then if sqlerrm not like '%Admin permission required%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
do $$ begin
 if (select count(*) from public.wp_drafts where id='wp_smoke_link')<>0 then raise exception 'other contributor can see private draft'; end if;
 begin
   perform public.wp_save_draft('{"id":"wp_smoke_link","title":"Attempt overwrite"}'::jsonb,null,null,null,null);
   raise exception 'other contributor overwrite not blocked';
 exception when others then if sqlerrm not like '%Another user owns this draft%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$ declare v uuid; rev uuid; restored uuid;
begin
 if public.wp_my_role()<>'admin' then raise exception 'admin role check failed'; end if;
 if (select count(*) from public.wp_drafts where id='wp_smoke_link')<>1 then raise exception 'admin cannot see draft'; end if;
 begin
   perform public.wp_publish('wp_smoke_link',gen_random_uuid());
   raise exception 'stale revision was not blocked';
 exception when others then if sqlerrm not like '%Draft changed%' then raise; end if; end;
 v:=public.wp_save_draft('{"id":"wp_smoke_pending","title":"Synthetic pending rights","rights":"Unknown / private test only","storageMode":"Hosted original","lat":"32.1","lng":"35.1"}'::jsonb,null,null,null,null);
 begin
   perform public.wp_publish('wp_smoke_pending',v);
   raise exception 'pending rights were not blocked';
 exception when others then if sqlerrm not like '%Image rights not approved%' then raise; end if; end;
 rev:=public.wp_publish('wp_smoke_link',current_setting('wp.test_version')::uuid);
 if not exists(select 1 from public.wp_photos where id='wp_smoke_link' and revision=rev) then raise exception 'published photo missing'; end if;
 if not exists(select 1 from public.wp_revisions where id='wp_smoke_link' and revision=rev) then raise exception 'revision missing'; end if;
 restored:=public.wp_restore_revision('wp_smoke_link',rev);
 if not exists(select 1 from public.wp_drafts where id='wp_smoke_link' and version=restored) then raise exception 'restore draft missing'; end if;
 perform public.wp_discard_draft('wp_smoke_link',restored);
 perform public.wp_discard_draft('wp_smoke_pending',v);
end $$;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 if (select count(*) from public.wp_photos where id='wp_smoke_link')<>1 then raise exception 'anonymous cannot read published'; end if;
 begin
  perform count(*) from public.wp_drafts;
  raise exception 'anonymous draft read not blocked';
 exception when insufficient_privilege then null; end;
 begin
  perform public.wp_publish('wp_smoke_link',gen_random_uuid());
  raise exception 'anonymous publish not blocked';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
select 'PASS: viewer blocked, separate contributors isolated, admin rights and revision checks, publication and restore, anonymous public read only' as result;