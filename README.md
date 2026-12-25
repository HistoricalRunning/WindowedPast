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
