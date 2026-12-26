import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import type { EditorView } from '@codemirror/view';
import { EditorPane, applyFormat } from './EditorPane';
import { toggleInline } from '../lib/markdown-edits';

// jsdom has no layout engine; CodeMirror's measurement needs these stubs.
beforeAll(() => {
  Range.prototype.getBoundingClientRect = () => ({
    x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}),
  });
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
  if (!('editContext' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'editContext', { value: undefined, configurable: true });
  }
});

describe('EditorPane', () => {
  it('renders the buffer and reports changes', async () => {
    const viewRef = createRef<EditorView | null>();
    const onChange = vi.fn();
    const { container } = render(<EditorPane value="# Notes" onChange={onChange} dark={false} viewRef={viewRef} />);
    await waitFor(() => expect(viewRef.current).not.toBeNull());
    expect(container.querySelector('.cm-content')?.textContent).toBe('# Notes');
    expect(container.querySelector('.cm-lineNumbers')?.textContent).toContain('1');
    expect(container.querySelector('[aria-label="Markdown source"]')).not.toBeNull();
  });

  it('applyFormat runs a markdown-edits transform on the view', async () => {
    const viewRef = createRef<EditorView | null>();
    const onChange = vi.fn();
    render(<EditorPane value="hello world" onChange={onChange} dark={true} viewRef={viewRef} />);
    await waitFor(() => expect(viewRef.current).not.toBeNull());
    const view = viewRef.current!;
    view.dispatch({ selection: { anchor: 6, head: 11 } });
    applyFormat(view, (t, s, e) => toggleInline(t, s, e, '**'));
    expect(view.state.doc.toString()).toBe('hello **world**');
    expect(view.state.selection.main.from).toBe(8);
    expect(view.state.selection.main.to).toBe(13);
  });
});
