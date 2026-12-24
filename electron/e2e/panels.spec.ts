import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, closeApp, clickMenuItem, FIXTURES, type Launched } from './launch';

let dir: string;
let launched: Launched | null = null;

async function launchTempFile(name: string, userDataDir?: string) {
  fs.copyFileSync(path.join(FIXTURES, name), path.join(dir, name));
  launched = await launchApp(path.join(dir, name), [], userDataDir);
  await launched.window.locator('.markdown-body').first().waitFor();
  return launched.window;
}

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-panels-'));
});

test.afterEach(async () => {
  if (launched) {
    await closeApp(launched);
    launched = null;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('outline lists headings and clicking one scrolls the preview', async () => {
  const win = await launchTempFile('anchors.md');
  const outline = win.locator('.outline-panel');
  await expect(outline).toBeVisible();
  await expect(outline.locator('.outline-item-text', { hasText: 'Bottom' })).toBeVisible();

  await outline.locator('.outline-item', { hasText: 'Bottom' }).click();
  const bottom = win.locator('.content-area .markdown-body h2', { hasText: 'Bottom' }).first();
  await expect(bottom).toBeInViewport();
});

test('outline toggle hides and shows the panel', async () => {
  const win = await launchTempFile('anchors.md');
  const toggle = win.getByRole('button', { name: 'Toggle outline' });
  await toggle.click();
  await expect(win.locator('.outline-panel.open')).toHaveCount(0);
  await toggle.click();
  await expect(win.locator('.outline-panel.open')).toBeVisible();
});

test('minimap toggle hides and shows the minimap', async () => {
  const win = await launchTempFile('anchors.md');
  await expect(win.locator('.minimap.open')).toBeVisible();
  await clickMenuItem(launched!.app, 'Toggle Minimap');
  await expect(win.locator('.minimap.open')).toHaveCount(0);
  await clickMenuItem(launched!.app, 'Toggle Minimap');
  await expect(win.locator('.minimap.open')).toBeVisible();
});

test('panel choices persist across relaunch via settings', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-ud-'));
  try {
    const win = await launchTempFile('anchors.md', userDataDir);
    await win.getByRole('button', { name: 'Settings' }).click();
    // Panels section toggles in the settings modal.
    const modal = win.locator('[role="dialog"]');
    const minimapToggle = modal.getByRole('checkbox', { name: 'Minimap' });
    const outlineToggle = modal.getByRole('checkbox', { name: 'Outline' });
    await minimapToggle.click();
    await expect(minimapToggle).toHaveAttribute('aria-checked', 'false');
    await outlineToggle.click();
    await expect(outlineToggle).toHaveAttribute('aria-checked', 'false');
    await expect(win.locator('.minimap.open')).toHaveCount(0);
    await modal.getByRole('button', { name: 'Close' }).click();
    await closeApp(launched!);
    launched = null;

    // Relaunch with the same userData dir: settings.json persists the choices.
    const win2 = await launchTempFile('anchors.md', userDataDir);
    await expect(win2.locator('.minimap.open')).toHaveCount(0);
    await expect(win2.locator('.outline-panel.open')).toHaveCount(0);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
