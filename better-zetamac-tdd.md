# Better Zetamac — Technical Design Document

| | |
|---|---|
| **Doc ID** | TDD-BZ-2026-001 |
| **Owner** | Wesley Hu |
| **Status** | Draft v1.2 (accent → chrome blue; deep variant in light mode) |
| **Date** | 2026-12-16 |
| **Ship plan** | v1 = single local HTML file → v2 = Vercel (PWA) |

---

## 0. Guiding principle

**This is a simple trainer with metrics. It is not an analytics platform.**

Every decision below is checked against three rules:

1. **The game screen shows only the equation and the input.** Timer and score are faint. Nothing else is drawn while a game is running.
2. **Stats are a separate, on-demand view.** They are computed only when opened and drawn as hand-written SVG. There is no chart library.
3. **No runtime dependencies.** One HTML file under 100 KB, plain JS, data in `localStorage`.

If a feature can't be built inside these rules, it's out of scope.

---

## 1. Goals / non-goals

### Goals
- Exact Zetamac parity for the Standard preset, so scores are comparable with real Zetamac and firm screens.
- Fast, keyboard-only loop: **R** resets/restarts instantly and input is locked to valid answer keys.
- **Only completed games count** toward records, stats and predictions. Abandoned games go to their own log.
- Stats recorded **per config**: every distinct setting combination has its own records.
- The stats you named: session averages, daily averages, PR progression, days between PRs, PR size.
- One transparent prediction model with its working shown.
- Extra modes: Negatives, Decimals, Percentages, Ratios, Fractions.
- Sleek UI inspired by Claude's desktop app. Light and dark themes.

### Non-goals (v1)
- Accounts, cloud sync, leaderboards, multiplayer
- Difficulty ladders, auto-generated daily plans, ghost/pace racing
- Recording every keystroke (per-problem latency is enough)
- Sound, animations on correct answers, achievements
- A mobile on-screen keypad (possible later)

---

## 2. Delivery & architecture

### 2.1 Phasing
| Phase | Target | Notes |
|---|---|---|
| **v1** | `dist/index.html` opened locally | Inline CSS and JS, works offline, no server |
| **v2** | Vercel static deploy | Same file plus `manifest.webmanifest` and a ~20-line service worker for offline/installable use |

### 2.2 Source layout

The source is ES modules so the logic can be unit-tested. A single build step inlines everything into one HTML file.

```
better-zetamac/
├─ src/
│  ├─ main.js          # boot, screen router, keyboard map
│  ├─ game.js          # game loop, timer, answer checking
│  ├─ gen/             # one generator per mode (pure functions)
│  │  ├─ standard.js  negatives.js  decimals.js
│  │  ├─ percent.js   ratios.js     fractions.js
│  ├─ presets.js       # preset definitions + configKey()
│  ├─ store.js         # localStorage load/save, export/import
│  ├─ stats.js         # all derived stats (pure)
│  ├─ model.js         # prediction model (pure)
│  ├─ charts.js        # 3 tiny SVG helpers: line, bars, heatmap
│  ├─ rng.js           # seeded PRNG (mulberry32)
│  └─ style.css
├─ test/               # node:test unit tests for gen/, stats, model, game logic
├─ build.mjs           # esbuild bundle → inline into dist/index.html
└─ package.json        # devDeps only: esbuild
```

- **Why not plain `<script type="module">` files?** Chrome blocks module scripts loaded from `file://`, so v1 must be one inlined file.
- **Why not TypeScript?** It adds tooling weight for little gain at this size. Use JSDoc types plus `// @ts-check` in VS Code instead.
- **Size budget:** under 100 KB for `dist/index.html`, unminified. The build fails if it goes over.

### 2.3 Screens (4)
```
 Ready ──R/Enter──▶ Game ──timer ends──▶ Results ──R──▶ Game
   ▲  │               │ R → new Game (old one logged as abandoned)
   │  S               │ Esc → Ready (logged as abandoned)
   │  ▼               
   └─ Stats (Esc/S back)
```

---

## 3. Game engine

### 3.1 Loop
1. `start(config)`: seed the RNG with `Date.now()`, set `t0 = performance.now()`, show the first problem, focus the input.
2. On every `input` event: normalize `input.value` and compare it with the problem's precomputed canonical answer. If they match:
   - record `[prompt, ms]`, where `ms = now − problemShownAt`
   - `score++`
   - clear the input and show the next problem. This is a single `textContent` swap with no transition.
