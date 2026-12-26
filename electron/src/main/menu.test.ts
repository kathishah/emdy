import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

const electron = vi.hoisted(() => ({
  Menu: {
    buildFromTemplate: (template: unknown) => template,
    setApplicationMenu: vi.fn(),
  },
  app: { name: 'Emdy', isPackaged: false, getPath: () => '/Users/test' },
}));
vi.mock('electron', () => electron);

import { buildMenu } from './menu';

type Item = MenuItemConstructorOptions;

function fileMenu(): Item[] {
  const template = electron.Menu.setApplicationMenu.mock.calls.at(-1)?.[0] as Item[];
  return template.find((item) => item.label === 'File')?.submenu as Item[];
}

function openRecent(): Item[] {
  return fileMenu().find((item) => item.label === 'Open Recent')?.submenu as Item[];
}

const click = (item: Item) => (item.click as () => void)();

describe('File > Open Recent', () => {
  const open = vi.fn();
  const clear = vi.fn();

  beforeEach(() => {
    open.mockClear();
    clear.mockClear();
  });

  it('sits right below Open…', () => {
    buildMenu(vi.fn(), false, { paths: [], open, clear });
    expect(fileMenu().slice(0, 2).map((item) => item.label)).toEqual(['Open...', 'Open Recent']);
  });

  it('lists each recent file and folder by its full path, with the home folder as ~', () => {
    buildMenu(vi.fn(), false, { paths: ['/Users/test/notes/a.md', '/Volumes/Work/docs'], open, clear });
    expect(openRecent().map((item) => item.type ?? item.label))
      .toEqual(['~/notes/a.md', '/Volumes/Work/docs', 'separator', 'Clear Menu']);
  });

  it('opens the entry you choose', () => {
    buildMenu(vi.fn(), false, { paths: ['/Users/test/notes/a.md'], open, clear });
    click(openRecent()[0]);
    expect(open).toHaveBeenCalledWith('/Users/test/notes/a.md');
  });

  it('clears the list from Clear Menu', () => {
    buildMenu(vi.fn(), false, { paths: ['/Users/test/notes/a.md'], open, clear });
    const clearItem = openRecent().find((item) => item.label === 'Clear Menu') as Item;
    expect(clearItem.enabled).toBe(true);
    click(clearItem);
    expect(clear).toHaveBeenCalled();
  });

  it('greys out Clear Menu when there is nothing to clear', () => {
    buildMenu(vi.fn(), false, { paths: [], open, clear });
    expect(openRecent()).toEqual([expect.objectContaining({ label: 'Clear Menu', enabled: false })]);
  });
});

describe('File menu', () => {
  it('has a Close item so Cmd+W closes the window, with or without a file open', () => {
    buildMenu(vi.fn(), true, { paths: [], open: vi.fn(), clear: vi.fn() });
    expect(fileMenu().some((item) => item.role === 'close')).toBe(true);
    buildMenu(vi.fn(), false, { paths: [], open: vi.fn(), clear: vi.fn() });
    expect(fileMenu().some((item) => item.role === 'close')).toBe(true);
  });

  it('sets Close apart from the Open items with a separator, with or without a file open', () => {
    for (const hasFile of [true, false]) {
      buildMenu(vi.fn(), hasFile, { paths: [], open: vi.fn(), clear: vi.fn() });
      const items = fileMenu();
      const close = items.findIndex((item) => item.role === 'close');
      expect(items[close - 1]?.type).toBe('separator');
    }
  });
});

describe('shortcuts', () => {
  it('leaves Cmd+M to Minimize; minimap lives in Settings, its Cmd+Shift+M in the renderer', () => {
    buildMenu(vi.fn(), true, { paths: [], open: vi.fn(), clear: vi.fn() });
    const template = electron.Menu.setApplicationMenu.mock.calls.at(-1)?.[0] as Item[];
    const view = template.find((item) => item.label === 'View')?.submenu as Item[];
    expect(view.some((item) => item.label === 'Toggle Minimap')).toBe(false);
    const accelerators: string[] = [];
    const walk = (items: Item[]) => items.forEach((item) => {
      if (item.accelerator) accelerators.push(item.accelerator);
      if (item.submenu) walk(item.submenu as Item[]);
    });
    walk(template);
    expect(accelerators).not.toContain('CmdOrCtrl+Shift+M');
    const help = template.find((item) => item.label === 'Help')?.submenu as Item[];
    expect(help.some((item) => item.label === 'Keyboard Shortcuts')).toBe(false);
  });
});

function viewMenu(): Item[] {
  const template = electron.Menu.setApplicationMenu.mock.calls.at(-1)?.[0] as Item[];
  return template.find((item) => item.label === 'View')?.submenu as Item[];
}

describe('View menu line numbers', () => {
  it('shows a checked toggle that sends the renderer event', () => {
    const sendEvent = vi.fn();
    buildMenu(sendEvent, true, { paths: [], open: vi.fn(), clear: vi.fn() }, true);
    const item = viewMenu().find((item) => item.id === 'line-numbers');
    if (!item) throw new Error('Missing line numbers menu item');
    expect(item).toMatchObject({ label: 'Show Line Numbers', type: 'checkbox', checked: true });
    click(item);
    expect(sendEvent).toHaveBeenCalledWith('toggle-line-numbers');
    buildMenu(sendEvent, true, { paths: [], open: vi.fn(), clear: vi.fn() });
    expect(viewMenu().find((item) => item.id === 'line-numbers')?.checked).toBe(false);
  });
});

describe('View menu back/forward', () => {
  const sendEvent = vi.fn();
  const recent = { paths: [], open: vi.fn(), clear: vi.fn() };

  beforeEach(() => {
    sendEvent.mockReset();
    electron.Menu.setApplicationMenu.mockClear();
  });

  it('starts with Back and Forward on Cmd+[ and Cmd+], then a separator', () => {
    buildMenu(sendEvent, true, recent);
    const [back, forward, separator] = viewMenu();
    expect(back).toMatchObject({ label: 'Back', accelerator: 'CmdOrCtrl+[' });
    expect(forward).toMatchObject({ label: 'Forward', accelerator: 'CmdOrCtrl+]' });
    expect(separator.type).toBe('separator');
  });

  it('sends nav-back and nav-forward events when clicked', () => {
    buildMenu(sendEvent, true, recent);
    const [back, forward] = viewMenu();
    click(back);
    click(forward);
    expect(sendEvent).toHaveBeenNthCalledWith(1, 'nav-back');
    expect(sendEvent).toHaveBeenNthCalledWith(2, 'nav-forward');
  });

  it('is present even before a file is open (the menu is global)', () => {
    buildMenu(sendEvent, false, recent);
    expect(viewMenu()[0]).toMatchObject({ label: 'Back' });
  });

  it('does not reuse an accelerator already taken in the app menu', () => {
    buildMenu(sendEvent, true, recent);
    const template = electron.Menu.setApplicationMenu.mock.calls.at(-1)?.[0] as Item[];
    const accelerators: string[] = [];
    const walk = (items: Item[]) => items.forEach((item) => {
      if (item.accelerator) accelerators.push(item.accelerator);
      if (item.submenu) walk(item.submenu as Item[]);
    });
    walk(template);
    expect(new Set(accelerators).size).toBe(accelerators.length);
  });
});
