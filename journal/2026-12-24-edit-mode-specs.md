# Edit Mode Specs (markdown source editing)

**Date:** 2026-12-24
**Status:** product/UX spec **plus implementation plan (§11-§14, same entry).** Decisions 1-3 confirmed by the USER (2026-12-24); the plan awaits USER approval; no feature code written yet. §1-§10 are the *what*; §11-§14 are the *how*.
**Branch:** `feat/edit` (created 2026-12-24, off `main` at `4da6b05`)

### Spec coverage

| Area | Status |
| --- | --- |
| Side-by-side source/preview, collapsible preview (§3, §5) | **FINAL** (USER, 2026-12-24) |
| CodeMirror 6 as the editor library (§7.1) | **FINAL** (USER, 2026-12-24 — corrects an earlier suggestion of Flutter packages `re_editor`/`code_text_field`, which do not apply to this Electron/React app) |
| Manual save only, `Cmd+S` (§4) | **FINAL** (USER, 2026-12-24) |
| Dirty guards on navigation/close/watcher (§3.4-§3.6) | Proposed, needs USER sign-off |
| Autosave, inline WYSIWYG, scroll-by-pixel sync (§1) | **NOT PLANNED** |

---

## 1. Goal, scope

**Problem.** Emdy is a pure reader: it renders `filePath`'s content and can only view it. Fixing a typo means opening another editor.

**Goal.** A per-window edit mode: read mode stays the default; toggling into edit mode shows a markdown source pane side-by-side with the live preview, an edit menu/toolbar, and a save action. Unsaved changes are protected against loss on navigation and window close.

| | |
|---|---|
| In scope | Renderer edit mode (`App.tsx`, new `EditorPane`, `EditToolbar`, split layout), `file:write` IPC in main, View/File menu items, dirty-guard dialogs, `FORK.md` |
| Out of scope | Autosave; inline WYSIWYG (editing the rendered tree directly); tabs or multi-file editing; find-and-replace **in the preview** changing; markdown linting; version history; editing files outside the allowed folders |

## 2. Definitions