3. The timer is a `setTimeout` chain aligned to whole seconds and only updates the timer text. At `t0 + duration` the game ends; any input after that moment is ignored.
4. On end: build the game record, save it (the only time storage is written), then show Results.

### 3.2 Problem generation rules
- Generators are pure: `gen(config, rng) → { prompt, answer }`, where `answer` is the canonical string.
- **No immediate repeats:** if a new problem's prompt matches the previous one, generate again.
- All decimal and fraction arithmetic uses **scaled integers** or **numerator/denominator integers**, never floats.

### 3.3 Input lock
- A `keydown` handler on `window` calls `preventDefault()` on every key **without modifiers** that isn't on the current mode's whitelist.
- Combinations with Cmd, Ctrl or Alt are passed through, so Cmd+R reload and Cmd+Q still work. The browser can't block Cmd+W anyway.
- `paste`, `drop` and IME composition are blocked on the input.
- If the input loses focus during a game, it's focused again on the next frame. Clicking the theme toggle also returns focus to the input.
- Backspace is always allowed and isn't tracked.

| Mode | Allowed answer keys |
|---|---|
| Standard, Ratios, Percentages | `0–9` `Backspace` |
| Negatives | `0–9` `Backspace` `-` (first character only) |
| Decimals | `0–9` `Backspace` `.` (at most one) |
| Fractions | `0–9` `Backspace` `/` (at most one) |

### 3.4 Global keys
| Key | Ready / Results | Game | Stats |
|---|---|---|---|
| `R` | start game | abandon + restart the same config | — |
| `Enter` | start game | — | — |
| `Esc` | — | abandon → Ready | back |
| `1`–`9` | choose preset (Ready only) | (an answer digit) | — |
| `S` | open Stats | blocked | back |
| `T` | toggle theme | toggle theme | toggle theme |

`R`, `S` and `T` can never be part of an answer, so they never conflict with typing.

### 3.5 Completed-only rule
- A game is **completed** only when the timer reaches its full duration.
- Any other exit (R, Esc, closing the tab, reloading) adds an entry to `abandons[]`: `{ t0, k, elapsedMs, score }`. To catch tab closes, a `pagehide` handler writes the abandon record.
- Abandoned games never appear in records, averages, PRs, model fits or fact stats. Their only effect is the abandon rate.

---

## 4. Modes & generators

`[a..b]` means a closed integer range.

### 4.1 Standard (Zetamac parity)
| Op | Rule |
|---|---|
| `+` | `a, b ∈ [2..100]` |
| `−` | addition run backwards: `(a+b) − a = b` |
| `×` | `a ∈ [2..12], b ∈ [2..100]` |
| `÷` | multiplication run backwards: `(a·b) ÷ a = b` |

Duration 120 s. Each operation is enabled or disabled per config, and ranges can be edited in Custom.

### 4.2 Negatives
- `+` and `−`: `a, b ∈ [−100..100] \ {−1, 0, 1}`
- `×`: `a ∈ [−12..12] \ {−1,0,1}`, `b ∈ [−100..100] \ {−1,0,1}`
- `÷`: multiplication run backwards
- Negative operands are shown in parentheses, e.g. `7 × (−8)`. The minus sign is the true `−` (U+2212), while the answer is typed with `-`.

### 4.3 Decimals
Each number is stored as `{ m: mantissa, d: decimal places }`, so `0.05 = {5, 2}`.
- `×`: `m₁ ∈ [2..12]`, `m₂ ∈ [2..100]`, `d₁, d₂ ∈ {0,1,2}` with at least one non-zero. This is Zetamac's multiplication shifted by powers of ten, e.g. `0.05 × 0.12 = 0.006`.
- `÷`: multiplication run backwards, e.g. `0.006 ÷ 0.05 = 0.12`.
- `+`: `m ∈ [1..999]`, `d ∈ {1,2}` for each operand, e.g. `3.4 + 0.75`.
- `−`: addition run backwards, so answers are never negative.
- **Canonical answer:** trailing zeros removed, no trailing dot, and a leading `0` before the point (`0.006`, `10`, `1.5`).
- **Normalizing what you type:** a leading `.` gets a `0` added in front, so `.006` is treated as `0.006`. Answers are always exact, with no rounding.

### 4.4 Percentages
Percentages are always whole numbers, and so are answers. There are three forms, chosen at random:

| Form | Example | Answer |
|---|---|---|
| `p% of n` | `15% of 240` | 36 |
| `a is what % of n` | `36 is ?% of 240` | 15 |
| `a is p% of ?` | `36 is 15% of ?` | 240 |

