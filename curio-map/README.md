# Map (`curio.map`)

Shows photos on a world map by the location in their files. The map comes with the plugin, so nothing is sent or fetched while looking at it. The only connection the plugin makes is the download of street maps, when asked for.

## Install

1. Download `curio-map-<version>.zip` from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest).
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it.
3. Open **Map** in the sidebar.

## How it works

- The view shows assets whose files have a GPS position, which Curio reads into the fields **Latitude** and **Longitude**. Curio's search and Filter bar narrow them. **Display** sets the size of the pins and whether they show names, extensions, format badges and card fields. There is no sort order.
- **Ctrl** with the wheel changes the size of the pins, as over Curio's grid. Zooming the map, also by a pinch on a touchpad, leaves it as it is.
- Photos whose pins would lie on each other share one with their number. A click selects a photo or a whole group, Ctrl adds to the selection, a double-click opens the photo or comes closer to the group. A right-click opens Curio's own menu.
- A group taken at one place, which would never part, opens in Curio's grid, named after the nearest town on the map. Back returns to the map with its search and filters.
- The buttons at the top left come closer, move away, show all photos, show the photos of the area on screen in the grid, and download street maps.
- The world map ends at zoom 5: countries, larger towns, main roads. Closer than that it is only drawn larger. **Download street maps** adds every street down to zoom 14, a few kilometers around all photos or for the area on screen, and asks before it looks up the size at the site and again with the size before it starts. Berlin takes about 30 MB, the photos of one trip to a city 10 to 20 MB.
- Street maps come from the Protomaps build of OpenStreetMap at source.coop, as the parts of one large file that are needed. That server can tell which areas were asked for. They are kept in `plugin-data/curio.map/streets/` in Curio's app data directory, for every library, and removed in **Settings › Plugins › Map** or with the plugin.
- Names are shown in Curio's language where the map has them, with the fonts of the computer. The colors follow Curio's theme.
- The view starts where it was left. A search or filter without a photo in view moves the map to what was found.

## Files

| File | Holds |
|---|---|
| `js/archive.js` | The map format (PMTiles): reading tiles, and cutting a part out of a larger map |
| `js/style.js` | The look of the map in the theme's colors |
| `js/pins.js` | The pins |
| `js/groups.js` | Which photos share a pin at a zoom |
| `js/streets.js` | The downloaded street maps |
| `app.js` | The view |
| `settings.js` | The street maps in Settings |

## Development

`lib/` holds MapLibre and the other libraries at fixed versions, and the world map of 15 MB cut out of OpenStreetMap's data. `node get-lib.mjs` makes it anew.

## Licenses

MapLibre GL JS, PMTiles and the Protomaps basemap styles are BSD-3-Clause, fflate is MIT. The map data is © OpenStreetMap contributors under the ODbL, which asks for the credit shown on the map.
