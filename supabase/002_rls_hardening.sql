begin;
create policy wp_roles_no_client_access on public.wp_roles as restrictive for all to anon,authenticated using (false) with check (false);
alter policy wp_own_drafts on public.wp_drafts using (owner_id=(select auth.uid()) or (select wp_private.wp_my_role())='admin');
commit;