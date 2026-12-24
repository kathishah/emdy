# E2E Test Plan

**Date**: 2026-12-24
**Status**: Implemented — 34 scenarios green on `feat/edit`
**Scope**: Regression safety net for fork features, starting with edit mode

## 1. Harness

- **Tool**: `@playwright/test` with Playwright's Electron driver (`_electron.launch`).
- **Binary under test**: the dev `electron` binary (`node_modules/electron`)
  launched with `args: ['.']` against the locally built `.vite` bundles.
  The *packaged* app cannot be driven: `EnableNodeCliInspectArguments: false`
  (a deliberate security fuse) blocks the `--inspect` flag Playwright's
  Electron driver requires. The dev binary has no fuses and still exercises
  the same `app://` protocol, CSP, preload wiring, and bundled renderer —
  not a vite dev server.
- **Keyboard accelerators**: live on the native menu, which CDP key events
  cannot reach. `clickMenuItem(app, label)` clicks the real menu item via the
  node-side `app.evaluate` handle — the same path `Cmd+E`/`Cmd+S` take.
- **Launch mode**: the app's CLI file-open path launches straight into a
  fixture document (`getCliOpenPath` skips `--flags`). Tests that need a saved
  file copy the fixture into a temp dir first so writes never touch the repo.
- **Isolation**: every launch passes `--user-data-dir=<tmpdir>` so tests get a
  fresh settings/window-restore state, don't touch the developer's real
  `~/Library/Application Support/Emdy`, and don't trip the single-instance
  lock of a running Emdy (the lock lives under userData).
- **Fixtures**: `e2e/fixtures/` — `basic.md` (headings, list, a link),
  `second.md` (link target), `diagram.md` (mermaid), `readonly.md` (chmod
  444).
- **Serial**: `workers: 1`; the app is single-instance anyway.
- **Helpers**: `e2e/launch.ts` — `launchApp(fixture)` returns `{ app, window,
  userDataDir }`; `closeApp` kills the app and removes the temp userData.
- **Known limits**: native dialogs (window-close unsaved guard,
  `dialog.showMessageBox`) are out of Playwright's reach — those flows are
  covered by the in-app `UnsavedDialog` where possible and by unit tests for
  the rest. For the same reason `closeApp` SIGKILLs the process rather than
  closing gracefully.
- **Minimap clones the DOM**: every `.markdown-body` assertion must scope to
  `.content-area` (the real pane) — the minimap's clone produces duplicate
  headings otherwise.

## 2. Feature matrix

Edit mode is the first suite; later suites add navigation, outline, minimap,
width, and mermaid zoom so each fork feature has a visible regression net.

### 2.1 Edit mode (`e2e/edit-mode.spec.ts`)

| # | Scenario | Setup | Expected |
|---|----------|-------|----------|
| 1 | Read mode is the default | launch `basic.md` | `.markdown-body h1` rendered; no `.edit-toolbar`, no `.cm-editor` |
| 2 | Toggle enters edit mode | `Cmd+E` | `.edit-toolbar` and `.cm-editor .cm-content` visible; preview still rendered |
| 3 | Live preview | type `## Added Heading` in editor | heading appears in `.markdown-body` after debounce |
| 4 | Dirty + save | type text | `.toolbar-dirty-dot` visible; `Cmd+S` clears dot and the file on disk contains the text |
| 5 | Layout switching | edit mode | Editor-only hides preview; Preview-only hides editor but keeps `.edit-toolbar`; Split shows both |
| 6 | Formatting | select a word, click Bold | `**word**` in preview |
| 7 | Read-only refusal | launch `readonly.md`, `Cmd+E` | no editor; "File is read-only" toast |
| 8 | Dirty navigation guard | edit, then click link in preview | `UnsavedDialog` shows Save/Discard/Cancel; Cancel keeps editing same file |
| 9 | Save & continue | same as 8, click Save | file written, then navigation proceeds |
| 10 | Discard | same as 8, click Discard | navigation proceeds, file unchanged on disk |
| 11 | Watcher conflict | dirty buffer, modify file on disk | no silent overwrite; next save asks before overwriting |
| 12 | Read-mode link nav | click `second.md` link in read mode | navigates; Back returns (also covers feature 2.2) |

### 2.2 Link navigation + history (`e2e/navigation.spec.ts`)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Plain-click `.md` link | loads target in same window |
| 2 | Back / Forward | toolbar buttons restore previous file and scroll position |
| 3 | `#anchor` link | scrolls in place, recorded in history |
| 4 | Cmd+click `.md` link | opens a new window (`app.windows().length` grows) |
| 5 | Link outside allowed roots | toast, no navigation |

### 2.3 Outline + minimap (`e2e/panels.spec.ts`)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Outline toggle | panel lists headings; clicking scrolls preview |
| 2 | Minimap toggle | minimap strip appears/disappears |
| 3 | Settings persistence | toggling in Settings modal persists across relaunch (same userData dir) |

### 2.4 Mermaid (`e2e/mermaid.spec.ts`)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Diagram renders | `.mermaid-diagram svg` inside `diagram.md` |
| 2 | Base fit | at 100% zoom diagram width ≤ column width, no h-scroll |
| 3 | Zoom overflow | zoom in → diagram grows, `.mermaid-block` scrolls horizontally, top scrollbar appears |

### 2.5 File opening / restore (`e2e/opening.spec.ts`)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | CLI arg folder | sidebar lists folder entries |
| 2 | CLI arg missing file | error/empty state |
| 3 | Relaunch | previously open file restores (same userData dir) — covered by panels' persistence test |


### 2.6 Viewing / menu bar (`e2e/viewing.spec.ts`)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Zoom In / Actual Size via View menu | zoom label updates (100% → 110% → 100%) |
| 2 | Reading width buttons | default column narrower than fluid wide (window resized >760px first) |
| 3 | Font menu items (Sans/Serif/Mono) | computed fontFamily changes per choice |
| 4 | Theme menu items (Light/Dark) | `html.dark` class toggles |
| 5 | Search button | command palette opens, Escape closes |
| 6 | Settings button | modal opens, closes via its Close button |
| 7 | Copy formatted | "Copied" toast (clipboard flavor is `text/html` only, so no readable text to assert) |

## 3. Non-goals

- No pixel-diff screenshots for v1 (theme/font variance makes them flaky);
  structural assertions only.
- No native-dialog automation; the window-close guard stays unit-tested.
- No multi-window coordinate checks beyond "a second window exists".

## 4. Running

```bash
cd electron
npm run test:e2e    # = npm run package && playwright test
```

`npm run package` keeps `.vite/build` and `.vite/renderer` fresh so the
bundles under test can't go stale. A faster inner loop is just
`npx playwright test` when only test code changed.

## 5. Bugs the harness caught

- `MermaidBlock` clamped diagram width to the *column* (`article` content
  box), but the svg lives inside `.mermaid-block`'s 16px padding — a clamped
  diagram overflowed by ~32px at 100% zoom. Fixed by subtracting the measured
  padding (`padX`) in the clamp.
- `closeApp` deleting a caller-supplied `--user-data-dir` silently wiped the
  persisted settings the relaunch test depends on — tracked via
  `ownsUserData`.
- `ELECTRON_RUN_AS_NODE=1` in the dev shell makes manual `Electron . file`
  launches crash as plain Node; Playwright deletes it itself, so only manual
  reproductions are affected.
