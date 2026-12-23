# Deadlock Synergy: spec

A Windows app for Deadlock. Clip a moment from a replay, get every player's view of it starting on the same tick, switch between them, chop it up, slow it down, tag it, find it again, and export it as a normal or vertical video.

Everything runs and stays on your PC. Nothing is uploaded. Signing in to outeranomaly.gg is optional, and only lists its teams' tournament games.

Status: draft, 2026-12-23. Decided: Tauri, with React, TypeScript and CSS for the interface. Built so far: the games screen (download a replay, read it, open it), three looks for the workspace over a real match, the clips screen, and presentations, all without video. Nothing else here is decided or built. It replaces `docs/CLIPS_SPEC.md` in deadlock-scrim-manager, which put half of this on the site.

## What you can do

1. Open a replay and see its moments already listed, each thing that happened once: multikills, rift fights, bridge buffs (always, from the set-up before they drop), fights, ganks, objectives and kills. What else went on in a fight is said of that fight.
2. Pick a moment, set its start and end, and pick the players whose view you want. Those who had a part in it are picked for you: they died, had a kill or an assist, or did or took real damage there. Standing nearby doesn't count.
3. The app records each player's view from the replay.
4. Watch one view, or two to four side by side. Switch player without losing your place.
5. Edit: split, drop parts, choose the view and speed of each part.
6. Title it, tag it, and put it in folders and presentations.
7. Search every clip by player, hero, team, opponent, kind of moment, tag and result.
8. Export it, 16:9 or vertical. The vertical one fills in the tournament, title, player, items and map by itself.

## A clip

- Match, start tick, end tick, title, tags, tournament
- Views: one video per player, all the same length, all starting on the same tick
- Edit: a list of stretches, each with a view, a speed and on/off
- The kind of moment and the players in it, copied from the match timeline

The videos are never changed. An edit is only the list, so it is instant, can be undone, and one clip can have several edits. A clip can exist with no video: it then plays on the map, and it outlives the replay.

## Clips and presentations

The Clips screen lists the moments of every game that was read, tagged by kind, multikill, objective, player, hero, team, winner and game. Tags of one group widen the list and tags of different groups narrow it. Naming, tagging or filing a moment saves it. Folders can sit in sections, and a clip can be in several.

A presentation is slides in an order: clips from any games, and slides of only text. A slide's title and notes can differ from its clip's. Presenting is full screen and changes nothing in the clips.

| Key | While presenting |
|---|---|
| Right, Page Down, Enter | Next slide |
| Left, Page Up, Backspace | Previous slide |
| Space, R | Play or pause, start again |
| Comma, full stop | A tenth of a second back or on |
| J, L | Slower, faster |
| 1 to 9 | Another player's view |
| M, N, Z, F | All slides, notes, whole map, full screen |
| Esc | End |

## How it's built

| Part | Built with |
|---|---|
| App shell | Tauri |
| Interface | React, TypeScript, Tailwind CSS. Video, map and timeline are drawn on canvas, outside React |
| Controlling Deadlock, recording, files | Rust |
| Reading replays | The site's existing TypeScript parser, run in the background |
| Library, tags, search | Two JSON files in the app's data folder: `clips.json` is yours (saved clips, folders, tags, presentations), `found.json` lists every read game's moments and can be made again |
| Notes and cuts | A JSON file for each replay, in the app's data folder under `work` |
| Playback, editing, vertical preview | TypeScript, video decoded on the graphics card |
| Export | Drawn by the same code as the preview, encoded on the graphics card |

**Reading replays.** The site's parser already gives each player's position, facing, items, abilities, kills and deaths, plus objectives, waves and fog of war, by tick. It also has the rules for rotations and ganks. It is copied into `src/replay/site` and runs in a worker. A 36 minute match (371 MB) takes about 10 seconds the first time, and opens in under 0.1 seconds after that, so there is no need to rewrite it in Rust.

**Speed targets:**

- Four 1080p60 views play together with no dropped frames, never more than one frame apart
- Switching view: under 100 ms
- Recording doesn't noticeably lower Deadlock's frame rate
- Close to no processor use while sitting in the background

**Video test, 2026-12-23** (RTX 4070 SUPER, four real 1080p60 Deadlock recordings, three runs in Edge, then one inside the Tauri app):

| | Result |
|---|---|
| Four views at 0.25x, 1x and 2x | No skipped frames in Tauri or in the last two Edge runs. The first Edge run, on a new Edge profile, had one 154 ms hitch, cause unknown |
| In sync | Always the same frame number: nothing is drawn until every view has it |
| Opening a view that isn't already playing | About 35 ms typical, 89 ms worst |
| Jumping all four | About 135 ms typical, 400 ms worst |

So the video area stays in the browser engine. Not tested yet: with sound, on a weaker graphics card, or while Deadlock is running. If one of those fails, only the video area moves to native Rust. The test is `src/bench/VideoTest.tsx`.

## Recording the views

For each player: jump to just before the start, pause, follow that player, start recording, play, pause at the end tick, stop. Then the next player.

- **Time:** real time per view. 30 seconds with 6 players is at least 3 minutes, plus seeking. Deadlock is busy meanwhile, so clips queue up and run when you say.
- **Lining up:** each recording has a still picture at both ends. The start gives the common tick. The end shows whether the view drifted; if it did, record that view again.
- **Slow motion:** 60 fps looks smooth to about half speed. For slower, play the replay at half speed while recording. That doubles the time, and the sound probably can't be used.
- **Capture:** Windows' own screen and sound capture, for the Deadlock window only. No OBS.
- **HUD:** replay controls hidden, the player's HUD kept.
- **Deadline:** a replay may stop opening after a game update. The game does load "replay compatibility settings", so some may survive. Until tested, record before the next update.

