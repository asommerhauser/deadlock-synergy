# Deadlock Synergy: spec

A Windows app for Deadlock. Clip a moment from a replay, get every player's view of it starting on the same tick, switch between them, chop it up, slow it down, tag it, find it again, and export it as a normal or vertical video.

Everything runs and stays on your PC. Nothing is uploaded. Signing in to outeranomaly.gg is optional, and only lists its teams' tournament games.

Status: draft, 2026-12-23. Decided: Tauri, with React, TypeScript and CSS for the interface. Built so far: the games screen (download a replay, read it, open it), three looks for the workspace over a real match, the library, the clips screen, and presentations. Recording (`src-tauri/src/record.rs`) works in Deadlock. Its sound (`src-tauri/src/sound.rs`) is new, and a whole recording with it hasn't been tried in a replay yet. Game view and its 16:9 export (`src/sequence`) are built. The vertical export isn't. Nothing else here is decided or built. It replaces `docs/CLIPS_SPEC.md` in deadlock-scrim-manager, which put half of this on the site.

## What you can do

1. Open a replay and see its moments already listed, each thing that happened once: multikills, rift fights, bridge buffs (always, from the set-up before they drop), fights, ganks, objectives and kills. What else went on in a fight is said of that fight. The first is always the opening, 40 seconds with everyone on the zips to their lanes and all twelve views to pick from, listed by the lane each player played rather than the one they were given (`src/replay/opening.ts`). It starts at 0:02, as everyone is put back at their spawn when the clock starts. There is also always the end of the game as one longer moment, up to 2 minutes: from at least 40 seconds before the Patron falls, or from the start of the fights it came out of, to 6 seconds after (`src/replay/ending.ts`). Every other moment goes on 3 seconds past where its rules end it, for what comes just after the action (`src/replay/tail.ts`). One that was already saved, discarded, cut, noted, queued or recorded before there were tails keeps the end it had (`src/app/tails.ts`).
2. Pick a moment, set its start and end, and pick the players whose view you want. Those who had a part in it are picked for you: they died, had a kill or an assist, or did or took real damage there. Standing nearby doesn't count.
3. The app records each player's view from the replay.
4. Watch one view, or two to four side by side. Switch player without losing your place.
5. Edit: split, drop parts, choose the view and speed of each part.
6. Title it, tag it, and put it in folders and presentations.
7. Look through every game at once in the library, by player, hero, team, kind of moment and result, and search the clips you kept by those and by tag.
8. Export it, 16:9 or vertical. The vertical one fills in the tournament, title, player, items and map by itself.

## A clip

- Match, start tick, end tick, title, tags, tournament
- Views: one video per player, all the same length, all starting on the same tick
- Edit: a list of stretches, each with a view (or up to four on a split screen), a speed, on/off and whether the whole map is up, and freeze frames
- The kind of moment and the players in it, copied from the match timeline

The videos are never changed. An edit is only the list, so it is instant, can be undone, and one clip can have several edits. A clip can exist with no video: it then plays on the map, and it outlives the replay.

## The workspace's map and panels

The edges between a look's panels can be dragged, and a double-click puts one back. Sizes are kept on the PC, for each look. F puts the moment's map over the whole screen, and Esc closes it. A click on a player whose view is recorded, on any map of a look, goes to that view at the same moment.

**Map** in the bar is a mode of its own: the whole match on the scrim manager's map viewer, exactly as the site has it, with this app's own things in a strip under it. The strip has the match's highlights, and Make a clip (C), for anything nothing was found in:

- It begins as the 10 seconds on either side of what the map shows. Start here (I) and End here (O) put its ends at the playhead, or they are dragged on a close-up of the match, and Play clip (P) plays it through. It can be 1 second to 3 minutes long.
- Those who killed, helped, died or did real damage in it are picked for it, anywhere on the map, and can be changed. They are the views that can be recorded.
- Save clip keeps it on the Clips screen and stays on the map. Save and open goes to the look, to record and cut it. From then on it is among the match's moments, marked as a map clip. Removed from the Clips screen, it is gone from the match the next time that is opened.

