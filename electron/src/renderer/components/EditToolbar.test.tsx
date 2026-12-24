import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EditToolbar, type EditCommand } from './EditToolbar';

function setup(overrides: Partial<Parameters<typeof EditToolbar>[0]> = {}) {
  const props = {
    layout: 'split' as const,
    onLayout: vi.fn(),
    onCommand: vi.fn(),
    dirty: false,
    canUndo: false,
    canRedo: false,
    ...overrides,
  };
  render(<EditToolbar {...props} />);
  return props;
}

describe('EditToolbar', () => {
  it('renders as a labelled toolbar', () => {
    setup();
    expect(screen.getByRole('toolbar', { name: 'Edit' })).toBeTruthy();
  });

  it('dispatches formatting commands', () => {
    const { onCommand } = setup();
    const cases: [string, EditCommand][] = [
      ['Bold', { kind: 'inline', marker: '**' }],
      ['Italic', { kind: 'inline', marker: '*' }],
      ['Strikethrough', { kind: 'inline', marker: '~~' }],
      ['Inline code', { kind: 'inline', marker: '`' }],
      ['Heading 1', { kind: 'heading', level: 1 }],
      ['Heading 2', { kind: 'heading', level: 2 }],
      ['Heading 3', { kind: 'heading', level: 3 }],
      ['Bullet list', { kind: 'prefix', prefix: '- ' }],
      ['Task list', { kind: 'prefix', prefix: '- [ ] ' }],
      ['Quote', { kind: 'prefix', prefix: '> ' }],
      ['Link', { kind: 'link', image: false }],
      ['Image', { kind: 'link', image: true }],
      ['Undo', { kind: 'undo' }],
      ['Redo', { kind: 'redo' }],
      ['Save', { kind: 'save' }],
    ];
    for (const [label, command] of cases) {
      vi.mocked(onCommand).mockClear();
      const button = screen.getByRole('button', { name: label });
      // Undo/Redo/Save honour their disabled state.
      if (label === 'Undo' || label === 'Redo' || label === 'Save') {
        expect(button).toHaveProperty('disabled', true);
        continue;
      }
      fireEvent.click(button);
      expect(onCommand).toHaveBeenCalledWith(command);
    }
  });

  it('inserts block templates', () => {
    const { onCommand } = setup();
    for (const label of ['Code block', 'Mermaid diagram', 'Table', 'Horizontal rule']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      const command = vi.mocked(onCommand).mock.calls.at(-1)?.[0];
      expect(command?.kind).toBe('block');
      expect((command as { block: string }).block.length).toBeGreaterThan(0);
    }
  });

  it('enables undo/redo/save only when they can act', () => {
    setup({ dirty: true, canUndo: true, canRedo: true });
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
  });

  it('switches the pane layout', () => {
    const { onLayout } = setup({ layout: 'split' });
    expect(screen.getByRole('button', { name: 'Split' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Editor' }));
    expect(onLayout).toHaveBeenCalledWith('editor');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(onLayout).toHaveBeenCalledWith('preview');
  });
});
