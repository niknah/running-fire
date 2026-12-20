# RUNNING FIRE

A browser-based top-down tactical war game inspired by *Running with Rifles*.
You are one soldier inside a war that fights itself: AI armies spawn from their
bases, advance the frontline, capture flags, and hold ground with or without you.

Everything is plain HTML/CSS/JavaScript — no build step, no bundler, no external
assets. All audio is synthesized with the Web Audio API.

## Play it

[Play on web browser](https://niknah.github.io/running-fire/)


## Controls

| Key / Input | Action |
| --- | --- |
| `W A S D` | Move |
| Mouse | Aim / Fire |
| `Shift` | Sprint |
| `R` | Reload |
| `G` | Throw grenade |
| `E` | Pick up / use nearby item |
| Mouse wheel | Zoom |
| `Esc` | Pause / resume (multiplayer pause is local) |
| `Tab` | Hold for the multiplayer scoreboard |
| `M` | Mute |

## How the war works

- The valley has seven bases. Green starts west, rust-red starts east, and the
  middle three are neutral. In multiplayer you pick a side or let the server
  balance you.
- Standing in a base with a majority of your team flips it. Owned bases trickle
  in reinforcements; the frontline base spawns faster.
- Capture every enemy base to win. In single-player, losing every base ends the
  operation; in multiplayer the server starts a fresh round after a short
  intermission.
- You respawn at your team's front-most owned base after a short delay, so the
  fight keeps moving without you.
- Enemy skill scales with the threat level chosen on the menu
  (Recruit / Veteran / Elite).


## Run it

### Single-player (static hosting)

Any static file server works:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/>.

> Opening `index.html` directly via `file://` also works in most browsers.

### Multiplayer (authoritative server)

The multiplayer mode needs the included Node server, which serves the same
client and runs the battle simulation:

```bash
npm install        # installs ws (already present in node_modules)
npm start          # or: node server.js
```

Then open <http://localhost:8787/> (multiplayer) or
<http://localhost:8787/?solo=1> (single-player). Open the multiplayer URL in two
or more tabs, or from other machines at `http://<your-ip>:8787/`. `?mp=1` forces
multiplayer mode explicitly (useful when the client is hosted elsewhere).

- Pick a callsign and a team (Auto / Green / Red) on the menu, then **Join Battle**.
- The server owns the simulation: AI armies, bullets, captures, and respawns all
  run headlessly on the server. Clients send input and render snapshots.
- Real players are ordinary soldiers in the same battle, so AI fights alongside
  and against them.
- If the server is hosted separately from a static server, the client first tries
  `/ws` on its own origin, then falls back to `ws://<hostname>:8787/ws`.
- Pressing `Esc` opens a local pause menu, but the battle keeps running. There is
  no solo-style restart of a shared round; rounds reset automatically when one
  side takes the whole valley.
- Static hosts keep single-player as the default. The Node server defaults its
  root URL to multiplayer.

## Project layout

```
index.html          page shell, overlays, HUD DOM
css/style.css       military UI styling
js/utils.js         math, PRNG, geometry, SpatialHash, ObstacleIndex, NavGrid + A*
js/audio.js         synthesized WebAudio effects
js/world.js         procedural map, bases, props, pickups, baked terrain/minimap
js/entities.js      Soldier class (player control + AI), weapons
js/projectiles.js   bullets and grenades
js/game.js          game lifecycle, combat, capture, spawning, camera
js/ui.js            HUD, minimap, menus, death/result screens
js/render.js        world rendering and draw order
js/netclient.js     multiplayer client: WebSocket, snapshots, interpolation, events
js/main.js          input handling and solo/multiplayer bootstrap
server.js           authoritative Node server: static files + WebSocket + headless sim
```

## Multiplayer design

- `server.js` loads the shared simulation files into a Node `vm` with small
  browser stubs for canvas, `window`, `document`, `UI`, `AudioSystem`, and
  `Input`. The same `Game`, `Soldier`, `Bullet`, and `Grenade` classes run on
  both sides.
- Simulation runs at a fixed 60 Hz tick. Snapshots go out at 20 Hz; clients send
  input at 30 Hz.
- Snapshots contain players/self stats, all living soldiers, bullets, grenades,
  base capture state, pickup availability, corpses, decals, and one-shot events
  (shots, impacts, explosions, deaths, hits, captures, feeds, resets).
- The client rebuilds the map from the same seed, reconciles entities by id,
  interpolates positions, predicts nothing, and reproduces effects, audio, and
  feed messages from events.
- Teams auto-balance on join. Humans spawn at their team's frontline base, respawn
  after 4.5 seconds, and are excluded from AI reinforcement caps.

## Notes

- Pure canvas rendering with a baked half-resolution terrain layer.
- AI uses an A* navigation grid, spatial-hash senses, line-of-sight checks, and
  burst fire with wall-avoid steering.
- Vehicles are intentionally out of scope for this build.
