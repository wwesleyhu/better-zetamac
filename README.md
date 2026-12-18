# Better Zetamac

A keyboard-only mental-arithmetic trainer. Standard mode matches Zetamac exactly. Stats and records are kept separately for every config, and the app has no runtime dependencies. The design is in [better-zetamac-tdd.md](better-zetamac-tdd.md).

## Use it

```sh
npm install        # devDependency only: esbuild
npm run build      # → dist/index.html (single file, works offline from file://)
open dist/index.html
```

Keep `dist/index.html` in one fixed folder. Browsers tie `file://` storage to the file's location (Firefox keys it per file URL), so moving the file can make your history look empty. Use **Stats → Export** now and then as a backup.

On the Ready screen, pick a preset (click it, or press `1`–`9` / `↑↓`), then press **Enter** or click the **Start** button under the list.

On phones and tablets (any device whose main input is touch), small icon buttons appear in the top-left corner in place of the keyboard shortcuts: **Stats**, **Back**, **Exit** (✕, which abandons a running game) and **New game** (↻).

The iPhone number pad has no − or / key, so in Negatives and Fractions an extra key appears beside the answer box on touch devices. The − key toggles the sign, so you can tap it before or after the digits.

| Key | Ready / Results | Game | Stats |
|---|---|---|---|
| `R` / `Enter` | start | `R`: abandon + restart | — |
| `1`–`9` | choose preset (Ready) | answer digit | — |
| `S` | open Stats | blocked | back |
| `Esc` | Results → Ready | abandon → Ready | back |
| `T` | theme | theme | theme |

`↑`/`↓` also move the preset selection. Cmd/Ctrl/Alt combos and F-keys are never intercepted.

## Develop

```sh
npm test           # node:test unit tests for every pure module
npm run build      # fails if dist/index.html exceeds 100 KB
npm run check      # both
```

`src/` uses ES modules with JSDoc types and `// @ts-check`. `jsconfig.json` turns on strict checking in VS Code. To check from the CLI: `npx -p typescript tsc -p jsconfig.json`.

```
src/main.js        boot, screen router, keyboard map, input lock, game DOM loop
src/game.js        pure game engine (injected clock): completion vs abandon
src/gen/*.js       one pure generator per mode + registry (index.js)
src/presets.js     presets 1–9, canonical config, configKey (FNV-1a 32)
src/store.js       localStorage load/migrate/save, export/import merge
src/stats.js       sessions, daily, PRs, segments, latency, facts, heatmaps
src/model.js       weighted log learning curve, P(beat PR), ETA, calibration
src/charts.js      line / bar / heatmap SVG helpers
src/statsView.js   Stats screen
build.mjs          esbuild → inline into dist/index.html (+ PWA files)
```

## Deploy (v2, Vercel)

`vercel.json` runs `npm run build` and serves `dist/`. The build also writes `manifest.webmanifest`, `sw.js` (its cache name changes with every build) and PNG icons. The manifest link and service worker are added only when the page is served over http(s), so the `file://` version has no console errors. To move your history from the local file to the hosted app, use Export on the file, then Import on the site. Import is idempotent.

**Analytics:** on https the page calls `inject()` from `@vercel/analytics`, which esbuild bundles into the page. It loads `/_vercel/insights/script.js`. It counts one page view per visit. Turn it on in the Vercel dashboard under **Analytics → Enable**, then redeploy. The `file://` and local-server versions don't load it.

## Decisions where the TDD was silent or inconsistent

- **Abandon record shape:** §3.5 says `{ t0, k, elapsedMs, score }` and §6.2 says `{ t0, k, ms, s }`. The app uses the §6.2 schema.
- **Zetamac parity:** checked against Zetamac's own script. Each operation is picked uniformly from those enabled; `−` is `(a+b) − a` and `÷` is `(a·b) ÷ a`. Zetamac itself allows immediate repeats; this app blocks them, per §3.2.
- **Fractions:** operands are drawn in lowest terms, so `2/4` never appears, because answers must be reduced. Improper answers only (open question 3).
- **Decimals:** an operand like `{10, 1}`, which would display as `1`, is re-drawn, so every shown operand really has its decimal places.
- **Negatives:** every negative operand is in parentheses, including the first: `(−7) + 5`.
- **Mobile robustness:** while a game's tab is hidden, a small "pending abandon" record is written. If the page is then killed without `pagehide`, the next load turns it into an abandon. This is the only storage write that can happen during a game, and only while the tab is hidden.
- **Theme toggled mid-game:** it applies at once but is saved with the game record at the end, so there are still zero writes during play.
- **Timer start:** immediately on R/Enter, for Zetamac parity (open question 1). **Default target:** PR + 10, editable per config in the prediction panel (open question 2).
- **Stats → back** returns to the screen Stats was opened from (Ready or Results).
