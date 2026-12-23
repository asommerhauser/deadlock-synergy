Copied from deadlock-scrim-manager at f87e0ff (2026-12-23), so a fix there after a game update can be copied over again:

| Here | There |
|---|---|
| `game-state-builder.ts` | `apps/api/src/lib/game-state.ts`, importing `./game-state` instead of `@dsm/shared` |
| `demo-entities.ts`, `broadcast-dem.ts`, `string-tables.ts`, `subclass-names.ts` | `apps/api/src/lib/` |
| `game-state.ts`, `rotations.ts`, `lanes.ts`, `air.ts`, `game-metrics.ts`, `metrics.ts`, `objectives.ts` | `packages/shared/src/` (`game-metrics.ts` with changes not committed there yet) |
| `index.ts` | What `@dsm/shared` is here, for the map below |

Only that import and the lines the stricter type check here refuses are changed. `../feeder.ts` is `DemFeeder` from
`apps/api/src/lib/game-states.ts`. After copying a new version, raise `VERSION` in `../version.ts` so saved replays are read again.

The map viewer is copied too, into `src/map/site` under the paths it has in `apps/site/src`, so its imports still work:

| Here | Changed from there |
|---|---|
| `app/map/MapViewer.tsx` | Without its loading, header link and phone layout. Has the highlights menu, their marks over the scrubber, and starts on a given tick |
| `app/map/MapCanvas.tsx` | `cast` rings a clip's players and dims the rest, `home` is the view it opens on |
| `app/map/Versus.tsx`, `PlayerBuild.tsx` | Without what only the site knows: player roles, links to item pages |
| The rest of `app/map`, `app/components/ui` | As there |
| `app/stats`, `app/customs`, `app/tiles.tsx`, `app/Shell.tsx`, `app/api.ts`, `app/hooks` | Only the parts the map uses. Choices are kept in memory instead of the address |

Around it, `src/map` has what is this app's own: `Highlights.tsx`, `DeckMap.tsx` (the map in the looks), `MapWindow.tsx`, `assets.ts`
(items and abilities from deadlock-api), `norms.ts` (AIR, from the site) and `site.css` (the site's colours). Icons and the map's
picture are in `public/`, from `apps/site/public`.