How problems are generated: `p ∈ [1..100]`, and `n = k · 100/gcd(p,100)` with `n ≤ 1000`, so that `a = p·n/100` is always a whole number.

### 4.5 Ratios
- `a:b = c:?`, where `a, b ∈ [2..12]`, `k ∈ [2..12]`, `c = a·k`, and the answer is `b·k`.
- The missing term can be in any of the four positions, e.g. `? : 5 = 12 : 20`.
- Answers are always whole numbers.

### 4.6 Fractions
- Operands are proper fractions `x/y` with `y ∈ [2..12]` and `x ∈ [1..y−1]`.
- Operations: `+`, `−` (addition run backwards, so answers are never negative), `×`, `÷`.
- **The answer must be in lowest terms.** Improper fractions are allowed (`7/6`). A whole-number result is typed as the integer (`2`, not `2/1`).
- Displayed as `3/4 + 5/6`. The slash is styled with thin spaces, and stacked fractions aren't used.
- Canonical answer: `p/q` reduced by the gcd, or `p` if `q = 1`.

> **Auto-advance note:** the game moves on only when the input **exactly equals** the canonical answer, which works the same way as Zetamac. Typing `6/8` when the answer is `3/4` won't advance, which is intentional: it trains reducing fractions.

---

## 5. Presets

A small set where each preset trains something different. Number keys 1–9 choose a preset on the Ready screen.

| # | Preset | Config | Why it's worth having |
|---|---|---|---|
| 1 | **Standard** | Zetamac default, 120 s | The benchmark; the main score to track |
| 2 | **Tables Sprint** | `×` only, `[2..20] × [2..20]`, 60 s | Builds multiplication-fact recall beyond 12×; the biggest single speed gain |
| 3 | **Division Focus** | `÷` only, Zetamac ranges, 60 s | Division is usually the slowest operation; isolates it |
| 4 | **Weak Facts** | 60 s, 70% drawn from your 20 slowest Standard facts | Targeted practice built from your own data (§7.6) |
| 5 | **Negatives** | §4.2, 120 s | Sign handling |
| 6 | **Decimals** | §4.3, 120 s | Keeping track of the decimal point |
| 7 | **Percent & Ratios** | §4.4 and §4.5 mixed 50/50, 120 s | Proportional reasoning, which comes up in market-making style tests |
| 8 | **Fractions** | §4.6, 120 s | Finding common denominators and reducing |
| 9 | **Custom** | user-edited: modes, operations, ranges, duration | Covers everything else |

Presets considered and left out: 30-second sprint and 5-minute endurance (use Custom duration instead), and mixed "everything" mode (results too noisy to compare).

---

## 6. Data model & storage

### 6.1 Config key
`configKey = fnv1a32(canonicalJSON({ mode(s), ops, ranges, durationS }))`, written as 8 hex characters.
- Two games are comparable **only if their keys match**. This is how per-config stats work.
- Changing anything in Custom produces a new key, and therefore a separate set of records.

### 6.2 Schema (`localStorage["bz:v1"]`)
```js
{
  v: 1,
  settings: { theme: "system"|"light"|"dark", lastPreset: 1,
              targets: { [configKey]: 80 } },
  configs:  { [configKey]: { name, mode, ops, ranges, durationS } },
  games: [{
    id: "g_lq3x…",        // timestamp-based, unique
    k:  "a1b2c3d4",        // configKey
    t0: 1765860000000,     // epoch ms, start
    t1: 1765860120000,     // epoch ms, end
    s:  47,                // score
    pred: [44.1, 3.2],     // model μ, σ shown before this game (null if none)
    p:  [["7×8", 812], ["63−28", 1430], …]   // [prompt, ms]
  }],
  abandons: [{ t0, k, ms: 41230, s: 16 }]
}
```

### 6.3 Size and limits
- One problem takes about 18 bytes of JSON, so a 120 s game is roughly 1 KB. The ~5 MB `localStorage` limit is about **5,000 games**, which is years of normal use.
- At 80% full, a non-intrusive note appears on the Stats screen: "Storage 80% — export a backup."
- Storage is written **only at game end or on abandon**, never during a game.

### 6.4 Export / import
- **Export:** downloads `better-zetamac-YYYY-MM-DD.json` containing the full store.
- **Import:** merges into the current store, removing duplicate games by `id` and abandons by `t0+k`, then validates `v`.
- **This is how data moves from v1 to v2.** The local file and the Vercel site have different storage origins, so their data isn't shared. Export from the file, then import on the site.
- **`file://` caveat:** browsers handle `localStorage` for local files differently. Keep `index.html` in one fixed folder, and export now and then. Verify persistence in your browser during M1.