- **Read mode**: today's behavior — `MarkdownView` renders `content`; links navigate.
- **Edit mode**: window shows `EditorPane` (CodeMirror) and the preview side by side. The buffer lives in the editor; `content` used by the preview is a debounced mirror of it.
- **Pane layout**: one of three states — `split` (editor + preview), `editor` (editor only), `preview` (effectively read mode's view while still in edit mode). Toggle buttons on the edit toolbar.
- **Dirty**: the editor buffer differs from the last-saved/read file content.
- **Saved content**: the content as last read from disk or last written by `file:write`. The watcher and navigation compare against this.

## 3. Behavior

### 3.1 Entering and leaving edit mode

- Toggle points: pencil button in the `Toolbar` (`aria-label` "Edit"; while editing it reads "Done" / pressed state), and a View menu item **Toggle Edit Mode** `CmdOrCtrl+E` sending `edit-toggle`.
- Available only when a document is open. With no file, both are disabled/hidden like the nav chevrons.
- Entering: `editMode = true`, buffer = current `content`, layout = `split`.
- Leaving (toggle off, or switching to `preview` layout): if dirty → the §3.5 dialog first; clean → return to read mode, discarding nothing.
- Entering edit mode is **not** a navigation and does not touch history.

### 3.2 Editing and preview

- The CodeMirror buffer is the source of truth while editing. The preview re-renders from a debounced mirror (~300ms) so markdown isn't reparsed on every keystroke.
- Editor theme follows the app's light/dark theme; font is the app's monospace stack; soft-wrap on.
- Preview keeps all current renderers: mermaid, design.md, minimap, outline. Outline/minimap track the preview (i.e. the debounced content) — acceptable lag, same as the preview.
- While in edit mode, clicking a link **in the preview** still navigates (with the dirty guard, §3.4). Links inside the editor text are not clickable.

### 3.3 Saving

- **File > Save** `CmdOrCtrl+S` (new menu item) and a Save button on the edit toolbar. Also a renderer `keydown` handler so `Cmd+S` works when the editor has focus even if the menu accelerator is intercepted.
- Save calls `file:write` (§7.2) with the full buffer. On success: dirty flag clears, saved-content marker updates, toast "Saved". On failure (EACCES, ENOENT, allowed-paths refusal): error toast "Could not save: <reason>", stay dirty, stay in edit mode.
- Writes are **atomic** (temp file + rename), reusing the pattern from `atomic-write.ts` used for settings.
- No autosave (USER, 2026-12-24). No "Save As", no conflict diff.

### 3.4 Dirty guard on navigation

Before any action that would replace the document — in-window link nav, Back/Forward, sidebar pick, palette pick, Open dialog, `file:open`, drag-drop, restore — if dirty, show a modal: **"You have unsaved changes to `<name>`."** buttons *Save & Continue* / *Discard* / *Cancel*.

- *Save & Continue*: await `file:write`; success → proceed; failure → abort the action, show the save error toast.
- *Discard*: drop the buffer, proceed; the document becomes its on-disk content.
- *Cancel*: abort the action entirely.
- The same dialog gates **edit-mode toggle-off** while dirty.

### 3.5 Dirty guard on window close

- `BrowserWindow` `close` event in main asks the renderer (new IPC round-trip `edit:has-unsaved`) when that window has a file open; if dirty, `dialog.showMessageBox` (main-side, native) with *Save* / *Don't Save* / *Cancel*. Save writes via the same atomic path.
- If the round-trip times out or the window has no file, close proceeds as today.

### 3.6 File watcher while dirty

- While clean, the watcher behaves exactly as today (auto-reload + "File updated" toast).
- While dirty, an external change must **not** clobber the buffer: skip the reload, show a persistent warning toast "File changed on disk — your edits are unsaved", and remember `externalChanged = true`.
- On the next save while `externalChanged`: confirm "The file changed on disk since you started editing. Overwrite?" — *Overwrite* / *Cancel*.
- Deletion while dirty: keep the buffer, show "File was deleted on disk" warning; next save writes a fresh file at that path.

### 3.7 Read-only files

- Entering edit mode checks writability (`file:can-write` IPC, `fs.accessSync(path, W_OK)` — plus the allowed-paths check). Not writable → toast "File is read-only", edit mode not entered.
- A file that becomes read-only mid-edit fails on save with the §3.3 error path.

## 4. UI

### 4.1 Toolbar

- Pencil (`Pencil`) icon button next to the existing toggles, shown only with a document open. `aria-pressed` reflects edit mode; tooltip "Edit  ⌘E" / "Done  ⌘E".
- While editing, a **dirty indicator**: a dot next to the file name / "Edited" text, updated on buffer changes.

### 4.2 Edit toolbar (`EditToolbar`, new)

Shown below the main toolbar only in edit mode, a single row mirroring `Toolbar` button styling:

- **Pane layout**: three segmented buttons — split | editor | preview.
- **Insert/format** (operate on the CodeMirror selection):
  - Bold `**`, Italic `*`, Strikethrough `~~`, Inline code
  - Heading dropdown (H1–H3, or cycles `#` prefix)
  - Bullet list, Task list (`- [ ]`), Quote `>`
  - Code block fence, **Mermaid block** template (```` ```mermaid ```` + `flowchart TD` stub — matches our renderer), Table skeleton, `---`
  - Link `[]()` and image `![]()` — wrap selection or insert placeholder
- **Save** button (disabled when not dirty), **Undo/Redo** (CodeMirror history commands).
- Tooltips + `aria-label`s on every button, consistent with `IconButtonTooltips.test.tsx` conventions.

### 4.3 Panes

- `split`: draggable divider, default 50/50; divider position is component state (not persisted). Min drag ~200px each side.
- `editor`: full-width editor. `preview`: full-width preview.
- The divider and both panes live inside the existing content scroller area; the outline/minimap column layout is unchanged (they bind to the preview pane).
- Find bar (`Cmd+F`): in edit mode it targets the **editor** (CodeMirror `@codemirror/search`), not the preview highlight. Command palette is unaffected.

### 4.4 Menu

- File menu: **Save** `CmdOrCtrl+S` → `file-save` event; always enabled (no-op when not editing or not dirty), consistent with how Back/Forward are always enabled.
- View menu: **Toggle Edit Mode** `CmdOrCtrl+E` → `edit-toggle`.

### 4.5 Accessibility

- Editor region labelled (`aria-label` "Markdown source"); edit toolbar `role="toolbar"`.
- Announce on toggle ("Edit mode" / "Read mode"), on save ("Saved"), and on dirty-guard dialogs via the existing announcer.
- `Cmd+S`, `Cmd+E` never trapped by the editor for other uses; CodeMirror keymap leaves them to the app.

## 5. Acceptance criteria

1. `Cmd+E` / pencil enters edit mode: editor left, preview right, edit toolbar visible; the buffer equals the file content.
2. Typing updates the preview after the debounce, with mermaid/outline/minimap intact.
3. `Cmd+S` and the Save button write the file; dirty dot clears; external editor sees the new content.
4. Dirty + link click / Back / sidebar pick → the three-button dialog; each choice behaves as §3.4.
5. Dirty + `Cmd+W` / window close → native Save/Don't Save/Cancel; Cancel aborts the close.
6. External edit while dirty does not change the buffer and shows the conflict toast; saving afterwards asks to overwrite.
7. A read-only file refuses edit mode with the read-only toast.
8. Toggle off while dirty offers Save/Discard/Cancel; clean toggle-off returns to read mode instantly.
9. `Cmd+F` searches inside the editor while editing; in read mode behavior is unchanged.
10. `npm run lint`, `npm test`, `npx tsc --noEmit`, `npm run package` pass (the 4 pre-existing `copy-html.test.ts` lint errors aside).

## 6. Implementation

### 6.1 Editor pane: `components/EditorPane.tsx` (new)

CodeMirror 6 (`codemirror` meta-package + `@codemirror/lang-markdown`, `@codemirror/search`, `@codemirror/commands`; `@uiw/react-codemirror` as the thin React wrapper — evaluate both, prefer the wrapper if it keeps the component small). Controlled: `value` = buffer, `onChange` → `App`'s buffer state (or a ref + debounce; see §12 risk). `history()`, `defaultKeymap`, `markdown()` language, app-theme-aware `EditorView.theme`.

### 6.2 Main process

- `ipc-handlers.ts`: `file:write` — args `(filePath, content)`; `realpathSync` + `isPathAllowed` + same `isTextDocument`/`loadedFilePath` gate as `file:read`; atomic write via the settings' atomic-write helper; returns nothing or throws a message for the toast. `file:can-write` — `accessSync(realPath, W_OK)` under the same guards.
- `windows.ts`/`index.ts`: `close` handler → `edit:has-unsaved` round-trip → `dialog.showMessageBox` (§3.5).
- `menu.ts`: File > Save, View > Toggle Edit Mode sending `file-save` / `edit-toggle`.
- `preload.ts`: `writeFile`, `canWriteFile`, `onFileSave`, `onEditToggle`, `hasUnsavedReply` plumbing.

### 6.3 Renderer

- `App.tsx`: new state `editMode`, `buffer`, `dirty`, `layout`, `externalChanged`; a `useEditMode` hook (new, like `useFileNavigation`) owning enter/leave/save/guard logic; debounced `content` update feeding `MarkdownView`; `confirmDiscard` helper used by `navigateTo`, `handleFileSelect`, `handleOpen`, `onFileOpen`, drop handler; watcher `onChanged` branch on dirty; `Cmd+S`/`Cmd+E` keydown; passes props to `Toolbar`/`EditToolbar`/`EditorPane`.
- `EditToolbar.tsx` (new): §4.2; formatting helpers in `lib/markdown-edits.ts` (pure functions on `{text, selStart, selEnd}` → new text + selection, unit-testable without CodeMirror).
- `MarkdownView.tsx`: unchanged — it renders whatever `content` it gets; link callbacks already route through the guarded `navigateTo`.
- `Toolbar.tsx`: pencil button.
- `global.css`: `.editor-pane`, `.edit-toolbar`, divider, dirty dot; `.mermaid-scrollbar-top` unaffected.

### 6.4 What stays untouched

`allowed-paths.ts` rules, `nav-history.ts`, `settings-schema.ts` (no new persisted settings in v1 — edit mode is per-window, in-memory), mermaid pipeline, `useFileNavigation` internals (it gains a pre-flight callback, not a rewrite).

## 7. Files, tests

**Touch:** `main/ipc-handlers.ts`, `main/menu.ts`, `main/windows.ts` or `index.ts` (close guard), `preload/preload.ts`, `renderer/App.tsx`, `renderer/hooks/useEditMode.ts` (new + test), `components/EditorPane.tsx` (new + test), `components/EditToolbar.tsx` (new + test), `lib/markdown-edits.ts` (new + test), `Toolbar.tsx`, `global.css`, `FORK.md`, `package.json` (deps).

**Tests**

- `markdown-edits.test.ts`: wrap/unwrap bold/italic/code on selection and word-at-cursor; heading prefix toggle; list/quote prefix insert+remove; mermaid/table/link insert at cursor.
- `useEditMode.test.tsx`: enter copies content to buffer; dirty flag tracks edits; save calls `writeFile` and clears dirty; save failure keeps dirty + error callback; watcher-dirty suppresses reload; externalChanged forces overwrite confirm; leave-clean skips dialog.
- `ipc` `file:write` tests (mirror `file:read` tests): allowed path writes; outside → throws; non-text ext → throws; atomic (tmp + rename observed via mocked fs or real tmpdir).
- `EditToolbar.test.tsx`: buttons call formatting/save handlers; Save disabled when clean; pane-layout segmented control switches `layout`.
- `EditorPane.test.tsx`: renders value; `onChange` fires; markdown language loaded (smoke).
- Manual: §5 acceptance 1-9 via `npm start`.

## 8. Assumptions to confirm (not explicitly decided by the USER)

1. Edit mode is **per-window, in-memory**; default is always read mode on open (no persisted "last mode" setting in v1).
2. `split` is the default layout on entering edit mode; divider position not persisted.
3. `Cmd+F` in edit mode targets the editor's own search, not the preview find bar.
4. New-window opens (Cmd+click, open-in-new-window) bypass the dirty dialog — they don't replace this window's document.
5. Dirty guard uses the three-button *Save & Continue / Discard / Cancel* wording.

## 9. Decision log

| # | Decision | By | Date |
| --- | --- | --- | --- |
| 1 | Side-by-side editor + live preview, with collapsible preview (split / editor / preview) | USER | 2026-12-24 |
| 2 | Editor library: CodeMirror 6 (USER picked `re_editor` first; corrected — it's Flutter-only, this app is Electron/React) | USER | 2026-12-24 |
| 3 | Manual save only (`Cmd+S`); no autosave | USER | 2026-12-24 |

---

## 10. Implementation plan: approach

**Test-first** for `markdown-edits.ts`, `useEditMode`, `EditToolbar`, `file:write` — all are pure or component-level. Manual for menu wiring, window-close dialog, and real CodeMirror behavior inside Electron.

| Piece | Test-first? | Why |
| --- | --- | --- |
| `markdown-edits.ts` (pure transforms) | **Yes** | Selection math is exactly what unit tests catch |
| `useEditMode` hook | **Yes** | Dirty state machine, guard branches, watcher suppression — `renderHook` |
| `file:write` IPC | **Yes** | Mirrors existing `file:read` handler tests |
| `EditToolbar` / `EditorPane` | **Yes** | Component tests like existing toolbar/tooltip tests |
| Menu items, close dialog, real CM UX | **No, manual** | Needs running Electron; §5 covers them |

**Debounce approach:** `App` keeps `buffer` (editor) and `content` (preview). `onChange` updates `buffer` + `dirty` immediately and schedules `setContent(buffer)` at ~300ms trailing edge. This keeps keystrokes cheap while `MarkdownView` only reparses on pause. `contentRef`/`content` consumers (copy HTML, export) must use `buffer` while editing — export/copy of an unsaved doc should reflect the buffer, and a save before export is not required; spec §5 item: copy/export use the buffer when dirty.

## 11. Tasks

Run everything from `electron/`. Baseline on `main@4da6b05`: `npm test` 1026 pass, `npx tsc --noEmit` clean, `npm run lint` 4 pre-existing upstream errors in `copy-html.test.ts` + warnings.

### Task 1: `file:write` + `file:can-write` IPC
1. **Red:** tests mirroring `file:read`'s — allowed path writes content (real tmpdir); non-text/outside path throws; atomic (parent dir contains no `*.tmp` after write); `file:can-write` true for writable, false for read-only (chmod 0444), throws for outside.
2. **Green:** handlers + preload + `electronAPI` types; reuse the atomic-write helper.
3. **Gate:** new tests pass.

### Task 2: `lib/markdown-edits.ts`
1. **Red:** wrap bold/italic/strike/inline-code toggling on a selection and on word-at-cursor; heading prefix set/clear; bullet/task/quote prefixes; insert link/image/table/mermaid block/hr/code fence at cursor. Fail against stubs.
2. **Green:** implement pure functions `{text, selStart, selEnd} → {text, selStart, selEnd}`.
3. **Gate:** test file passes.

### Task 3: `useEditMode` hook
1. **Red:** `useEditMode.test.tsx` per §7 test list — enter/leave, dirty tracking, save success/failure, externalChanged/overwrite, guard resolution via injected `confirm` fn (so tests don't need real dialogs).
2. **Green:** implement; expose `{editMode, buffer, dirty, layout, setLayout, enter, requestLeave, onChange, save, guardDirty(fn)}`.
3. **Gate:** test file passes; `npm test` still green.

### Task 4: `EditorPane` + `EditToolbar`
1. **Red:** EditorPane smoke test (renders value, onChange fires — CM6 in jsdom may need `measure` mocks; if intractable, cover via a thin textarea fallback test seam and mark real-CM behavior manual). EditToolbar: all buttons dispatch; Save disabled when clean; segmented layout control.
2. **Green:** components; add deps (`@uiw/react-codemirror`, `codemirror`, `@codemirror/lang-markdown`, `@codemirror/search`); app-theme CM theme.
3. **Gate:** tests pass; `npx tsc --noEmit` clean.

### Task 5: App wiring + menus + close guard (manual + targeted tests)
1. `App.tsx`: wire hook, debounced preview, dirty guard into `navigateTo`/`handleFileSelect`/`handleOpen`/`onFileOpen`/drop; watcher-dirty branch; `Cmd+S`/`Cmd+E`; toolbar pencil; render `EditToolbar` + split layout; copy/export use `buffer` when dirty.
2. `menu.ts`: File > Save, View > Toggle Edit Mode; `windows.ts`/`index.ts` close guard per §3.5.
3. Split-pane divider + CSS.
4. `FORK.md`: new "Edit mode" entry.
5. **Gate:** `npm test`, `npx tsc --noEmit`, `npm run package`; manual §5 acceptance via `npm start`.

## 12. Risks

1. **CodeMirror in jsdom** — CM relies on layout APIs jsdom lacks. Mitigate with `EditorView` measurement mocks or keep EditorPane thin so logic lives in `useEditMode`/`markdown-edits` (tested) and CM stays a leaf.
2. **Preview debounce vs copy/export** — must read `buffer`, not stale `content` (noted in §10).
3. **Menu `Cmd+S` vs editor** — Electron menu accelerators fire regardless of focus; renderer `keydown` is a backup. Make sure exactly one path saves (dedupe by making both call the same `save()`).
4. **`file:write` widening the attack surface** — keep the identical `isPathAllowed` + `isTextDocument`/`loadedFilePath` gate as `file:read`; no new write scope.
