import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FIXTURES = path.resolve(__dirname, 'fixtures');
export const APP_DIR = path.resolve(__dirname, '..');

export interface Launched {
  app: ElectronApplication;
  window: Page;
  userDataDir: string;
  /** false when the caller supplied the dir — closeApp must not remove it. */
  ownsUserData: boolean;
}

/**
 * Launch the app through the dev Electron binary (npm `electron` package)
 * against the locally built .vite bundles. The packaged binary refuses
 * --inspect via its security fuses, which Playwright's Electron driver needs;
 * the dev binary has no fuses and still exercises the same app:// protocol,
 * CSP, preload wiring, and renderer bundle.
 *
 * Prereq: `npm run build:test` (or electron-forge start/package once) so
 * .vite/build and .vite/renderer exist.
 */
export async function launchApp(
  fixturePath?: string,
  extraArgs: string[] = [],
  userDataDir?: string,
): Promise<Launched> {
  const own = userDataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'emdy-e2e-'));
  const args = ['.', `--user-data-dir=${own}`, ...extraArgs];
  if (fixturePath) args.push(fixturePath);

  const app = await electron.launch({ args, cwd: APP_DIR });
  const window = await app.firstWindow();
  // A bad launch path closes the pending window before the load finishes.
  await window.waitForLoadState('domcontentloaded').catch(() => {});
  return { app, window, userDataDir: own, ownsUserData: userDataDir === undefined };
}

/**
 * Click a real application-menu item by label. Keyboard accelerators live on
 * the native menu, which CDP key events can't reach — this exercises the same
 * path a real Cmd+E/Cmd+S takes.
 */
export async function clickMenuItem(app: ElectronApplication, label: string): Promise<void> {
  const clicked = await app.evaluate(({ Menu }, wanted) => {
    const flat = (items: Electron.MenuItem[]): Electron.MenuItem[] =>
      items.flatMap((item) => [item, ...(item.submenu ? flat(item.submenu.items) : [])]);
    const item = flat(Menu.getApplicationMenu()?.items ?? []).find((i) => i.label === wanted);
    item?.click();
    return Boolean(item);
  }, label);
  if (!clicked) throw new Error(`Menu item not found: ${label}`);
}

export async function closeApp({ app, userDataDir, ownsUserData }: Launched) {
  // app.close() asks windows to close gracefully, which deadlocks on the
  // unsaved-changes guard's native dialog. Tests end by killing the process.
  try {
    app.process().kill('SIGKILL');
  } catch {
    // already gone
  }
  if (ownsUserData) {
    // The killed app may still be flushing files; retry briefly.
    for (let i = 0; i < 10; i++) {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }
}
