# Central catalog setup (Windowed Past 0.6.0)

**Status:** dedicated Supabase project created and connected to the frontend. The central catalog schema and role tests passed on the live database. Complete Auth URL configuration, create the first verified user and grant their administrator role before first use. GitHub Pages remains the frontend. Existing IndexedDB
records are not deleted or automatically uploaded.

## Owner setup (one time)

1. Create or connect a Supabase account and a dedicated project named Windowed Past.
   Review the plan, region, storage limits and pricing before creating it; do not
   enable a paid plan without the owner's approval.
2. In the SQL editor of that dedicated project, run the entire
   [001_central.sql](001_central.sql) migration once, then [002_rls_hardening.sql](002_rls_hardening.sql). These are already installed in the current WindowedPast project. It creates four tables,
   role checks, a private image bucket, RLS and transactional RPCs.
3. In Authentication URL Configuration set Site URL to
   https://historicalrunning.github.io/WindowedPast/ and allow that exact redirect
   URL. Enable email/password and keep email confirmation enabled. Configure
   production SMTP and abuse protections before public enrollment. Google and
   Facebook require separate OAuth provider settings/client credentials; leave
   them disabled until tested.
4. In project API settings obtain the project URL and **publishable key** (or legacy
   anon key). Put only these public values in central-config.js. Never put service
   role, secret API key, database password, or OAuth client secret in GitHub,
   HTML, or a chat message. Keep Google/Facebook false until the providers are
   configured; then change the appropriate boolean.
5. Register your account in Windowed Past, confirm email, and in Supabase's
   Authentication → Users verify the intended account and copy the UUID.
   Use SQL editor (not the browser client) to explicitly grant the first owner
   the admin role:

       insert into public.wp_roles(user_id,role)
       values ('REPLACE-WITH-VERIFIED-USER-UUID','admin')
       on conflict(user_id) do update set role=excluded.role;

   Registering never grants admin/contributor privileges. To grant contribution
   access to a verified account, use the same SQL with role 'contributor'.
   Role revocation: delete that user's row from wp_roles. Refresh the app; backend
   checks each write independently of the local UI.

## Pilot workflow

1. Sign in on the existing web app. Admin View → Manage catalog.
2. Open an existing local draft (or add a photo), complete details and save locally.
   The form includes collection/book identifier and page/plate number.
3. Click **Save centrally** next to the local draft. Confirm only if you have the
   right to store any attached originals in private cloud storage. A successful
   response places the draft in the Central catalog panel. Drafts are private
   to their contributor and administrators, even if rights are still pending.
4. An administrator opens the draft, completes rights verification, saves the
   local editing copy and clicks Save centrally again. Click Publish on the central
   draft. PostgreSQL validates location, metadata, rights, and asset existence in
   a transaction. Anonymous users can then refresh and see the photo on the map.
5. Sign in on another phone or PC and refresh central drafts to retrieve the
   same central record. Edit copy downloads original images to that device;
   local copies remain on that browser until manually discarded (sign-out does
   not erase them). A local or central revision conflict must be resolved by
   opening the latest draft rather than overwriting it.
6. **Published revision history** lists the most recent 100 versions. Restore as
   draft creates a private draft; a separate verified Publish is required.
   The existing static GitHub catalog remains read-only as a fallback; historical
   static records must be migrated explicitly with original image files.

## Security and testing before activation

- Public readers can SELECT only published metadata and request signed URLs
  for the currently published objects. Draft, role, history and publication
  table writes are blocked directly; narrowly scoped security-definer RPCs check
  auth.uid() and the server-managed roles table. The bucket is private, with no
  client-side update/delete of originals. Signed URLs may remain live for up to
  one hour; public images already downloaded cannot be recalled.
- Test with isolated admin, contributor, registered viewer and anonymous sessions:
  viewer cannot write, contributor cannot publish, contributor cannot read a
  different user's private draft, anonymous cannot fetch its original, admin
  can publish a verified eligible record, pending/unknown rights fail, stale
  draft version fails, local files stay private until explicit upload, and
  publication exposes only the whitelisted metadata and approved image paths.
- The live database passed the transactional [role and publication smoke test](../tools/test_central_live.sql): anonymous public reads only, viewer denied writes, contributor isolation, admin publication, rights and revision checks, and restoration. Test accounts and records were rolled back. End-to-end sign-in and real-file uploads still require the owner's verified app account.
- Keep rights evidence and credits complete. Public metadata including rights
  evidence is public; redact private contact details before publication.
- This is an initial pilot, not production-scale. Images use a 20 MiB per-file
  limit and the public catalog loads in pages; signed URLs are regenerated on
  refresh. Orphaned uploads from interrupted saves and old revisions are retained:
  build admin-only retention, review, takedown/unpublish and backup/restore
  policies before general rollout. Offline downloadable packs, full collection
  management, automated role administration, throttling, email provider/OAuth
  setup, contributor moderation and scalable spatial querying are follow-up work.

Reference: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security),
[Storage access control](https://supabase.com/docs/guides/storage/security/access-control).
