import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, closeApp, clickMenuItem, FIXTURES, type Launched } from './launch';

// Writable copies of the fixtures, so saves never mutate the repo. The
// minimap clones the whole document tree, so markdown assertions always
// scope to .content-area (the real pane) rather than the page.
let dir: string;
let launched: Launched | null = null;

async function launchTempFile(name: string, src = name) {
  fs.copyFileSync(path.join(FIXTURES, src), path.join(dir, name));
  launched = await launchApp(path.join(dir, name));
  // firstWindow resolves before the file finishes loading.
  await launched.window.locator('.markdown-body').first().waitFor();
  return launched.window;
}

const preview = (win: import('@playwright/test').Page) =>
  win.locator('.content-area .markdown-body');

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-docs-'));
});

test.afterEach(async () => {
  if (launched) {
    await closeApp(launched);
    launched = null;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('opens in read mode: no editor, rendered markdown', async () => {
  const win = await launchTempFile('basic.md');
  await expect(preview(win).locator('h1').first()).toHaveText('Fixture Document');
  await expect(win.locator('.edit-toolbar')).toHaveCount(0);
  await expect(win.locator('.cm-editor')).toHaveCount(0);
});

test('Cmd+E enters edit mode: editor, toolbar, and preview all appear', async () => {
  const win = await launchTempFile('basic.md');
  await expect(preview(win).locator('h1').first()).toHaveText('Fixture Document');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  await expect(win.locator('.edit-toolbar')).toBeVisible();
  await expect(win.locator('.cm-editor .cm-content')).toBeVisible();
  await expect(preview(win).locator('h1').first()).toHaveText('Fixture Document');
});

test('typing in the editor updates the preview', async () => {
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  const editor = win.locator('.cm-content');
  await editor.click();
  await win.keyboard.press('Control+End'); // doc end in CodeMirror
  await win.keyboard.press('Enter');
  await win.keyboard.type('## Added Heading');
  await expect(preview(win).locator('h2').last()).toHaveText('Added Heading');
});

test('edits mark the document dirty; Cmd+S writes the file and clears it', async () => {
  const file = path.join(dir, 'basic.md');
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  await win.locator('.cm-content').click();
  await win.keyboard.press('Control+End');
  await win.keyboard.press('Enter');
  await win.keyboard.type('E2E was here');
  await expect(win.locator('.toolbar-dirty-dot')).toBeVisible();
  await clickMenuItem(launched!.app, 'Save');
  await expect(win.locator('.toolbar-dirty-dot')).toHaveCount(0);
  expect(fs.readFileSync(file, 'utf8')).toContain('E2E was here');
});

test('layout control switches between split, editor-only, and preview-only', async () => {
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  const editor = win.locator('.cm-editor');
  const prev = win.locator('.edit-preview .markdown-body');
  await expect(editor).toBeVisible();
  await expect(prev).toBeVisible();

  await win.getByRole('button', { name: 'Editor', exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(prev).toHaveCount(0);

  await win.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(prev).toBeVisible();
  // Toolbar stays reachable in preview-only layout.
  await expect(win.locator('.edit-toolbar')).toBeVisible();

  await win.getByRole('button', { name: 'Split', exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(prev).toBeVisible();
});

test('bold button wraps the selected text', async () => {
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  const content = win.locator('.cm-content');
  const before = await content.innerText();
  await content.getByText('paragraph').first().dblclick();
  await win.getByRole('button', { name: 'Bold' }).click();
  const after = await content.innerText();
  // One word gained a **...** pair.
  expect(after.replace(/[^*]/g, '').length).toBe(before.replace(/[^*]/g, '').length + 4);
});

test('a read-only file refuses edit mode with a toast', async () => {
  const win = await launchTempFile('readonly.md');
  fs.chmodSync(path.join(dir, 'readonly.md'), 0o444);
  await expect(preview(win).locator('h1').first()).toHaveText('Read Only');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  await expect(win.locator('.cm-editor')).toHaveCount(0);
  await expect(win.locator('.toast')).toContainText('read-only');
});

test('dirty navigation guard shows Save / Discard / Cancel', async () => {
  fs.copyFileSync(path.join(FIXTURES, 'second.md'), path.join(dir, 'second.md'));
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  await win.locator('.cm-content').click();
  await win.keyboard.type('x');
  await win.locator('.edit-preview a', { hasText: 'second.md' }).click();
  const dialog = win.locator('.unsaved-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /save/i })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /discard/i })).toBeVisible();
  await dialog.getByRole('button', { name: /cancel/i }).click();
  await expect(dialog).toHaveCount(0);
  await expect(win.locator('.cm-editor')).toBeVisible();
});

test('read-mode link click navigates; Back returns', async () => {
  fs.copyFileSync(path.join(FIXTURES, 'second.md'), path.join(dir, 'second.md'));
  const win = await launchTempFile('basic.md');
  await preview(win).locator('a', { hasText: 'second.md' }).click();
  await expect(preview(win).locator('h1').first()).toHaveText('Second File');
  await win.getByRole('button', { name: 'Back' }).click();
  await expect(preview(win).locator('h1').first()).toHaveText('Fixture Document');
});

test('guard Save & Continue writes the file then navigates', async () => {
  const file = path.join(dir, 'basic.md');
  fs.copyFileSync(path.join(FIXTURES, 'second.md'), path.join(dir, 'second.md'));
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  await win.locator('.cm-content').click();
  await win.keyboard.type('E2E unsaved text');
  await win.locator('.edit-preview a', { hasText: 'second.md' }).click();
  const dialog = win.locator('.unsaved-modal');
  await dialog.getByRole('button', { name: /save/i }).click();
  await expect(preview(win).locator('h1').first()).toHaveText('Second File');
  expect(fs.readFileSync(file, 'utf8')).toContain('E2E unsaved text');
});

test('guard Discard navigates without writing', async () => {
  const file = path.join(dir, 'basic.md');
  fs.copyFileSync(path.join(FIXTURES, 'second.md'), path.join(dir, 'second.md'));
  const win = await launchTempFile('basic.md');
  const before = fs.readFileSync(file, 'utf8');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  await win.locator('.cm-content').click();
  await win.keyboard.type('E2E unsaved text');
  await win.locator('.edit-preview a', { hasText: 'second.md' }).click();
  const dialog = win.locator('.unsaved-modal');
  await dialog.getByRole('button', { name: /discard/i }).click();
  await expect(preview(win).locator('h1').first()).toHaveText('Second File');
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
});

test('disk change while dirty is not clobbered; save asks before overwriting', async () => {
  const file = path.join(dir, 'basic.md');
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Toggle Edit Mode');
  await win.locator('.cm-content').click();
  await win.keyboard.type('MY BUFFER');
  // External modification: watcher must not silently replace the buffer.
  fs.writeFileSync(file, '# Externally rewritten\n');
  await expect(win.locator('.cm-content')).toContainText('MY BUFFER');
  // The watcher delivers the change on a debounce; wait for it before saving.
  await win.waitForTimeout(2500);
  // Next save surfaces the overwrite conflict.
  await clickMenuItem(launched!.app, 'Save');
  const dialog = win.locator('.unsaved-modal');
  await expect(dialog).toContainText('changed on disk');
  await dialog.getByRole('button', { name: /overwrite/i }).click();
  await expect(dialog).toHaveCount(0);
  expect(fs.readFileSync(file, 'utf8')).toContain('MY BUFFER');
});
