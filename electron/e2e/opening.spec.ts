import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, closeApp, FIXTURES, type Launched } from './launch';

let dir: string;
let launched: Launched | null = null;

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-open-'));
  for (const name of ['basic.md', 'second.md']) {
    fs.copyFileSync(path.join(FIXTURES, name), path.join(dir, name));
  }
});

test.afterEach(async () => {
  if (launched) {
    await closeApp(launched);
    launched = null;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('launching with a folder arg shows the sidebar file tree', async () => {
  launched = await launchApp(dir);
  const win = launched.window;
  await expect(win.locator('.sidebar-container.open')).toBeVisible();
  await expect(win.locator('.sidebar-tree')).toContainText('basic.md');
  await expect(win.locator('.sidebar-tree')).toContainText('second.md');
});

test('launching with a missing file does not render content', async () => {
  launched = await launchApp(path.join(dir, 'nope.md'));
  const win = launched.window;
  // The failed open either closes the pending window or leaves it empty.
  await new Promise((r) => setTimeout(r, 1500));
  if (!win.isClosed()) {
    await expect(win.locator('.markdown-body')).toHaveCount(0);
  }
});

test('picking a file in the sidebar opens it', async () => {
  launched = await launchApp(dir);
  const win = launched.window;
  await expect(win.locator('.sidebar-tree')).toBeVisible();
  await win.locator('.sidebar-tree').getByText('second.md').click();
  await expect(win.locator('.content-area .markdown-body h1').first()).toHaveText('Second File');
});