### 6.5 Migrations
The `v` field is a version number. `migrate(store)` runs on load and upgrades the store one version at a time. There's nothing to migrate in v1.

---

## 7. Stats

Everything is computed when the Stats screen opens, from the `games` array filtered by the selected `configKey`. All functions are pure and live in `stats.js`. Each game's score is `s`.

### 7.1 Summary row
`PR` · `last-10 avg` · `today avg` · `current session avg` · `games completed` · `abandon rate = abandons / (abandons + completed)`

### 7.2 Session averages
- Games are sorted by `t0`. A **new session** starts when `t0 − previous t1 > 60 min`.
- Table columns: date/time · games · avg · best · Δ avg vs previous session.

### 7.3 Daily averages
- Games are grouped by the local calendar date of `t1`.
- Shown as a bar chart (avg per day, with games-per-day as a faint second series) and a small table of the last 14 days.

### 7.4 PRs
Go through the games in time order. A **PR** is any score that beats the previous best. The first game sets the baseline.

| Derived field | Definition |
|---|---|
| PR progression | step line of best-so-far over time, drawn on the score history chart |
| Days between PRs | `(t1ᵢ − t1ᵢ₋₁) / 86 400 000`, one decimal place; plus mean and median |
| PR size | `sᵢ − sᵢ₋₁` in points; plus mean, and whether the last 3 gains are shrinking |
| Games between PRs | count of completed games between PRs (costs nothing extra) |

A PR table lists: date · score · +gain · days since previous · games since previous.

### 7.5 Game-level and problem-level
- **Score history:** points plus a 10-game rolling mean plus the PR step line.
- **Score by segment:** problems solved in each third of the game (0–40 s, 40–80 s, 80–120 s, scaled for other durations), averaged over the last 20 games. Shows warm-up vs fade. Computed by adding up each problem's `ms`.
- **Latency by operation:** median ms per operation (or per form/sub-operation in other modes), shown as bars.

### 7.6 Slowest facts
- **Fact key:** the prompt in a standard order. `+` and `×` operands are sorted (`7×8` ≡ `8×7`); `−` and `÷` keep their order.
- **Slowness:** median latency over the last 10 times the fact appeared, counting only facts seen at least 3 times.
- Shows a list of the **15 slowest** facts.
- A **heatmap** appears only when both operand ranges are ≤ 20 (Tables Sprint, or Custom with small ranges). Each cell is shaded from neutral to accent by its median latency.
- The **Weak Facts** preset uses the 20 slowest Standard facts. Its game draws a weak fact with probability 0.7 and a normal Standard problem otherwise. It falls back to plain Standard until there are 10 completed Standard games.
- **Non-integer modes:** facts are grouped by category instead (e.g. decimals by places/operation, fractions by whether denominators share a factor), so only the latency-by-operation view applies.

---

## 8. Prediction model

There is one model per config. It's about 60 lines, kept in `model.js`. Inputs are the completed scores `y₁…y_N` in time order. It needs **N ≥ 10** to show anything.

### 8.1 Model: log learning curve, weighted toward recent games
Skill gains from practice slow down over time, so the score is modelled as growing with the logarithm of games played:

```
y_n = α + β·ln(n) + ε,     ε ~ N(0, σ²)
```

The fit uses **weighted least squares** with exponential recency weights `w_n = 0.5^((N − n)/H)`, half-life **H = 30 games**. Recent games count most, so the curve follows your current form.

- `σ̂ = sqrt( Σ wₙ rₙ² / (Σwₙ · (1 − 2/n_eff)) )`, where `n_eff = (Σw)² / Σw²`
- The weighted R² is also reported.

### 8.2 Outputs
| Output | Formula |
|---|---|
| **Next game** | `μ = α + β·ln(N+1)`; 80% interval `μ ± 1.2816·σ̂` |
| **P(beat PR)** | `1 − Φ((PR + 0.5 − μ) / σ̂)` (the +0.5 corrects for whole-number scores) |
| **ETA to target T** | `n* = exp((T − α)/β)`; games left `= n* − N`; days left `= games left ÷ (games/day over last 14 days)`. If `β ≤ 0` or `n* > 10N`, it shows *"not reachable at current trend."* |

The target `T` is set per config in Settings, defaulting to PR + 10.

