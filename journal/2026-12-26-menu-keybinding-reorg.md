# Menu & Keybinding Reorganization

**Date:** 2026-12-26
**Status:** **IMPLEMENTED** — USER-directed reorg, all decisions confirmed in-session; code committed.
**Branch:** `chore/menu-keybinding` (created 2026-12-26, off `main` at `2757a02`), commit `6e77456`

## What shipped

| Area | Change |
| --- | --- |
| Quit behavior | `window-all-closed` → `app.quit()` on **all** platforms incl. macOS — no files open means no reason to stay resident |
| Settings access | `Settings… ⌘,` in the app menu (File on non-Mac) → new `settings` menu event opens `SettingsModal`; previously toolbar-only |
| Edit menu | Always visible (was `hasFile`-gated); `Copy as Formatted Text ⌘⇧C` added (sends `copy-formatted` → `handleCopyHTML`); plain `Copy ⌘C` stays the OS role |
| Find ownership | In **edit mode**, `⌘F`/`⌘G`/`⌘⇧G` route to CodeMirror (`openSearchPanel`/`findNext`/`findPrevious`) via `editorFind`; in **read mode** the app's palette/FindBar keeps them. `useKeyboardShortcuts` skips `defaultPrevented` keys so CM-handled input can't double-fire |
| View menu | `Actual Size` → `Reset Zoom`; added `Default/Wide Reading Width` radios (`width-default`/`width-wide` events, `contentWidth` added to `buildMenu` + rebuild signature); **removed** Toggle Minimap, Sans/Serif/Mono Font, Warm/Cool/Neutral Theme, Light/Dark/System |
| Minimap `⌘⇧M` | Moved from menu accelerator to `useKeyboardShortcuts` (`onToggleMinimap`) — kept `⌘M` for Minimize |
| SettingsModal | New **Font** section (Sans/Serif/Mono radios, `fontFamily`/`onFontChange` props) |
| Help | `Check for Updates…` added on non-Mac (was macOS-app-menu only) |

## Decisions that shaped this

- **Copy stays two operations.** `⌘C` = OS selection copy; `⌘⇧C` = whole-document formatted (RTF/HTML via the shared `copy-html`/print pipeline). USER chose explicit items over the "smart Copy" merge.
- **Find has two owners by design.** CodeMirror's `searchKeymap` already binds `⌘F` inside the editor; rather than fight it, edit mode defers to CM entirely — one panel, one match model. Read mode keeps the richer app find.
- **Menu vs. renderer ownership:** menu accelerators own app-level commands (open/save/export/nav/settings/width); the renderer hook owns display-local toggles that lost their menu item (`⌘⇧M`) plus the still-duplicated zoom/find/open set — full dedup deferred.
- **Settings is the home for appearance.** Fonts, all 5 color themes (Fresh/Neon were unreachable from the menu before), appearance, panels.

## Known leftovers

- `useKeyboardShortcuts` still duplicates menu accelerators for `⌘O`, `⌘F`, `⌘G`, `⌘⇧G`, `⌘=`, `⌘-`, `⌘0` — one-owner-per-shortcut cleanup not done.
- "Smart Copy" (⌘C falling back to formatted whole-doc on empty selection) discussed, not chosen.
- `menu.test.ts:147` guards duplicate accelerators within the template but not menu-vs-renderer collisions.
