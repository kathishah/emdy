import { useCallback, useRef, type RefObject } from 'react';
import CodeMirror, { type ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { search, searchKeymap } from '@codemirror/search';
import { history, historyKeymap, defaultKeymap, undo, redo, undoDepth, redoDepth } from '@codemirror/commands';
import { EditorView, keymap } from '@codemirror/view';
import type { EditResult } from '../lib/markdown-edits';

export interface EditorPaneProps {
  value: string;
  onChange: (text: string) => void;
  dark: boolean;
  /** The toolbar reaches the live EditorView through this ref. */
  viewRef: RefObject<EditorView | null>;
  /** History depth after each change, for the undo/redo buttons. */
  onHistory?: (canUndo: boolean, canRedo: boolean) => void;
}

export type FormatFn = (text: string, selStart: number, selEnd: number) => EditResult;

// A whole-document replace: mapping the selection through per-change deltas is
// where these transforms get subtle, and the docs this app opens are small
// enough that the trade is fine.
export function applyFormat(view: EditorView, format: FormatFn) {
  const { from, to } = view.state.selection.main;
  const result = format(view.state.doc.toString(), from, to);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: result.text },
    selection: { anchor: result.selStart, head: result.selEnd },
    userEvent: 'input',
  });
  view.focus();
}

export function EditorPane({ value, onChange, dark, viewRef, onHistory }: EditorPaneProps) {
  const innerRef = useRef<ReactCodeMirrorRef>(null);
  const onCreateEditor = useCallback(
    (view: EditorView) => {
      viewRef.current = view;
    },
    [viewRef],
  );
  const handleChange = useCallback(
    (text: string, update: { state: Parameters<typeof undoDepth>[0] }) => {
      onChange(text);
      onHistory?.(undoDepth(update.state) > 0, redoDepth(update.state) > 0);
    },
    [onChange, onHistory],
  );

  return (
    <CodeMirror
      ref={innerRef}
      height="100%"
      value={value}
      onChange={handleChange}
      onCreateEditor={onCreateEditor}
      theme={dark ? 'dark' : 'light'}
      aria-label="Markdown source"
      extensions={[
        markdown(),
        search({ top: true }),
        history(),
        EditorView.lineWrapping,
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      ]}
      basicSetup={{
        lineNumbers: false,
        foldGutter: false,
        highlightActiveLine: false,
        highlightActiveLineGutter: false,
      }}
    />
  );
}

// The toolbar's undo/redo/save row drives these through the view ref.
export const editorCommands = { undo, redo };