### 8.3 Self-calibration (cheap, and keeps the model honest)
- Before each game, `pred: [μ, σ̂]` is saved in the game record.
- The panel reports **mean absolute error** and **80% interval coverage** over the last 50 predicted games. Coverage well below 80% means σ̂ is too small.

### 8.4 "How the model predicts" panel
On the Stats screen, collapsed by default:
- The fitted equation with your numbers, e.g. `ŷ = 21.4 + 5.93·ln(n)`
- `α, β, σ̂, R², N, n_eff, H`
- A chart of actual scores with the fitted curve and the 80% band, plus the next-game point
- Calibration: MAE and coverage
- Known limits, in one line: it ignores day-to-day form and sleep, the log curve has no hard ceiling, and estimates are noisy for small N.

---

## 9. UI & visual design

### 9.1 Design language (inspired by the Claude Mac app)
The look borrows the **palette and restraint** of Claude's desktop app, not its branding: no logos, no wordmark, and no proprietary fonts.

Characteristics taken from it:
- A **warm, low-contrast neutral palette**: cream canvas and warm slate text, not pure white and black.
- **One accent color used sparingly.** Claude uses clay; this app swaps in **chrome blue `#89a8c5`**, a cool, desaturated blue that sits calmly on the warm neutrals (deepened to `#4f7394` in light mode).
- **Flat surfaces:** hairline borders instead of shadows.
- **Generous empty space** with a calm, editorial feel. A serif is used only for display text, and the UI uses a humanist sans.

### 9.2 Tokens
```css
:root {                       /* light */
  --bg:        #faf9f5;       /* ivory canvas */
  --surface:   #f0eee6;       /* subtle panels, inputs */
  --text:      #141413;       /* slate ink */
  --muted:     #73726c;
  --faint:     #b0aea5;       /* timer/score during game */
  --hairline:  rgba(20,20,19,.10);
  --accent:    #4f7394;       /* deep chrome blue — ALL accents in light mode (shapes + text), 4.8:1 on ivory */
  --accent-2:  #3f5d79;       /* pressed / emphasis */
}
[data-theme="dark"] {
  --bg:        #262624;
  --surface:   #30302e;
  --text:      #faf9f5;
  --muted:     #9c9a92;
  --faint:     #5e5d59;
  --hairline:  rgba(250,249,245,.10);
  --accent:    #89a8c5;       /* 6.1:1 on #262624 — fine for text too */
  --accent-2:  #a9c1d8;       /* pressed / emphasis */
}
--font-ui:      system-ui, -apple-system, "Inter", "Segoe UI", sans-serif;
--font-display: "Tiempos Headline", Georgia, serif;   /* only Results score + Stats headings */
--font-num:     var(--font-ui); font-variant-numeric: tabular-nums;
--radius-field: 10px;  --radius-card: 16px;  --space: 8px;
```

- **One accent per theme:** light mode uses the deeper `#4f7394` for every accent, shapes and text alike (`#89a8c5` is only ~2.4:1 on ivory). Dark mode uses `#89a8c5` for everything (~6.1:1 on `#262624`). Both are the same hue, so the app reads as one blue in either theme.
- **Numbers use the sans font with tabular figures, not the serif.** Georgia's oldstyle figures would make equations harder to read. The serif appears only on the big Results score and Stats section headings.
- The theme follows `prefers-color-scheme` on first load. After that, **T** or the toggle switches between light and dark, and the choice is saved.
- `prefers-reduced-motion` turns off the one fade the app uses.

### 9.3 Game screen
```
                                                            ◐   ← theme toggle, 30% opacity
                                                            
                                                            
                         47 × 8                              ← 64px, --text, tabular
                                                            
                    ┌─────────────────┐                      
                    │ 376▌            │                      ← 40px, --surface, 10px radius,
                    └─────────────────┘                         2px accent ring on focus
                                                            
                                                            
   1:42                                              Score 31  ← 14px, --faint
```

- The equation and input are centered slightly above the middle of the screen (the optical center).
- There are **no transitions** between problems: the swap is instant, so it never adds to latency.
- Nothing else appears: no progress bar, no feedback flash, no preset name.

### 9.4 Ready screen
- The preset list is a single column. Each row shows `1  Standard  ·  120s  ·  PR 52`, and the selected row has an accent bar on its left.
- One line of hints underneath, in muted text: `R start · 1–9 preset · S stats · T theme`.
- **Custom** opens an inline form (the mouse is fine here) with operation checkboxes, range fields and duration.

