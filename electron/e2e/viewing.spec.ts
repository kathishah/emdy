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

const body = (win: import('@playwright/test').Page) =>
  win.locator('.content-area .markdown-body');

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-view-'));
});

test.afterEach(async () => {
  if (launched) {
    await closeApp(launched);
    launched = null;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('zoom menu items change the text size', async () => {
  const win = await launchTempFile('basic.md');
  const size = () => body(win).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const initial = await size();

  await clickMenuItem(launched!.app, 'Zoom In');
  await expect.poll(size).toBeGreaterThan(initial);

  await clickMenuItem(launched!.app, 'Reset Zoom');
  await expect.poll(size).toBe(initial);
});

test('reading width menu items switch between default and wide', async () => {
  const win = await launchTempFile('basic.md');
  // Wide enough that the default column is narrower than the fluid one.
  await launched!.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1600, 1000);
  });
  await expect.poll(async () => body(win).evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThan(760);

  const articleWidth = () => body(win).evaluate((el) => (el as HTMLElement).offsetWidth);
  // Fork default: wide.
  const wideWidth = await articleWidth();

  await clickMenuItem(launched!.app, 'Default Reading Width');
  expect(await articleWidth()).toBeLessThan(wideWidth);

  await clickMenuItem(launched!.app, 'Wide Reading Width');
  expect(await articleWidth()).toBe(wideWidth);
});

test('font options in settings restyle the document', async () => {
  const win = await launchTempFile('basic.md');
  const fontOf = () => body(win).evaluate((el) => getComputedStyle(el).fontFamily);
  const modal = win.locator('.settings-overlay.active');
  const pick = async (name: string) => {
    await clickMenuItem(launched!.app, 'Settings…');
    await expect(modal).toBeVisible();
    await modal.getByRole('radio', { name }).click();
    await win.keyboard.press('Escape');
  };

  const initial = await fontOf();
  await pick('Mono font');
  const mono = await fontOf();
  expect(mono).not.toBe(initial);
  await pick('Serif font');
  const serif = await fontOf();
  expect(serif).not.toBe(mono);
  await pick('Sans font');
  expect(await fontOf()).toBe(initial);
});

test('appearance options in settings switch light and dark', async () => {
  const win = await launchTempFile('basic.md');
  const isDark = () => win.evaluate(() => document.documentElement.classList.contains('dark'));
  const modal = win.locator('.settings-overlay.active');
  const pick = async (name: string) => {
    await clickMenuItem(launched!.app, 'Settings…');
    await expect(modal).toBeVisible();
    await modal.getByRole('radio', { name, exact: true }).click();
    await win.keyboard.press('Escape');
  };

  await pick('Dark');
  expect(await isDark()).toBe(true);
  await pick('Light');
  expect(await isDark()).toBe(false);
});

test('the Find menu item opens the command palette', async () => {
  for (const n of ['basic.md', 'second.md']) fs.copyFileSync(path.join(FIXTURES, n), path.join(dir, n));
  launched = await launchApp(dir);
  const win = launched.window;
  await expect(win.locator('.sidebar-tree')).toBeVisible();
  await clickMenuItem(launched!.app, 'Find...');
  await expect(win.locator('.command-palette-overlay.active')).toBeVisible();
  await win.keyboard.press('Escape');
  await expect(win.locator('.command-palette-overlay.active')).toHaveCount(0);
});

test('the Settings menu item opens and closes the settings modal', async () => {
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Settings…');
  const modal = win.locator('.settings-overlay.active');
  await expect(modal).toBeVisible();
  await win.keyboard.press('Escape');
  await expect(win.locator('.settings-overlay.active')).toHaveCount(0);
});

test('line numbers toggle, align after zoom, persist, and stay out of document copies', async () => {
  const win = await launchTempFile('basic.md');
  const current = launched;
  if (!current) throw new Error('App did not launch');
  const gutter = win.locator('.content-area .line-number-gutter');
  await expect(gutter).toHaveCount(0);
  await clickMenuItem(current.app, 'Show Line Numbers');
  await expect(gutter.locator('span')).toHaveCount(5);
  expect(await gutter.locator('span').evaluateAll((els) => els.map((el) => el.getAttribute('data-number'))))
    .toEqual(['1', '3', '5', '7', '10']);
  const checked = () => current.app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.getMenuItemById('line-numbers')?.checked);
  await expect.poll(checked).toBe(true);
  const alignmentError = () => win.evaluate(() => {
    const article = document.querySelector('.content-area .markdown-body');
    const labels = document.querySelectorAll('.content-area .line-number-gutter span');
    return Math.max(...Array.from(labels, (label, i) => Math.abs(
      label.getBoundingClientRect().top - (article?.children[i].getBoundingClientRect().top ?? 0))));
  });
  await expect.poll(alignmentError).toBeLessThan(1);
  await clickMenuItem(current.app, 'Zoom In');
  await expect.poll(alignmentError).toBeLessThan(1);
  await expect(win.locator('.minimap .line-number-gutter')).toHaveCount(0);
  await clickMenuItem(current.app, 'Copy as Formatted Text');
  await expect(win.locator('.toast')).toContainText('Copied');
  const html = await current.app.evaluate(async ({ clipboard }) => {
    const items = await clipboard.read();
    const item = items.find((item) => item.types.includes('text/html'));
    if (!item) throw new Error('Clipboard did not contain HTML');
    return (await item.getType('text/html')).text();
  });
  expect(html).not.toContain('line-number-gutter');
  await clickMenuItem(current.app, 'Toggle Edit Mode');
  await expect(win.locator('.cm-lineNumbers')).toBeVisible();
  const settings = JSON.parse(fs.readFileSync(path.join(current.userDataDir, 'settings.json'), 'utf8'));
  expect(settings.lineNumbers).toBe(true);
  await clickMenuItem(current.app, 'Show Line Numbers');
  await expect(gutter).toHaveCount(0);
  await expect.poll(checked).toBe(false);
  await expect(win.locator('.cm-lineNumbers')).toBeVisible();
});

test('copy formatted writes to the clipboard and confirms', async () => {
  const win = await launchTempFile('basic.md');
  await clickMenuItem(launched!.app, 'Copy as Formatted Text');
  await expect(win.locator('.toast')).toContainText('Copied');
});
