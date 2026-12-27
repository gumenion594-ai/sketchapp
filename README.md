# Sketchapp

A personal drawing and animation app for an Android tablet (Lenovo Tab Pen Plus) and a Windows PC.
No AI, no paywalls, works fully offline.

- **Web test version** (for trying things while it's being built): https://gumenion594-ai.github.io/sketchapp/
- **Final app**: an installed Android APK and Windows installer, built with [Tauri 2](https://v2.tauri.app) from the same code.

## What works now (version 0.1)

- **Library**: collections, new canvas documents with size presets, rename, move between collections, Trash with restore.
- **Canvas**: red outline around the exported area, a working area around it that is saved but not exported.
- **Pens**: Pen, Pencil, Inker, Highlighter with pressure, size, opacity and smoothing. Eraser.
- **Pen buttons**: the pen's eraser button erases, the barrel button picks a colour.
- **Gestures**: the pen draws, one finger does nothing (palm rest), two fingers pan, zoom and rotate,
  two-finger tap = undo, three-finger tap = redo. On PC: mouse draws, wheel zooms, Space or middle button pans.
- **Objects**: Canvas, Background color, Drawing, Color, Group. Children are clipped to their parent
  (a Color inside a Drawing colours its lines). Eye on every object, long-press an eye to solo,
  "Cannot be hidden by parent", Reference (left out of exports), opacity, blend modes, previews.
- **Move tool**: tap an object to select it, drag to move it.
- **Undo/redo**: 100 steps per open document.
- **Object view**: shows only the selected object, big on the screen, on a checkerboard. You can still draw, erase and edit it; tap another object to switch, × to go back.
- **Export view** and **Export** to PNG or JPG.
- Saves automatically.

## Keyboard (PC)

B pen · E eraser · I colour picker · V move · O object view · [ ] size · 0 fit · Ctrl+Z undo · Ctrl+Y / Ctrl+Shift+Z redo

## Developing

```bash
npm install
npm run dev          # web version at http://localhost:5173
npm run tauri dev    # desktop app window
```

Building the installed apps (later):

```bash
npm run tauri build                 # Windows installer (run on Windows)
npm run tauri android init          # once, needs Android Studio / SDK
npm run tauri android build --apk   # Android APK
```

## Layout

- `src/model` – object tree and document types
- `src/engine` – tiles, pens, renderer, undo
- `src/store` – storage (browser storage now; project files in the installed app later)
- `src/ui` – library, editor, menus
- `src-tauri` – the Tauri 2 native shell

## Brush credits

Some brush tips and the pencil paper texture (in `public/brushes/`) come from
[David Revoy's Krita brush kit](https://github.com/Deevad/deevad-krita-brushpresets),
licensed under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) — credit:
David Revoy, www.davidrevoy.com. They were converted to alpha masks for Sketchapp.

## Material credits

The textures in `public/materials/` are made from CC0 (public domain) files: Cardboard001, Foil001,
Metal047A and Wood026 by [ambientCG](https://ambientcg.com), and the studio reflections from
Brown Photostudio 02 by [Poly Haven](https://polyhaven.com). They were resized, and the cardboard recoloured.

## Design document

What the app does, how it is designed and what is built so far: [docs/design.md](docs/design.md).
