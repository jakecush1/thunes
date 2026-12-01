# Thunes

A 3D dance party in the browser for [The Thunes](https://www.thethunes.com/home) ([@the.thunes](https://www.instagram.com/the.thunes/)). Put up to eight dancers on a stage, give each one a character and a dance, pick a song, and tweak everything until it looks right. Built with three.js, TypeScript and Vite, with no UI framework.

The crew is led by Jack and Luc, and the music is the band's own: their albums *Practice* and *It's a par 3*. Next to them are placeholders generated in code: six characters, twelve dances and six synth tracks.

## Run it

```sh
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # typecheck + production bundle in dist/
npm run preview    # serve the production bundle
```

## What you can do

- **Dancers.** Add, remove, swap and clone dancers from the dock at the bottom. Click a dancer to select it; drag it to move it.
- **Dances.** Each dancer's dance is chosen independently of its character. Any dance plays on any character.
- **Per-dancer controls.** Position, rotation, scale, speed, phase offset, loop trim, mirror, shine, metal, tint, head/hand/foot size, shake, and a vertex warp effect.
- **Music.** The drawer at the bottom left lists the songs in two tabs: The Thunes' recordings, grouped by album, and the synth tracks. Dancers follow the song's tempo (this can be switched off).
- **Places.** Four settings with 3D scenery around the stage, built with photographic textures: a forest clearing (grass blades, bark and leaf-card trees), a city junction at sunset (photographed facades, asphalt, cars, signals), a desert (rippled sand, dunes, buttes, cacti) and a sailboat on the ocean, seen side-on. Each place draws its own ground. All four are loaded in the background when the app starts, so choosing one shows it at once.
- **Skies.** Four skies over a dance floor of tiles that light up on the beat, in colours that match the sky: stars, sunset, clouds and aurora.
- **Camera loop.** An auto-orbiting camera with lap time, height, aim and distance.
- **Dragging.** Drag a dancer to move it; drag anywhere else to orbit the camera.
- **Save and share.** Scenes are saved in this browser. A share link carries the whole scene in the URL, so no server is needed.
- **Undo and redo** for everything that changes the scene.

## Adding characters, dances and music

Content is added by whoever maintains the app, not by visitors: drop files into these folders and they appear in the app. [docs/ADDING-ASSETS.md](docs/ADDING-ASSETS.md) has the details.

| Folder | Formats |
|---|---|
| `public/assets/characters/` | `.glb`, `.gltf`, `.fbx` |
| `public/assets/dances/` | `.glb`, `.gltf`, `.fbx`, `.bvh`, or a `.json` dance scheme |
| `public/assets/music/` | `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.flac`, `.opus`, or a `.json` song pattern |

An optional `<file name>.meta.json` next to a file sets its display name, category (the album of a song), tempo and so on.

Characters are humanoid models in a T-pose or A-pose. One with a skeleton needs recognisable bone names: Mixamo, Ready Player Me, VRM/Unity-style, Unreal-style, Blender `.L`/`.R`, common BVH and 3ds Max Biped naming are recognised. One without a skeleton (a plain T-pose mesh, like Jack and Luc) gets a skeleton fitted when it loads. Dances are retargeted onto whichever character performs them.

`public/assets/dances/example-side-sway.json` is a small example of a dance written as data.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `1`–`8` | Select a dancer |
| Arrow keys | Nudge the selected dancer (hold Shift for bigger steps) |
| `[` `]` | Rotate the selected dancer |
| `Delete` / `Backspace` | Remove the selected dancer |
| `Cmd/Ctrl+D` | Clone the selected dancer |
| `Cmd/Ctrl+Z`, `Shift+Cmd/Ctrl+Z` | Undo, redo |
| `S` | Put all dancers back in step |
| `M` | Mute |
| `H` | Hide or show the interface |
| `Esc` | Close the top panel, then deselect |

## Project layout

```
src/
  types.ts, config.ts   shared contracts: state model, slider ranges, defaults
  core/                 store with undo, share-link encoding, saved scenes, preferences
  rig/                  canonical skeleton, bone-name recognition, normalising, retargeting, auto-rigging
  characters/           the placeholder characters
  dances/               the dance format, its compiler and the placeholder dances
  audio/                audio engine, beat clock, synthesiser, synth songs, tempo detection
  assets/               registry, model loaders, drop-in folder discovery
  stage/                renderer, skies, dance floor, lights, dancers, interaction, thumbnails
  stage/places/         one module per place (forest, city, desert, ocean) with its textures in assets/
  ui/                   design system, controls, shell and panels
lab/                    dev-only pages for inspecting one subsystem at a time (/lab/<name>.html)
scripts/e2e/            browser checks driven through the installed Google Chrome
scripts/vite/           the Vite plugin that discovers files in public/assets
tests/unit/             unit tests
public/assets/          the characters, dances and music that ship with the app
docs/ADDING-ASSETS.md   how to add content
```

## Tests

```sh
npm test            # unit tests
npm run e2e         # boots the app in headless Chrome and checks it renders without errors
npm run e2e:all     # every browser script (a few minutes)
```

The browser scripts use the Google Chrome installed on the machine; nothing is downloaded.

Some tests exercise real rigged models and are skipped unless `THUNES_FIXTURES` points at a folder containing them (`Xbot.glb`, `Michelle.glb`, `Soldier.glb`, `Samba Dancing.fbx`, `RobotExpressive.glb`, `pirouette.bvh` from the three.js examples). Those files are not part of this repository.

## Look and credits

The look follows the band's own material: their hand-painted logo, the fonts of thethunes.com, and the colours of their gig posters and film photos. Design tokens live in `src/ui/styles/tokens.css`.

- The Thunes logo (`src/ui/brand/thunes-logo.webp`) belongs to The Thunes.
- The songs in `public/assets/music/` are by The Thunes, all rights reserved: the 128 kbps streams of *Practice* and *It's a par 3* from [thethunes.bandcamp.com](https://thethunes.bandcamp.com/).
- Oswald and Lexend (`src/ui/fonts/`) are licensed under the SIL Open Font License 1.1; the licence texts are next to the font files.
- The ocean is three.js' `Water` object with its `waternormals.jpg` texture (`src/stage/textures/`), both from the MIT-licensed three.js examples.
- The ground, bark, leaf, rock and building-facade photographs come from [ambientCG](https://ambientcg.com) and are public domain (CC0). Each asset folder under `src/stage/places/assets/` and `src/stage/textures/` has a `CREDITS.txt` listing them. All geometry is generated in code.

## Known limits

- Draco-compressed glTF files are not supported; re-export without Draco or with Meshopt.
- Retargeting does not plant feet, so feet can slide slightly on characters whose proportions differ a lot from the dance's original rig.
- Tempos are folded into 80–160 BPM. Set `bpm` in a sidecar file if a song plays at half or double the tempo you want.
- The band's songs are live recordings, so their tempo drifts: dancers follow a song's average tempo and do not hit every beat.
- A song is downloaded and decoded the first time it plays, so it starts a moment after it is chosen. Songs loop.
- The music adds about 76 MB to the repository and to a deployment. A visitor downloads a song only when it plays.
