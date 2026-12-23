Copied from deadlock-scrim-manager at f87e0ff (2026-12-23), so a fix there after a game update can be copied over again:

| Here | There |
|---|---|
| `game-state-builder.ts` | `apps/api/src/lib/game-state.ts`, importing `./game-state` instead of `@dsm/shared` |
| `demo-entities.ts`, `broadcast-dem.ts`, `string-tables.ts`, `subclass-names.ts` | `apps/api/src/lib/` |
| `game-state.ts`, `rotations.ts` | `packages/shared/src/` |

Only that import and the lines the stricter type check here refuses are changed. `../feeder.ts` is `DemFeeder` from
`apps/api/src/lib/game-states.ts`. After copying a new version, raise `VERSION` in `../version.ts` so saved replays are read again.
