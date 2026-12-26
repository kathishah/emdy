import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, closeApp, clickMenuItem, FIXTURES, type Launched } from './launch';

let dir: string;
let launched: Launched | null = null;

async function launchTempFile(name: string, src = name) {
  fs.copyFileSync(path.join(FIXTURES, src), path.join(dir, name));
  launched = await launchApp(path.join(dir, name));
  await launched.window.locator('.markdown-body').first().waitFor();
  return launched.window;
}

const preview = (win: import('@playwright/test').Page) =>
  win.locator('.content-area .markdown-body');

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-nav-'));
});

test.afterEach(async () => {
  if (launched) {
    await closeApp(launched);
    launched = null;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('plain-click a .md link loads the target in the same window', async () => {
  fs.copyFileSync(path.join(FIXTURES, 'second.md'), path.join(dir, 'second.md'));
  const win = await launchTempFile('basic.md');
  await preview(win).locator('a', { hasText: 'second.md' }).click();
  await expect(preview(win).locator('h1').first()).toHaveText('Second File');
  expect(launched!.app.windows().length).toBe(1);
});

test('back and forward walk the in-window history', async () => {
  fs.copyFileSync(path.join(FIXTURES, 'second.md'), path.join(dir, 'second.md'));
  const win = await launchTempFile('basic.md');
  await preview(win).locator('a', { hasText: 'second.md' }).click();
  await expect(preview(win).locator('h1').first()).toHaveText('Second File');

  await clickMenuItem(launched!.app, 'Back');
  await expect(preview(win).locator('h1').first()).toHaveText('Fixture Document');

  await clickMenuItem(launched!.app, 'Forward');
  await expect(preview(win).locator('h1').first()).toHaveText('Second File');
});

test('anchor link scrolls in place and joins history', async () => {
  const win = await launchTempFile('anchors.md', 'anchors.md');
  await preview(win).locator('a', { hasText: 'go to bottom' }).click();
  // URL-less in-place scroll: the bottom heading is now in view.
  await expect(preview(win).locator('h2', { hasText: 'Bottom' }).first()).toBeInViewport();
  await clickMenuItem(launched!.app, 'Back');
  await expect(preview(win).locator('h1').first()).toBeInViewport();
});

test('a GitHub-slugged TOC link scrolls to its section', async () => {
  const win = await launchTempFile('toc.md', 'toc.md');
  await preview(win).locator('a', { hasText: 'Setup & Install' }).click();
  await expect(preview(win).locator('h2', { hasText: 'Setup & Install' }).first()).toBeInViewport();
});

test('cmd+click a .md link opens a new window', async () => {
  fs.copyFileSync(path.join(FIXTURES, 'second.md'), path.join(dir, 'second.md'));
  const win = await launchTempFile('basic.md');
  await win.keyboard.down('Meta');
  await preview(win).locator('a', { hasText: 'second.md' }).click();
  await win.keyboard.up('Meta');
  await expect.poll(() => launched!.app.windows().length).toBe(2);
});

test('a link outside the opened roots shows a toast and stays put', async () => {
  const win = await launchTempFile('outside.md', 'outside.md');
  await preview(win).locator('a', { hasText: 'elsewhere' }).click();
  await expect(preview(win).locator('h1').first()).toHaveText('Outside Doc');
  await expect(win.locator('.toast')).toBeVisible();
});
