import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, closeApp, clickMenuItem, FIXTURES, type Launched } from './launch';

let dir: string;
let launched: Launched | null = null;

async function launchTempFile(name: string) {
  fs.copyFileSync(path.join(FIXTURES, name), path.join(dir, name));
  launched = await launchApp(path.join(dir, name));
  await launched.window.locator('.markdown-body').first().waitFor();
  return launched.window;
}

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-mmd-'));
});

test.afterEach(async () => {
  if (launched) {
    await closeApp(launched);
    launched = null;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('mermaid block renders an svg diagram', async () => {
  const win = await launchTempFile('diagram.md');
  await expect(win.locator('.content-area .mermaid-diagram svg').first()).toBeVisible();
});

test('at 100% zoom the diagram fits the column without horizontal overflow', async () => {
  const win = await launchTempFile('diagram.md');
  const block = win.locator('.content-area .mermaid-block').first();
  await expect(block.locator('.mermaid-diagram svg')).toBeVisible();
  const { scrollWidth, clientWidth } = await block.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
  // No overflow → no twin top scrollbar.
  await expect(win.locator('.mermaid-scrollbar-top')).toHaveCount(0);
});

test('zooming in grows the diagram and shows horizontal scrollbars', async () => {
  const win = await launchTempFile('wide-diagram.md');
  const block = win.locator('.content-area .mermaid-block').first();
  await expect(block.locator('.mermaid-diagram svg')).toBeVisible();

  await clickMenuItem(launched!.app, 'Zoom In');
  await clickMenuItem(launched!.app, 'Zoom In');
  await clickMenuItem(launched!.app, 'Zoom In');

  await expect.poll(async () => {
    const { scrollWidth, clientWidth } = await block.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    return scrollWidth - clientWidth;
  }).toBeGreaterThan(0);
  await expect(win.locator('.mermaid-scrollbar-top').first()).toBeVisible();
});
