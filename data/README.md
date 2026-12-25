# Windowed Past – shared catalog (v0.4)

The site reads `data/catalog.json` at launch or via **Refresh catalog**.
It contains only reviewed public records; the browser's IndexedDB remains
the private local draft/edit store. No account system or write API is used.

## Publishing

1. In **Admin View → Manage catalog**, complete the title, date, location,
   source, rights and permission/attribution details. For photos whose rights
   are unknown or restricted, choose **External link only** and supply the
   source page URL; the image itself is excluded.
2. Select eligible drafts/edits and choose **Export for publication**.
3. Send the JSON export to the repository administrator (do not post it publicly).
   The administrator checks each image's actual permissions, source, metadata and
   revision. The rights selection in the UI is not proof of permission.
4. Run `python tools/publish_catalog.py path/to/export.json` from the repository
   root after review. It checks the format and revision, extracts uploaded
   image data to immutable files under `images/<record-id>/`, and updates
   `data/catalog.json`. Review the diff and commit the catalog plus new files
   together. Never commit the original export. Do not publish private information.
5. When Pages deploys, all users see the shared catalog. On the originating
   device, Refresh catalog matches its draft revision to the published one.
   Keep local backups of draft edits and history.

A catalog entry has an ID, revision, site ID, photographer/relevant coordinates,
heading, historical date and precision, current photo metadata, rights and
alignment fields. Local files become relative `imagePath` or `modernImagePath`
references; permitted external image URLs and source links remain URLs.
Public revisions are tracked by Git; local revision history remains in the
browser and is not uploaded. Concurrent edits with an outdated base revision
are rejected and must be reconciled. Deleting drafts does not remove published
records. Removing a public image requires repository-level review, including
consideration of the Git history.

Full offline map packs, authentication, moderation and automatic publication
are intentionally not implemented in this prototype.
