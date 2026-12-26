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

---

## Round 2 (same branch, commit `660a3a0`)

| Area | Change |
| --- | --- |
| Toolbar | Slimmed to filename + **Edit, outline, minimap** only. Removed: sidebar, back/forward, zoom group, width segmented control, search, font dropdown, copy, export, settings gear, and the narrow-window overflow menu. All those commands remain menu/shortcut-only (`⌘B`, `⌘[`, `⌘]`, `⌘=`, `⌘F`, `⌘⇧C`, `⌘⇧E`, `⌘,`). |
| Filenames | `shortFileName()` middle-truncates long toolbar names keeping the extension; `recentLabel()` middle-truncates Open Recent paths past 60 chars. |
| Edit Mode menu | `Toggle Edit Mode ⌘E` was already in View — now `enabled: hasFile` so it greys out without a document. |
| **TOC link bug** | Root cause: `slugifyHeading` made ASCII-collapsed slugs (`a & b`→`a-b`, `Café`→`caf`, dupes→`foo-2`) while TOCs are authored for GitHub's slugger (`a--b`, `café`, `foo-1`). `navigateAnchor` did a strict `getElementById` → silent no-op; the outline worked because it uses `data-outline-id`. **Fix:** heading ids are now GitHub-style + `findAnchorTarget` (`lib/anchor.ts`) tries exact → lowercase → percent-decoded → dash-collapsed normalized match, shared by `useFileNavigation` and `MarkdownView.scrollToAnchor`. |
| Tests | `Toolbar.test.tsx` rewritten for the slim toolbar; new unit tests for slug dialects and GitHub ids; new e2e fixture `toc.md` + spec asserting a `#setup--install` TOC link scrolls (e2e not run locally — needs `npm run test:e2e` which packages the app); e2e specs updated to drive removed controls via menus/`⇧⌘M`. |

## Round 3 (same branch)

- **Toolbar filename:** `shortFileName()` removed — the 40-char JS truncation was over-eager. `.toolbar-filename` relies on CSS ellipsis again with a generous cap (`min(560px, 55vw)`); full path stays on `title`. `recentLabel()` truncation kept for Open Recent menu labels.
- **TOC jump, clone hazard fixed (necessary, not sufficient):** `Minimap` deep-clones `.markdown-body` — every heading `id` exists twice in the document. `findAnchorTarget` used `document.getElementById` for its exact/lowercase tiers, which could resolve to the hidden clone and `scrollIntoView` a copy the user can't see. Fix: `useFileNavigation` takes `contentRef` (the visible `.markdown-view` root) and `findAnchorTarget` now walks `root.querySelectorAll('[id]')` for **all** tiers — lookups can never leave the real document. `MarkdownView`'s footnote `scrollToAnchor` already scoped to `bodyRef`.
- **Verified:** packaged-app Playwright run — all 6 `navigation.spec.ts` cases pass, including the GitHub-slugged TOC test. `SYSTEM_ARCHITECTURE.md`'s slugs (`#sdlc--branch-strategy--deployments`, `#planned--not-yet-built`, …) all map under the new scheme. New `App.test.tsx` case asserts a TOC click scrolls the real heading while the clone exists.

## Round 4 (same branch) — the actual TOC root cause

User re-tested `~/dev/sundayalbum/docs/SYSTEM_ARCHITECTURE.md`: still no jump. Reproduced live via Playwright against the dev server — **every heading id carried a `-1` suffix** (`overview-1`, `high-level-architecture-1`, …).

- **Root cause:** heading ids were generated by a `useMemo`'d counter (`headingIds` map in `outlineAttrs`) that persists across React renders. StrictMode's double render — and *any* later re-render in production — re-invokes the h1–h6 renderers, bumps each slug's count, and rewrites `overview` → `overview-1` → `overview-2`… TOC links (`#overview`) then match nothing. The outline kept working because it reads `data-outline-id` from the DOM after the mutations settle — same corrupted id on both sides.
- **Fix:** ids are now stamped by a rehype plugin (`lib/rehype-heading-ids.ts`) that walks the hast tree once per parse — deterministic, render-count-independent. `slugifyHeading` moved to `lib/anchor.ts`. The plugin also sets `data-outline-id`/`data-outline-level`; `outlineAttrs` and its counter deleted.
- **Verified live:** Playwright click on `[Overview](#overview)` in SYSTEM_ARCHITECTURE.md scrolled `scrollTop` 0 → 839; all ids clean.
