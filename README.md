# Windowed Past

A map-first historical photograph and past/present alignment web prototype.

- [Open the web app](https://historicalrunning.github.io/WindowedPast/)
- **User View:** discover nearby photographs, filter by period, and explore on the map.
- **Contributor View:** enter a location and historical and contemporary photographs, including source and rights information.
- **Admin View:** manage local drafts, edits, image alignment history, backups and publication exports.
- [Publishing and catalog format](data/README.md)

The site supports the existing static JSON catalog and local IndexedDB drafts.
Version 0.6.0 adds an optional separately configured central catalog (Supabase
Auth, PostgreSQL, private Storage). The view switch remains a local UI choice,
not a permission grant. The backend enforces real contributor/admin permissions.
See [central setup and security checklist](supabase/README.md). Until the central
project is configured, the existing local/JSON workflow remains available.
Automatic image recognition and complete offline packs are not implemented.

## Location search (v0.4.2)

Search the catalog and enter latitude/longitude directly, or explicitly submit a place or address to the [Photon demo geocoder](https://github.com/komoot/photon). The demo endpoint is intended for very occasional pilot searches only and has no availability guarantee. Before broad public use, deploy a dedicated geocoder or arrange a suitable provider. No automatic requests on typing; recent results are cached in memory and requests are throttled. Device GPS coordinates are not included in the geocoder request. Map data © OpenStreetMap contributors.

The map shows your GPS position and the selected destination together with an updating straight-line distance and bearing. A dashed line is not a walking route. Open the destination in Google Maps or Waze for actual routing. In Admin View, Find location on map also lets you assign the chosen coordinates to the photograph viewpoint or site location.


## Archive discovery and rights review (v0.5.1)

Open Admin View → Manage catalog → Discover historical photographs. Search Wikimedia
Commons (up to 30 candidates per query) or paste a Commons file page or original
image URL. The browser queries the public MediaWiki API only on explicit action.
Results filter by the declared Public Domain, CC0, CC BY or CC BY-SA label and an optional date range (on the first 30 search results; unknown dates are optional).
A license label is a lead, not a legal determination; verify the original archive,
rights status in applicable territories, and any additional restrictions.
Other source URLs are saved as link-only review drafts; automatic extraction is
limited to Commons. Source metadata, including original date text, creator,
archive ID, license URL and rights evidence, is retained when available.
Check imported titles, dates, creator and location against the original source.

1. Import selected results as local IndexedDB drafts; duplicates are skipped.
2. Edit the draft, set the location / viewpoint and confidence, check the original
   rights evidence, enter review date and mark Verified only after review.
3. Choose Hosted original, External image or Link only. For hosted originals,
   retrieve the unchanged file from a Commons original URL or upload it manually
   (JPEG, PNG, WebP or GIF, maximum 20 MB). The remote API or host may rate-limit
   or block downloads; the source remains linked.
4. Export eligible records for administrator review; publish with the catalog
   script and commit the static catalog and approved media. No automatic public
   writes, user authentication or remote database.
   
Historical-only records work; a contemporary photo and verified alignment are
optional. Green markers denote a verified location, amber approximate and gray
area/unknown. A map coordinate is required before publication. An approximate
site is not necessarily the photographer's viewpoint.

The pilot allows hosted or external display for reviewed PD, CC0, CC BY, CC BY-SA,
own copyright or explicitly scoped permission. NC, ND, unknown or restricted
works are not published as image records under this policy; link-only entries
remain possible. The permission scope must cover public display and AR, and
hosted originals must explicitly cover storage and offline redistribution.
Credit, source and license must travel with shared material where required.
Keep confidential permission documents out of the public catalog and repository.
Review copyright separately before social sharing, commercial use or supplying
offline packs. The original hosted bytes are preserved; the alignment is display
metadata. Offline polygon downloads and social media export are future work.



## Photo positioning and map layers (v0.5.2)

From Add image or Edit, select **Set photo position & direction on map**.
Find an area or coordinate; the orange search result is only a reference.
In the full-screen positioning tool:

- Camera (C): tap or drag the photographer's original viewpoint.
- Site (S): optionally mark the subject / site independently.
- Direction (arrow): tap an aim point or drag the purple direction marker.
  The initial geographic bearing is calculated clockwise from true north.
  Alternatively, aim at the site, enter a heading, or adjust it by ±5°.
- Apply to photo transfers coordinates and heading to the form. Cancel does
  not change the form. Save locally to persist the record and revision history.

A changed pose is marked Approximate until manually verified. A direction
arrow is an estimated bearing, not a measured camera field of view. The
search result itself never implies a verified viewpoint.

Topographic remains the default. The map selector now includes OpenTopoMap,
Esri World Topographic, Esri satellite, Esri satellite with place labels,
OpenStreetMap, CARTO Voyager, and Esri World Street. Zoom reaches level 23:
beyond each layer's configured native zoom, Leaflet enlarges existing
raster tiles rather than fetching unavailable higher-resolution tiles.
The zoom indicator distinguishes digital enlargement. Providers may limit
coverage or access; CARTO may require an API key. These are online
pilot-use map views with attribution; no offline tile download or
redistribution rights are assumed.