### Controlling Deadlock

The app writes a small file of console commands. Deadlock runs it when one bound key is pressed, and the app reads the reply in the game's console log (`-condebug`). The app presses that key itself, only while Deadlock is the window in front, and only for replays, never in a live match.

Commands, all in the community command list: `playdemo`, `demo_gototick`, `demo_pause`, `demo_resume`, `demo_timescale`, `demo_pauseatservertick`, `citadel_spectate_topbar_player` (1 to 12), `spec_player`, `citadel_hide_replay_hud`.

| What | Known so far |
|---|---|
| `playdemo` | Works on this PC, build 10973 |
| Jumping to a tick | Works: about 80,000 ticks in about 4 seconds. The log says `Demo Skipping finished at tick …` |
| Key that runs a command file | Another project (Deadlock Director) reports that it works |
| `-netconport` | The same project reports that Deadlock ignores it |
| `-tools` | The same project reports a crash at startup |
| Following a chosen player | **Untested. Everything depends on it** |
| Loading code into the game, or `-insecure` | No. Anti-cheat risk |

## Vertical export

A 1080 x 1920 video for Shorts, TikTok and Reels, made from any clip in one click.

Modelled on Deadlock Night Shift's Short [a9K-T6aRwGE](https://www.youtube.com/shorts/a9K-T6aRwGE): banner on top, cropped gameplay, items and map under it. No casting, captions or chat.

```
+-----------------------------+  0
|   tournament logo or name   |
|         CLIP TITLE          |
+-----------------------------+  270
|                             |
|                             |
|          gameplay           |
|                             |
|                             |
+-----------------------------+  1130
| hero  PLAYER NAME      team |
| [item][item][item]  .-----. |
| [item][item][item] (  map  )|
| [item][item][item]  '-----' |
+-----------------------------+  1540
|     blurred gameplay        |
|  (Shorts puts its own text  |
|        over this part)      |
+-----------------------------+  1920
```

| Piece | Where it comes from |
|---|---|
| Tournament | Picked once per match from your saved list: name, logo, colours. None: the banner is just the title |
| Title | The clip's title |
| Gameplay | The recorded view, cropped to the middle 71% of its width. The crop can be moved for each stretch |
| Player, hero, team | The replay, for whichever view is on screen |
| Items | The replay, as held at that tick. An item bought during the clip appears as it is bought |
| Map | Drawn from the replay: all players, with the one on screen marked. Whole map or zoomed to the fight |

- **Drawn, not cropped.** The example appears to enlarge pieces of the broadcast picture. Ours come from replay data, so they stay sharp, and nothing is lost when the game's own map is cropped off.
- **Follows the edit.** When the edit cuts to another player, the name, hero, items and marked player change with it. In slow motion the map slows too.
- **Safe area.** In the example, YouTube's channel name and title cover part of the items. Ours keeps the bottom fifth free. The phone app's buttons down the right side still need checking.
- **Fog.** The map shows everyone by default, with a switch for only what that player's team could see.
- **Templates.** Colours, font, logo and which pieces show are saved as a template, so a tournament's clips match. Start with one layout.
- **Items and hero pictures** are kept on the PC and refreshed after a game update.

## Playback

- Keys 1 to 9 switch view. Grid of two to four.
- Speeds 0.1x to 2x, frame by frame, loop a stretch
- Map and stats beside the video, on the same clock
- Split, drop, change view, change speed

## Storage

- About 35 MB per view for 30 seconds at 1080p60, an estimate. Six views is about 200 MB, and 1,000 clips like that about 200 GB, on your drive.
- You choose the folder and a size limit. Near the limit the app suggests what to delete. It never deletes a saved clip by itself.
- Raw recordings are deleted once cut.
- Proposed limits: 60 seconds and 12 views a clip.

## Going online

Only to download a replay, names and pictures, and to list teams and games from outeranomaly.gg when signed in there. The app only reads from the site. Nothing is sent about your clips. Opening a replay file, recording, editing and exporting work offline once the pictures are saved.

## Risks

1. **Following a chosen player.** `spec_player` reportedly fails on names with spaces. The top bar number should avoid that. Untested.
2. **Views that aren't quite the player's own.** A replay follows the player. It may not show their exact screen.
3. **Private lobbies.** Replays we record ourselves are missing most ability icons. Use Valve's replay whenever there is one.
4. **Simulated key press.** No Valve rule found for or against it in replays. No one can promise it is safe.
5. **Game updates** can rename a command or change the replay format, and break the app until it is updated.
6. **Four views in sync** works on an RTX 4070 SUPER. Weaker PCs are untested.

## Order

1. **Prove it by hand.** In the console: open a replay, jump to a tick, follow three players by top bar number, while paused and after another jump. If this fails, views have to come from players' own recordings.
2. **Prove the speed.** Four 1080p60 videos in sync: passed inside Tauri. The parser on a full replay: about 10 seconds.
3. **Record.** One player, then several lined up.
4. **Library and playback.** Moments, titles, tags, search, switching views, editing.
5. **Export,** 16:9 and vertical.
6. **Later:** a hotkey to mark moments during a live game, Medal as another source of video, more vertical layouts.

The vertical layout needs only one video and one parsed replay, so it can be built any time after step 2, even if step 1 fails.

## To decide

- Just for you, or handed to other people later? That decides installers, signing and updates.
- Share the parser with the site as a package? It is a copy for now (`src/replay/site/README.md` says of what), so game updates need fixing twice.
- Sound: the game only, or team voice as well?
- Should the most important moments record on their own after every match?
