# Vendored code: Tiny Tapeout GDS viewer

- Source: https://github.com/TinyTapeout/tinytapeout_gds_viewer
- Commit: `50b04ad4fa5bcee51a8fb48c96289ad4fc6abfdb`
- Authors: the Tiny Tapeout GDS viewer contributors
- Licence: Apache-2.0, see `LICENSE` in this directory

## Unchanged files

`gds_processor.js`, `gds_processor.wasm`, `gds_processor_worker.js`, `defines.js`

`gds_processor.wasm` is the upstream prebuilt binary. Upstream builds it from its `gds_processor/`
directory together with [gdstk](https://github.com/heitzmann/gdstk),
[qhull](https://github.com/qhull/qhull) and [CDT](https://github.com/artem-ogre/CDT), which keep their
own licences. `web/public/licenses.txt` ships all of the texts with the site.

## Changes

- `gds_data.ts`, from `src/GDS_data.js` and the worker message handling in `src/viewer.js`: rewritten in
  TypeScript. It returns plain data for one file, ends the worker afterwards and reports errors and
  timeouts. Lines, labels, statistics and the node tree are dropped.
- `layers.ts`, from `src/pdk_layers.js`: only the GF180MCU layers that are drawn, without colours. The
  n-well and the layers above Metal4 are dropped.
- `../scene.ts`, from the instancing in `buildScene()` in `src/viewer.js`: one merged geometry and draw
  call per cell type with our own shaders. Wires come from `wires.bin` instead of the top cell's geometry.
- Not included: the menus, drop zone, file picker, URL loading, section view, keyboard shortcuts,
  selection and highlighting, statistics panel, other process kits and the page itself.
