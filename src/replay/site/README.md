Copied from deadlock-scrim-manager at f87e0ff (2026-12-23), so a fix there after a game update can be copied over again:

| Here | There |
|---|---|
| `game-state-builder.ts` | `apps/api/src/lib/game-state.ts`, importing `./game-state` instead of `@dsm/shared` |
| `demo-entities.ts`, `broadcast-dem.ts`, `string-tables.ts`, `subclass-names.ts` | `apps/api/src/lib/` |
| `game-state.ts`, `rotations.ts`, `lanes.ts`, `air.ts`, `game-metrics.ts`, `metrics.ts`, `objectives.ts` | `packages/shared/src/` (`game-metrics.ts` with changes not committed there yet) |
| `index.ts` | What `@dsm/shared` is here, for the map below |

Only that import and the lines the stricter type check here refuses are changed, and `seat` is added to a player
(`game-state.ts` and `game-state-builder.ts`), for the order of the game's top bar. `../feeder.ts` is `DemFeeder` from
`apps/api/src/lib/game-states.ts`. After copying a new version, raise `VERSION` in `../version.ts` so saved replays are read again.

The map viewer is copied too, into `src/map/site` under the paths it has in `apps/site/src`, so its imports still work:

| Here | Changed from there |
|---|---|
| `app/map/MapViewer.tsx` | Without its loading and phone layout. Starts on a given tick, marks the clip being made on the scrubber, gives its playback to what is under it, and drops the title and the menus' counts under 1200px and the logos under 1100px. Otherwise it is to look exactly as there |
| `app/map/MapCanvas.tsx` | `cast` rings a clip's players and dims the rest, `home` is the view it opens on, `picks` and `onPick` are the players a click picks. Missing health is dark over a hero, and the lanes are tagged with their colour and letter (`lifePart` and `laneTag` in `state.ts`, and in the key in `MapViewer.tsx`) |
| `app/map/Versus.tsx`, `PlayerBuild.tsx` | Without what only the site knows: player roles, links to item pages |
| The rest of `app/map`, `app/components/ui` | As there |
| `app/stats`, `app/customs`, `app/tiles.tsx`, `app/Shell.tsx`, `app/api.ts`, `app/hooks` | Only the parts the map uses. Choices are kept in memory instead of the address |

Around it, `src/map` has what is this app's own: `ClipStrip.tsx` (the strip under the map viewer), `range.ts` (the clip being made there), `Highlights.tsx`, `DeckMap.tsx` (the map in the looks), `FullMap.tsx` (it over the whole screen), `MapWindow.tsx`, `assets.ts`
(items and abilities from deadlock-api), `norms.ts` (AIR, from the site) and `site.css` (the site's colours). Icons and the map's
picture are in `public/`, from `apps/site/public`.