### 9.5 Results screen
- The score is shown large in the display serif.
- One line underneath: `PR 52 (−5)` · `predicted 49 ± 4` · `session avg 47.3`.
- If the game was a new PR: the score is in `--accent`, with a subtle `New PR · +3 · 4.5 days since last`.
- Hint line: `R again · S stats · Esc menu`.

### 9.6 Stats screen
- A single scrolling column about 720 px wide. A config selector at the top shows the preset name or `Custom · a1b2c3d4`.
- Sections, in order: Summary row → Score history → PRs → Sessions → Daily → Segments → Latency by operation → Slowest facts / heatmap → Prediction panel → Export / Import.
- Charts are hand-written SVG using only `--text`, `--muted`, `--hairline` and `--accent`. There are no gridlines beyond the hairline axes and no legends where a direct label works.

---

## 10. Performance budget
| Metric | Budget |
|---|---|
| `dist/index.html` | ≤ 100 KB |
| Keystroke → next problem drawn | ≤ 1 frame (16 ms); one `textContent` swap, no layout reads |
| Storage writes during a game | 0 |
| Stats screen open (1,000 games) | ≤ 50 ms of computation |
| Runtime dependencies | 0 |

Latency is measured with `performance.now()` from the moment `textContent` is set to the `input` event that matches the answer.

---

## 11. Testing

Run with `node --test`, testing only the pure modules.

| Area | Tests |
|---|---|
| Generators | 10,000 samples per mode: operands stay in range, answers are correct, no immediate repeats, ÷ and − are always clean reverses, percentage and ratio answers are whole numbers, fraction answers are reduced |
| Zetamac parity | Standard generator ranges and the share of each operation match §4.1 |
| Answer normalization | `.5`→`0.5`, `0.0060` never canonical, `-0` rejected, `6/8` ≠ `3/4`, `2/1` is not canonical |
| Decimals math | Scaled-integer results against a list of hand-checked cases (e.g. `0.05×0.12`, `0.006÷0.05`) |
| Completed-only | Simulated R/Esc/close mid-game produce an abandon and no game; full timer produces a game and no abandon |
| Sessions | Gap exactly 60 min stays the same session; 60 min + 1 ms starts a new one |
| PR derivation | Ties don't count as PRs; days and gains are right on a fixed list of games |
| Model | On synthetic data `y = 20 + 6 ln n + N(0, 3²)`, the fit recovers α, β and σ within tolerance; ETA is right; "not reachable" when β ≤ 0 |
| Import | Merging an export twice is idempotent |

Manual checklist: input lock in Chrome and Safari, focus recovery, theme switching mid-game, persistence of `file://` storage.

---

## 12. Milestones
| # | Deliverable | Done when |
|---|---|---|
| **M0** | Skeleton, Standard mode, input lock, R/Esc/T, timer | You can play Standard repeatedly with the keyboard only |
| **M1** | Store, completed-only, abandon log, Results screen, export/import | Data survives a browser restart from the local file |
| **M2** | Stats screen: summary, sessions, daily, PRs, history | Your five named stats are correct against a hand-checked sample |
| **M3** | Modes: Negatives, Decimals, Percent, Ratios, Fractions + presets 1–9 | All generator tests pass; per-config records are kept separate |
| **M4** | Segments, latency by operation, slowest facts/heatmap, Weak Facts preset | Weak Facts draws from the correct set |
| **M5** | Prediction model + panel + calibration | Synthetic-data tests pass; the panel shows the fit |
| **M6** | Vercel deploy + PWA + migration by export/import | Installed app works offline; imported history matches |

---

## 13. Open questions (none blocking)
1. **Timer start:** should the timer start immediately on R/Enter, as Zetamac does, or on the first keystroke? *Recommendation: immediately, to keep Zetamac parity.*
2. **Default target score** for the ETA: PR + 10, or a fixed goal such as 80 for Standard?
3. **Fractions:** should you be able to choose mixed numbers (`1 1/6`) instead of improper fractions later? *Recommendation: improper only for v1.*

---

## Appendix A — Design references
- Anthropic.com CSS: slate scale (#141413, #1f1e1d, #262624, #30302e…), clay #d97757 — https://www.anthropic.com
- Claude design-language write-ups (ivory #faf9f5 canvas, sparing clay accent, serif display / humanist sans UI, flat surfaces) — kombai.com/examples/design-systems/claude-kombai, webdesignhot.com/design.md/claude-ai, fontalternatives.com/inspiration/anthropic-styrene
