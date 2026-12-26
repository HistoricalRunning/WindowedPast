# Windowed Past

A map-first historical photograph and past/present alignment web prototype.

- [Open the web app](https://historicalrunning.github.io/WindowedPast/)
- **User View:** discover nearby photographs, filter by period, and explore on the map.
- **Contributor View:** enter a location and historical and contemporary photographs, including source and rights information.
- **Admin View:** manage local drafts, edits, image alignment history, backups and publication exports.
- [Publishing and catalog format](data/README.md)

The public catalog is static JSON with separately hosted authorized images. Local
drafts are stored on the current browser. The view switch is not authentication
or authorization; repository access controls actual publication. No production
database, sign-in, automatic image recognition or complete offline packs yet.

## Location search (v0.4.2)

Search the catalog and enter latitude/longitude directly, or explicitly submit a place or address to the [Photon demo geocoder](https://github.com/komoot/photon). The demo endpoint is intended for very occasional pilot searches only and has no availability guarantee. Before broad public use, deploy a dedicated geocoder or arrange a suitable provider. No automatic requests on typing; recent results are cached in memory and requests are throttled. Device GPS coordinates are not included in the geocoder request. Map data © OpenStreetMap contributors.

The map shows your GPS position and the selected destination together with an updating straight-line distance and bearing. A dashed line is not a walking route. Open the destination in Google Maps or Waze for actual routing. In Admin View, Find location on map also lets you assign the chosen coordinates to the photograph viewpoint or site location.
