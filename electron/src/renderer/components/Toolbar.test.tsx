import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Toolbar, shortFileName } from './Toolbar';

function renderToolbar(overrides: Partial<React.ComponentProps<typeof Toolbar>> = {}) {
  const props: React.ComponentProps<typeof Toolbar> = {
    fileName: 'intro.md',
    filePath: '/notes/intro.md',
    onFileContextMenu: vi.fn(),
    outlineVisible: false,
    hasOutline: true,
    onToggleOutline: vi.fn(),
    minimapVisible: false,
    onToggleMinimap: vi.fn(),
    hasContent: true,
    editMode: false,
    dirty: false,
    onToggleEdit: vi.fn(),
    ...overrides,
  };
  return { ...render(<Toolbar {...props} />), props };
}

describe('Toolbar filename', () => {
  it('shows the file name and the full path on hover', () => {
    renderToolbar({ fileName: 'intro.md', filePath: '/notes/intro.md' });
    const name = screen.getByText('intro.md');
    expect(name).toHaveAttribute('title', '/notes/intro.md');
  });

  it('marks unsaved changes with a dirty dot', () => {
    renderToolbar({ dirty: true });
    expect(screen.getByLabelText('Unsaved changes')).toBeInTheDocument();
  });

  it('right-clicking the name opens the file context menu', () => {
    const { props } = renderToolbar();
    fireEvent.contextMenu(screen.getByText('intro.md'));
    expect(props.onFileContextMenu).toHaveBeenCalledWith(expect.anything(), '/notes/intro.md');
  });
});

describe('shortFileName', () => {
  it('keeps short names whole', () => {
    expect(shortFileName('intro.md')).toBe('intro.md');
  });

  it('collapses the middle of the stem and keeps the extension', () => {
    const name = 'quarterly-engineering-review-notes-and-appendix.md';
    const short = shortFileName(name);
    expect(short.length).toBeLessThanOrEqual(40);
    expect(short).toContain('…');
    expect(short.startsWith('quarterly')).toBe(true);
    expect(short.endsWith('.md')).toBe(true);
  });

  it('truncates a long extensionless name too', () => {
    const short = shortFileName('a'.repeat(60));
    expect(short.length).toBeLessThanOrEqual(40);
  });
});

describe('Toolbar buttons', () => {
  it('shows only Edit, outline and minimap — everything else lives in the menus', () => {
    renderToolbar();
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Edit', 'Toggle outline', 'Toggle minimap']);
  });

  it('toggles edit mode and reflects it as pressed', () => {
    const { props } = renderToolbar({ editMode: false });
    const edit = screen.getByRole('button', { name: 'Edit' });
    expect(edit).toHaveAttribute('data-tooltip', 'Edit  ⌘E');
    fireEvent.click(edit);
    expect(props.onToggleEdit).toHaveBeenCalledTimes(1);
  });

  it('reads as Done editing in edit mode', () => {
    renderToolbar({ editMode: true });
    expect(screen.getByRole('button', { name: 'Done editing' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('hides the outline button when the document has no headings', () => {
    renderToolbar({ hasOutline: false });
    expect(screen.queryByRole('button', { name: 'Toggle outline' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Toggle minimap' })).toBeInTheDocument();
  });

  it('shows no buttons when no document is open', () => {
    renderToolbar({ hasContent: false, fileName: null, filePath: null });
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('supports arrow-key roving between the buttons', () => {
    renderToolbar();
    const edit = screen.getByRole('button', { name: 'Edit' });
    const outline = screen.getByRole('button', { name: 'Toggle outline' });
    const minimap = screen.getByRole('button', { name: 'Toggle minimap' });
    expect(edit.tabIndex).toBe(0);
    fireEvent.keyDown(edit.closest('.toolbar') as HTMLElement, { key: 'ArrowRight' });
    expect(outline).toHaveFocus();
    fireEvent.keyDown(edit.closest('.toolbar') as HTMLElement, { key: 'ArrowRight' });
    expect(minimap).toHaveFocus();
  });
});
