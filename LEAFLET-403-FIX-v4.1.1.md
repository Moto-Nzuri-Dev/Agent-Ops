# Leaflet 403 compatibility fix - v4.1.1

- Switched Leaflet CSS/JS delivery from unpkg to jsDelivr.
- Switched primary raster tiles to CARTO basemaps, with OpenStreetMap tile fallback after repeated tile errors.
- Updated Content Security Policy to permit jsDelivr and CARTO tile hosts.
- Improved route-service HTTP error reporting.

If the map still returns 403, inspect the failing request in browser DevTools > Network. The HTTP host/status distinguishes a blocked CDN, tile provider, OSRM request, or application API authorization failure. This patch does not bypass provider access controls.