The app's first screen, and a match, come up all at once: a cover waits for the recordings, pictures, map and names, for 8 and 15 seconds at most (`src/app/Cover.tsx`). A moment's recordings are also put up together when another is opened.

Every look has the same playback and cutting buttons, as symbols (`src/workspace/controls.tsx`), laid out as Deadlock's replay controls are: play between the frame steps, and the watching speed between a minus and a plus. `[` and `]` change that speed, as in Deadlock, and never the edit's. Split, join, slow motion, clear, drop, undo, redo and start over are at the left of the timeline. Dropping a stretch (X) has the clip skip it. Clearing one (Delete) leaves it in with nobody picked: it plays on the map until someone is.

- **Split (C, or S)** cuts at the playhead.
- **Join (Shift+C)** takes out the cut after the stretch the playhead is in, which says the view and speed of both. A double-click on a cut does the same there.
- **Slow motion (D)** makes the next two seconds a stretch at half speed. Its edges and speed can be changed after, and D in it puts it back. It is saved in the edit, so it plays slow in every look, on the Clips screen and in presentations. The watching speed goes on top of it and is never saved.
- **Freeze frame (E)** holds the last frame of the selected part, or of the stretch the playhead is in, for 3 seconds. It has its own place on every timeline, and its right edge is dragged to make it 0.2 to 60 seconds. E again, Delete with the playhead in it, or a double-click takes it out. To freeze an earlier frame, split there first. It lasts as long whatever the speed of its stretch, is silent, and counts towards the clip's length. It is kept by its frame (`holds` on a stretch), and one at the end of a stretch goes along when that cut is dragged.
- **Whole map in the middle (Shift+B)** puts all of our own map over the middle of the video, with the video still round it, for showing a set-up. It is for the freeze frame the playhead is in, the selected parts, or else this stretch, and grows in from the corner and back. A freeze frame made where it is up has it too. Unlike the minimap it is saved in the edit (`map`), so it also plays on the Clips screen and in presentations. It is on the video's own picture, over a split screen too, but not the grid.
- **Moving:** in the cutting room a stretch between two others can be dragged along the clip. Stretches always play in the match's order.
- **Split screen (Shift+click, Shift+1 to 9):** puts a player beside those on screen for this stretch, up to four, or takes them out again. A plain click goes back to one. Every view is shown whole, at half size: two side by side, three with the last under them, four in the corners. One is heard: the list beside the mute button picks whose, for as far as that player's part goes (`sound` on a stretch). On Auto it is the first who has sound at that moment, so one who waits to respawn, or was recorded without any, doesn't leave the split silent. A speaker by the name shows who it is. Views grow in and shrink away, those that stay growing or shrinking to their new place, both on a click and where the edit goes into or out of a split; from one player to another is a straight cut, also when it is one part of a split and as many stay on. It is saved in the edit (`with` on a stretch), so it also plays on the Clips screen and in presentations. The layout and movement are in `src/workspace/split.ts`. Names on the video are the players', not the heroes'.
- **Places on a split screen:** dragging one part of the video onto another has the two change places, for as long as the same players are on. The button in the corner of a part puts someone else there from the playhead on, and the others stay where they are: that is a straight cut. When players come and go, whoever stays is kept as near as can be to where they were (`arranged` in `lanes.ts`), and whoever goes shrinks away when nobody takes their place.
- **Picture in picture** (the button beside the grid's) shows another player in a small window above the map, for this stretch, with their name and hero on a bar along its top. Its list has everyone by side, with the lane they played. A click puts a player there in place of whoever was, or takes them away; Shift+click there, or anywhere a split is made, adds one more, and two or three are smaller, one above another. It is a split laid out another way (`inset` on a stretch), so sound, trimming, moving and saving are as for one, and it plays on the Clips screen, in presentations and in the video. The first player still fills the picture, with the names, watermark and minimap. When that player waits to respawn, or the whole map is up in the middle, the small window stays beside the map.
- **Alt is for the small window:** it does there what the same click or key without it does to the main view. Alt+click or Alt+1 to 9 on a player switches the window to them for all of its part, and on a track it is the window where the click was. On the one who is in it already, it takes the window away. Where there is none yet, theirs starts at the playhead (`altPick` in `deck.ts`). Alt+C cuts only the window at the playhead, Alt+Shift+C joins it to the one beside it, and Alt+Delete takes it away for its part.
- **Two layers:** the view that fills the picture and the small windows over it are changed apart. A click on a player, C, Shift+C, Delete, Shift+click, and dragging or trimming the main view's bar leave the small windows as they are, for as long as they were; the main view's part goes on under where they start and end. Only a view dragged over its own small window takes that away: where a player goes from the small window to the full picture, dragging that change left shortens the window's time and ends the other player's part there too. Clicking the player who is in the small window does nothing. The windows change only with Alt, their own bars, the picture in picture list, the buttons on the video, and P. Speed, freeze frames and dropping are of the time itself, so of both. (`setMain`, `trimMain` and `moveMain` in `lanes.ts`.)
- **On the video,** at its bottom right, are buttons for picture in picture and split screen. With one player on, either asks who to add; the lit one ends it, and the other changes to it. A click on the small window, or P, makes that player full screen. All of these are from the playhead to where what is on screen ends, and make the cut themselves (`fromHere` in `deck.ts`), unlike clicks on players, which are for the whole stretch. P on a split leaves its first player.
- **Where it changes:** once more than one player is on somewhere, the cutting room has a Screen row under the ruler, with where the clip is full screen, picture in picture or split. The blue handle at each change moves it for everyone at once. On a player's own bar, the parts in a small window are half filled, with a mark where they become small or full screen. A small window comes and goes with a movement, and one that becomes the whole picture grows from its corner to fill it; every other change to or from picture in picture is a straight cut.
- **One player of a split,** on their track in the cutting room: Shift+click where they are off puts them on for the whole part, Shift+drag puts them on or takes them off only for what is dragged over, and their chunk can be dragged along the clip, or by its ends, without moving anyone else. The edit is still a list of stretches, cut where someone comes or goes (`src/workspace/lanes.ts`); those cuts go again when nothing differs across them, and one made with C stays.
- **Selecting a player's bar:** in the cutting room a click on a bar selects that part of it, with a white edge, and the playhead stays if it is in there. While others are on screen too, split, join and clear are then only of that player, and their cut can be dragged or double-clicked out by itself (`only` on a stretch says whose cut it is). Speed and dropping are still everyone's, as they share the time. Esc, or a click off the bars, selects nothing.
- **Selecting several:** Shift+click on more bars selects them too, of any players and at any time in the clip, and on a selected one lets go of it. Clear, drop, join, slow motion and speed are then of them all at once, and one undo takes it back. Split cuts all the selected players who are on screen at the playhead. Join takes out the cuts between the selected parts, or else joins each to the one beside it. Dragging still moves one bar.
- **Right-click** on the tracks opens a menu with everything at the left of the timeline, for the bar under the pointer.
- **Start over** makes it one whole clip again. Undo brings the edit back.

## Names over the video

Three things can be drawn over a recording, each switched on its own and remembered. They are on the video's own picture (`src/workspace/overlay.ts`), so an export can have them too. Not over the grid, where they would be too small to read.

- **Names (T):** the tournament's logo and name in the middle, with the qualifier if it was one, each team's logo and name beside the game's top bar, and every player's name under their portrait, the one on screen lit. The bar has players by lane, then in the order they came to the server.
- **Watermark (W):** the player on screen with their team and its logo, between the queued item and the first ability.
- **Minimap (B):** our own map over the game's, in the same shape and about an eighth larger (`src/map/minimap.ts`). It is see-through, with what is behind it blurred so the game's map doesn't show as a second one. In the look of CompLock's: dark ground, plain marks, large heroes. The player on screen has a white ring and a light where they look, everyone has a short trail, and a cross marks where someone just fell. What is missing of a hero's health is dark, from the top, and each lane is tagged near both ends with its colour and letter (Y York, B Broadway, G Greenwich), as on the other maps. It keeps to the sight picked for the maps (V): an enemy out of sight is faint, where they were last seen. Pings aren't in the replay data, so they aren't on it. On from the start. The game's own map is still in the recording under it. While the player on screen waits to respawn it grows over the whole picture, with everyone's names and the time left, and shrinks back as they are up again. That goes by the replay, so recordings that still have the wait in them do it too. With the minimap off, the look's own map comes up instead where the wait was left out.

Names and logos come from outeranomaly.gg when signed in. A tournament without a logo has its series'. The app finds the tournament in the site's list, by match ID. Others are typed and picked under Name game on the Clips screen; a logo is kept by its team's name, for every game of theirs. Players' names on the site are kept by account and used everywhere in the app, over the video too. A nickname on the site belongs to the team that gave it, so the app asks as each team the account can open, and the nickname from a team in the match comes first. The open match is asked about again when the window is returned to; the in-game name is for a player the site has none for, and for recording, which follows a player by it. The places are measured on 16:9 recordings.

**What a game is called.** Everywhere a game or a clip's game is named, it is who played and which game of their series, then the tournament, its qualifier and the round, then the day: "NTMR vs YFP, game 1, Funhaver Tournament, Semi final, 12 Dec". A clip adds its time: "NTMR vs YFP, game 1 at 12:34, ...". What isn't known is left out, so a pub is "Match 157115250, 12 Dec". The year is said when it isn't this one. Clips are searched by all of it, and filtered by tournament. Over the video, the round and the game are written with the tournament's qualifier.

- **The day** is the site's start time for the match, which has private lobbies too, or else deadlock-api's (`matches/metadata`, no sign-in). A game downloaded from a list that shows its start keeps that. The games folder is in this order, newest first, and a replay nobody can date is listed by when it was downloaded, and says so.
- **The game of the series** is worked out from the site's list of one team's games: a series is the games two teams played back to back, each starting within 6 hours of the one before, as the site's brackets read them. Both teams have to be teams on the site.
- **The round** is only typed. The site works its brackets out on the tournament's page and stores none of it, and that page isn't asked for (it writes). Typed once, the round and a typed tournament go to the other games of the series that have none: the same two teams, started within 6 hours.
- All of it can be typed under Name game: tournament, round, game, day. What is typed stays over what the site says, and a field left empty is the site's to fill in again.

## Library

Every moment of every game that was read, to look through: all of one player's deaths, every rift a team won. It is separate from Clips. Nothing in it was chosen by anyone, and nothing goes from it to Clips until Save clip or Add to is pressed, or it is given a name or a tag. Clips made on the map are only on the Clips screen.

- With nobody chosen it has each thing that happened once. With a player or a hero chosen, multikills, kills, deaths, ganks and buffs are their own, each by itself, as in the cutting room's filter.
- Up and Down go through what is listed, and each plays as it is chosen. Open in workspace is for recording and cutting it.
- Games read by an older version of the app, or never read, are counted at the top with a button that reads them all.
- The list is kept in `found.json` and can always be made again from the games (`src/library`).

## Clips and presentations

The moments found in a game are for finding what is worth keeping, and stay in the workspace and the library. With a player picked in the cutting room's filter, multikills, kills, deaths, ganks and buffs are that player's own, each its own short clip (`src/replay/own.ts`); fights, rifts and objectives are those they had a part in.

The Clips screen has only the clips someone chose to keep, with Save clip in the workspace or the library, by putting a moment in a folder or a presentation, or by changing it: one that is merged, extended, cut, renamed or tagged is kept from then on, recorded or not. Only looking at another player's view keeps nothing, and neither does changing one that was discarded.

A right-click on a clip, or on a moment in the workspace or the library, opens a small menu: Rename and Tags. In the workspace it also has Players (who is in the clip), Split, and Undo merge for one that was merged. On several clips it has their tags, and in the workspace Merge. Delete is last, for one or several: in the workspace as below, on the Clips screen out of that, its folders and presentations. The library's menu has none, as it lists every moment of a game. The name and tags show wherever the moment is listed, in the workspace too. An empty name goes back to the title it was found with.

They are tagged by kind, multikill, objective, player, hero, team, winner and game. Tags of one group widen the list and tags of different groups narrow it. Folders can sit in sections, and a clip can be in several.

**Delete**, in the workspace's bar and in the right-click menu, takes a moment out of the lists there, the search and the next and previous keys, and off the Clips screen, its folders and presentations. The next moment opens. Its cuts and recordings stay. Undo comes up at once, and the bar lists what was deleted in the match, to bring back. It is kept in `clips.json` (`discarded`). The library still has it, as it has every moment of a game.

**Play all**, on the Clips screen, plays the clips in the list one after another, full screen, without making a presentation. With several selected it plays only those. They go in the order they were played: the oldest game first, by match ID, and each game from its start. Clips whose game isn't read are left out, and the button says how many it plays.

A presentation is slides in an order: clips from any games, and slides of only text. A slide's title and notes can differ from its clip's. Presenting is full screen and changes nothing in the clips.

| Key | While presenting |
|---|---|
| Right, Page Down, Enter | Next slide |
| Left, Page Up, Backspace | Previous slide |
| Space, R | Play or pause, start again |
| Comma, full stop | A tenth of a second back or on |
| J, L | Slower, faster |
| 1 to 9 | Another player's view |
| Shift+1 to 9 | That player beside those on screen, or out again |
| Alt+1 to 9 | That player in the small window, or out again |
| Alt+C, Alt+Shift+C, Alt+Delete | Cut the small window, join it, take it away for its part |
| M, N, Z, F | All slides, notes, whole map, full screen |
| T, W, B | Names, watermark, minimap |
| Shift+B | The whole map in the middle, here only |
| Esc | End |

## Game view and export

**Game view**, beside Present, has a presentation as one video: every clip with its cuts, one after another, and slides of only text for 4 seconds, or 1 to 15. Its scenes are in a row under the picture, as wide as they are long. Dragging one moves its slide, and a double-click opens the clip in the workspace.

A scene can be taken out of the video with its ✕ or Delete, and put back from the row below. It stays a slide of the presentation (`out` on the slide), so presenting still shows it.

- **Add scoreboard** puts a game's final scoreboard after the last of its clips, as two scenes with a crossfade between them (`board` and `page` on the slide, `src/sequence/board.ts`), with the site's names for the players and the teams' names, logos and colours. First the team stats: souls, SEER, lane priority, objectives, bridge buffs and the basics, summed as the site does. Then the players, a table for each team with one over the other in the same columns: K/D/A, souls with SEER, AIR, and otherwise only what the game itself counts, with the most of each in the game in its team's colour. With several games it asks which. Each shows for 8 seconds, or 1 to 15. AIR is only on it when the site can be asked. Rejuvenators aren't, as the replay doesn't always say who took one.
- **Between two scenes** is a cut, a crossfade or a fade through black, 0.2 to 3 seconds, picked at the mark between them and kept on the second slide (`join`). In a crossfade both scenes play, so the video gets that much shorter. A change takes at most half of either scene.
- **One stream.** `src/sequence/plan.ts` works out what every frame of the video shows, and `src/sequence/stream.ts` draws any of them on one 1920 x 1080 canvas: cuts, slow motion, freeze frames, split screens, names, watermark and maps. Game view shows that canvas and the export encodes it, so they can't differ. What grows and shrinks goes by the video's time there, not the wall clock. While watching, the clock waits for a frame that isn't decoded yet.
- Where nobody on screen was recorded, our own map is drawn over the whole picture. Game view says how much of that there is.
- Only the recordings of scenes near the playhead are open.
- **Theatre (F)** is the same over the whole screen. Space plays, Left and Right go 5 seconds, Up and Down a scene, comma and full stop a frame. M, T, W and B do as elsewhere.

**Export video** saves it as an MP4, 1080p at 60 frames a second, H.264 with AAC sound, in Videos\Deadlock Synergy. An older one is never written over. It has the names, watermark and minimap that are switched on, and its sound even when the app is muted. The picture is encoded on the graphics card at about 28 Mbit a second, some 210 MB a minute, and the sound is put together from the recordings by ffmpeg (`src-tauri/src/export.rs`): slow parts keep their pitch, slower than 0.25x is silent, and players and scenes cross over as in the app.

Tested on 2026-12-23 with real recordings (RTX 4070 SUPER): 49 seconds took 20, and 76 seconds with one scene of eight views took 41. The picture was on the same frame as the recordings, and the sound within 1 ms.

## How it's built

| Part | Built with |
|---|---|
| App shell | Tauri |
| Interface | React, TypeScript, Tailwind CSS. Video, map and timeline are drawn on canvas, outside React |
| Controlling Deadlock, recording, files | Rust |
| Reading replays | The site's existing TypeScript parser, run in the background |
| Library, tags, search | A JSON file in the app's data folder, `clips.json`: saved clips, folders, tags, presentations. The library's list is apart from it, in `found.json` |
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

So the video area stays in the browser engine. Not tested yet: on a weaker graphics card, or while Deadlock is running. If one of those fails, only the video area moves to native Rust. The test is `src/bench/VideoTest.tsx`.

## Recording the views

For each player: jump to just before the start, pause, follow that player, start recording, play, pause at the end tick, stop. Then the next player.

- **Time:** real time per view and about 10 seconds more. 19 seconds with 8 players took 3 minutes 52. Deadlock is busy meanwhile, so clips queue up and run when you say.
- **The queue:** Add to queue in the Record menu, Add to recording queue in a clip's right-click menu, or Add clips in the queue itself puts clips from any game in one list. Queue in the bar opens it: drag to reorder, ✕ to take one out, and a right-click picks whose views are recorded. Record all goes through it from the top, and what is added meanwhile is recorded too. A view that is done leaves the queue. A clip that fails is tried once more, for the views it still lacks, then stays with the reason while the others go on. Stopping it, or leaving Deadlock for the app, stops the whole queue and keeps what is left. Deadlock closing doesn't: it is started again (see Crashes). The PC and its screen are kept awake while it records. For a clip from another game the app opens that replay itself, with F11 from the one that is on. That hasn't been tried in Deadlock yet. The queue is kept on the PC (`src/app/queue.ts`).
- **Lining up:** each recording starts on a still picture with the HUD off. One command file turns the HUD on and lets the replay go, so the first frame that differs is the common tick. The log says which tick it paused on, and a view more than one tick out is refused. Eight 19 second views were never more than 2 frames apart by the match clock on screen, and didn't drift.
- **Extending:** a clip can be made longer afterwards, before its start or after its end, up to 3 minutes. It stays the same clip, never a second one. You tick whose views to record; the recorded ones are ticked to begin with. Only the new part is recorded, of everyone: a view that wasn't recorded before is black up to where the clip was extended, and the map plays there. Recording it from the Record menu gets the whole clip. A new end starts a second early so the HUD has settled, and is joined on without encoding the old part again. A new start goes on a second into the old part for the same reason, and the old part is encoded once more. The clip is still known by the start and end it was found with, so its notes, cuts, tags, folders, slides and recordings stay its own. Where a recording stops early, the map plays instead. The join is tested on cut-up recordings, not yet on a new one out of Deadlock. Extend and add to queue does the same later: the clip gets its new times at once, and the queue records only what that added, also of those who had no recording.
- **Players who aren't in the clip:** both menus list them under "Not in the clip", and none is ticked to begin with. Once one is recorded, they are listed with the clip's own players and marked as not in it. The clip's own list of players stays as it is.
- **Starting earlier:** a click or a drag on the strip of the whole match, before the clip, pulls the clip's start back to there, up to 3 minutes in all. The map plays it, as nothing is recorded. Record then starts at the playhead and ends where the clip does; with the playhead past the old start, it starts where the clip was pulled back to. Update clip or Record gives the clip these times. Only what its recordings lack is recorded.
- **The window on the strip:** the strip of the whole match shows the open clip as a window. A click on either end goes there; dragging an end moves it, with Shift finely. The clip itself stays as it is until Update clip, which gives it the window's times. A right-click has that too, and New clip, which makes one with the window's times, starting with those who did something in it. Clips can lie over each other, also with the very same times and other players. Esc puts the window back.
- **Rifts:** Deadlock seems to draw a rift's effects only when it plays the moment the rift comes, and a jump to after that leaves them out: clips that started before a rift was called show it, and those that started after it opened don't. So for a clip that starts while one is there, the replay is played from a second before it came, 8 times as fast, up to the clip (`past_rift` in `record.rs`). That is up to about 20 seconds more a take. Not when the match was paused in between, and if it doesn't work out the clip is recorded without. Not tried in Deadlock yet.
- **The end of the game:** Deadlock closes a replay by itself 10 seconds after the Patron falls, and a recording that is still going then is lost. So nothing is recorded later than 6 seconds after the fall (`closes` in `match.ts`), whatever the clip's end: a clip that goes on longer is recorded up to there, and one that starts after it can't be. Extending, the window and clips made on the map stop there too. Worked out from the replays; not tried in Deadlock yet.
- **Recording an edit again:** when a clip is cut and any player in the edit has no recording, or one that stops early, the Record menu lists only the players in the edit, with those ticked. Show everyone has the rest.
- **Merging moments:** dragging over a look's list of moments highlights them (Shift+click up to one, Ctrl+click one more), and a right-click has Merge: one clip from the start of the first to the end of the last, up to 3 minutes, with all their players, tags, folders and notes. Those it was made of go out of the lists, and Undo merge brings them back as they were. A plain click or Esc lets go of what is highlighted.
- **Splitting a clip:** Split makes two clips of the open one, before and after the playhead, each with its part of the cut and all tags, folders, players and notes. The whole one is with the deleted ones.
- **Recordings of other clips:** a player who isn't recorded for a clip is shown from another clip's recording when that has all of this clip in it, so split clips and ones inside a recorded clip have video at once. A merged clip is in none of its parts' recordings, so theirs are joined into its own (`join_view` in `record.rs`): each player's by the tick, one for as long as it goes on and then the next, with black where none has anything. Where the player is dead or the match paused that is left out, as in any recording. What is black between two of them is a gap, and with what is missing at either end it goes in the queue by itself, for those players only, so just that is recorded: a gap from a second before it to a second after, so the HUD has settled where they meet. The parts keep their recordings, for Undo merge. A merged clip is joined again whenever it is opened, which does nothing unless its parts have something it lacks. Joining is tested on a cut-up recording, and filling a gap not yet out of Deadlock.
- **Deaths:** only the first 2 seconds of a death are kept, enough for the picture to fade. The recording stops there, Deadlock jumps ahead, and another take starts 2.5 seconds after the player is back up. Between the takes the video is black and silent, and the app shows the map. The video is as long as the clip all the same, so the views still line up. A wait under 10 seconds is played and blacked out afterwards, as a jump takes about as long. If the player isn't back before the clip ends, the view is done 2 seconds after the death. Deadlock is told to follow the player 2 seconds before a take, so they are alive by then: told while Venator was still dead, it crashed, twice on 2026-12-23. The later start hasn't been tried in Deadlock yet. Older recordings keep the whole wait, also when they are extended. A death that a Rejuvenator ends isn't left out: the player gets up where they fell, three seconds later in every replay looked at, where the shortest wait to respawn is eight, so a death of up to five seconds is recorded and played like the rest (`REVIVE` in `match.ts`). No take starts in one, as nobody can be followed there: one that would starts 2.5 seconds after they are up (`alive_cuts` in `record.rs`). Recordings from before this have those seconds black, until they are recorded again. That hasn't been tried in Deadlock yet.
- **Pauses:** where the match was paused is never recorded, however short, and is black in the video as a death is. Playing a clip skips it, on the map too, and it doesn't count towards the clip's length or the longest a clip can be. It keeps its place on the timelines, hatched, so cuts and notes stay where they are. Not tried in Deadlock yet.
- **Interruptions:** a view is refused if the replay is paused by hand, or falls behind, while it is recorded. The ones finished before it are kept.
- **Choppiness:** Deadlock plays a replay less evenly the longer it has been open. On 2026-12-24 recordings made just after a start had under 1.7 stalls a second, and those made after an hour and more in one go had 2 to 7. So each recording is checked: with 2 or more, and Deadlock open for over 15 minutes, Deadlock is closed and started again and that view is recorded once more. The more even of the two is kept, and it goes on by itself after that. Apart from that, Deadlock is closed and started again before the next view once it has been open for 30 minutes (`FRESH` in `record.rs`), never in the middle of one. It is asked to quit, and ended after 20 seconds if it hasn't. Closing and starting it again has not been tried in a real recording yet.
- **Crashes:** Deadlock crashed 7 times in the recordings of 2026-12-23 and 24, each an access violation on its main thread in its own `client.dll`. Two were the HUD reading a player who wasn't there, from following someone who was dead (see Deaths), and haven't come back since that was changed. The other five read memory that was already freed, in one routine reached from the entity and sound code; the one whose log is left died in the middle of the jump back to the clip's start for the next player's view. Five of the seven came within 16 minutes of starting Deadlock, so being open for long isn't the cause. Every view needs that jump, so it can't be avoided, only got over: when Deadlock's window is gone, or has answered nothing for 10 seconds, while a view is recorded, Deadlock is started again and that view recorded once more, up to 3 times a clip. After that the clip counts as failed and the queue goes on to its second try or the next clip, starting Deadlock itself. The same when another window comes in front of Deadlock: it is brought back, unless that window is the app's, which is how a recording is stopped. If Steam doesn't bring Deadlock up within 2 minutes it is asked again, up to 4 times. The last 64 KB of Deadlock's console log and the name of its crash report are kept in `crashes` in the app's data folder, as the log is written over at the next start. Not tried in Deadlock yet.
- **Slow motion:** 60 fps looks smooth to about half speed. For slower, play the replay at half speed while recording. That doubles the time, and the sound would be slowed down with it.
- **Capture:** Windows' own screen capture, for the Deadlock window only, through ffmpeg 8 or later, which has to be installed. No OBS.
- **Sound:** what Deadlock plays and nothing else on the PC, by Windows' own recording of one program. It is timed by the PC's clock, as ffmpeg's first frames are, and put to the video afterwards. On a window that flashed and beeped at once the two were about 20 ms apart. The player you watch is heard, also in the grid. It follows the video's clock at any speed from 0.25x up, keeping its pitch, and is silent below that. Where the edit goes from one player to another their sounds cross over a quarter of a second: the next one starts unheard 1.5 seconds before the cut, so it is in step by then. Recordings made before 2026-12-23 have none; extending one adds silence for the old part.
- **HUD:** replay controls hidden before the replay opens, the player's HUD kept. The game's minimap shows what the player's team sees (`hud_minimap_spectator_fow_team_view_target_team`).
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
| Following a chosen player | Works: `spec_player` with the name in quotes, spaces included, also while paused. A jump puts the camera back, so it comes after |
| `demo_pauseatservertick` | Didn't pause. `demo_step_tick` plays a number of ticks and pauses exactly there |
| `echo` | Never reaches the log. `execing synergy_run` does, and is taken as the answer |
| Starting the game on a replay | Works: `steam -applaunch 1422450 +exec synergy_setup`, which also binds F11 |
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
- **Fog.** The map shows everyone by default, with a switch for only what that player's team could see. In the workspace the choice is beside the map: follow the player on screen (the default), either team whoever is on screen, or off, which shows everyone. Sides go by the names of the teams that played, where those are known, and Hidden King and Archmother otherwise.
- **Templates.** Colours, font, logo and which pieces show are saved as a template, so a tournament's clips match. Start with one layout.
- **Items and hero pictures** are kept on the PC and refreshed after a game update.

## Playback

- Keys 1 to 9 switch view. Recorded views come first; the others each have a button to record them.
- A grid of every recorded view. The list and the grid can be kept to one team.
- Speeds 0.1x to 2x, frame by frame, loop a stretch
- Map and stats beside the video, on the same clock
- Split, join, move, drop, change view, change speed

## Storage

- About 70 MB per view for 30 seconds at 1080p60. Six views is about 420 MB, and 1,000 clips like that about 420 GB, on your drive.
- You choose the folder and a size limit. Near the limit the app suggests what to delete. It never deletes a saved clip by itself.
- Raw recordings are deleted once cut.
- Proposed limits: 60 seconds and 12 views a clip.

## Going online

Only to download a replay, names and pictures, and to list teams and games from outeranomaly.gg when signed in there. The app only reads from the site. Nothing is sent about your clips. Opening a replay file, recording, editing and exporting work offline once the pictures are saved.

## Risks

1. **Following a chosen player** goes by name. A name with a quote, a semicolon or a backslash is refused, and two players with one name can't be told apart.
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
- Team voice: not looked at yet. The game's own sound is recorded.
- Should the most important moments record on their own after every match?
