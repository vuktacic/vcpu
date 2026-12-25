# cpu.vuktacic.com

The vcpu showcase: the chip layout in 3D, lit by a gate-level simulation in the browser.
Vite and TypeScript. Run everything from `web/`.

## Develop

    npm install
    npm run dev

Edit `content.md` for the writeup, chip labels and cards, program names and visible help text.
Keep the HTML comment markers in place. Vite reads the file when serving and building the site.

Programs come from `../assembly/*.asm`. Add each new program and its inputs to `src/ui/programs.ts`
and give it a matching program section in `content.md`.

## Test

    npm test          # unit tests
    npm run check     # types
    npm run e2e       # browser tests

## Regenerate data

The files in `src/data` and `public/chip` are committed, because `runs/` is not.

    uv run scripts/extract.py --pdk <gf180mcuD dir> --oas <published tinytapeout.oas>
    python3 scripts/references.py --pdk <gf180mcuD dir>   # test fixtures

`public/og.jpg`, the picture shown when the site is shared, is a capture of the 3D view:

    npm run build && npm run preview    # leave running
    node scripts/og.mjs

## Deploy by hand

    npm run build
    npx wrangler deploy

`wrangler.jsonc` publishes `dist/` to the `vcpu` Worker at cpu.vuktacic.com. To roll back,
build and deploy the previous commit.
