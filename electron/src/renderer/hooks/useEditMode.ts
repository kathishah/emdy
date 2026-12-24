import { useCallback, useRef, useState } from 'react';

export type EditLayout = 'split' | 'editor' | 'preview';
export type DirtyChoice = 'save' | 'discard' | 'cancel';

export interface UseEditModeArgs {
  /** The document this window shows; edit mode is unavailable without one. */
  filePath: string | null;
  /** The content as last read or saved — what "clean" means. */
  content: string;
  /** Push the editor buffer toward the debounced preview. */
  onBufferChange: (text: string) => void;
  writeFile: (path: string, content: string) => Promise<void>;
  canWriteFile: (path: string) => Promise<boolean>;
  /** "You have unsaved changes": resolves the person's choice. */
  confirmUnsaved: (fileName: string) => Promise<DirtyChoice>;
  /** "The file changed on disk": true overwrites, false keeps editing. */
  confirmOverwrite: (fileName: string) => Promise<boolean>;
  toast: (message: string, kind: 'success' | 'error' | 'warning') => void;
  announce: (message: string) => void;
}

export interface EditMode {
  editMode: boolean;
  /** What the editor holds; while editing it leads `content`. */
  buffer: string;
  dirty: boolean;
  layout: EditLayout;
  setLayout: (layout: EditLayout) => void;
  /** The toggle's one entry point: enters or asks to leave. */
  toggleEdit: () => Promise<void>;
  onChange: (text: string) => void;
  /** Resolves true when the file now holds the buffer. */
  save: () => Promise<boolean>;
  /**
   * Run `action` once unsaved changes are resolved: saved, discarded, or
   * already clean. Resolves false when the person cancelled.
   */
  guardDirty: (action: () => void | Promise<unknown>) => Promise<boolean>;
  /**
   * Watcher report of new on-disk content. While clean it lands in the buffer;
   * while dirty it only raises the conflict flag and the caller must not
   * touch `content`.
   */
  onFileChanged: (content: string) => void;
  /** The document was replaced or closed; drop all edit state. */
  syncDocument: (content: string) => void;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || path;
}

/**
 * Per-window markdown edit mode: the CodeMirror buffer is the source of truth
 * while editing, saves go through file:write, and every path that would lose
 * unsaved text passes through guardDirty.
 * See journal/2026-12-24-edit-mode-specs.md.
 */
export function useEditMode(args: UseEditModeArgs): EditMode {
  const argsRef = useRef(args);
  argsRef.current = args;

  const [editMode, setEditMode] = useState(false);
  const [layout, setLayout] = useState<EditLayout>('split');
  const [buffer, setBuffer] = useState('');
  const [dirty, setDirty] = useState(false);
  const [externalChanged, setExternalChanged] = useState(false);
  // The buffer and what it is compared against, for callbacks that run inside
  // stale closures (watcher, save race).
  const bufferRef = useRef('');
  const savedRef = useRef('');

  const name = () => (argsRef.current.filePath ? baseName(argsRef.current.filePath) : 'file');

  const applyBuffer = useCallback((text: string, saved: string, markDirty: boolean) => {
    bufferRef.current = text;
    savedRef.current = saved;
    setBuffer(text);
    setDirty(markDirty);
  }, []);

  const enter = useCallback(async () => {
    const { filePath, content, canWriteFile, toast, announce } = argsRef.current;
    if (!filePath) return;
    if (!(await canWriteFile(filePath))) {
      toast('File is read-only', 'warning');
      return;
    }
    applyBuffer(content, content, false);
    setExternalChanged(false);
    setLayout('split');
    setEditMode(true);
    announce('Edit mode');
  }, [applyBuffer]);

  const onChange = useCallback((text: string) => {
    bufferRef.current = text;
    setBuffer(text);
    setDirty(text !== savedRef.current);
    argsRef.current.onBufferChange(text);
  }, []);

  const save = useCallback(async (): Promise<boolean> => {
    const { filePath, writeFile, confirmOverwrite, toast, announce } = argsRef.current;
    if (!filePath) return false;
    if (externalChanged && !(await confirmOverwrite(name()))) return false;
    try {
      await writeFile(filePath, bufferRef.current);
    } catch (error) {
      toast(`Could not save: ${error instanceof Error ? error.message : 'unknown error'}`, 'error');
      return false;
    }
    savedRef.current = bufferRef.current;
    setDirty(false);
    setExternalChanged(false);
    toast('Saved', 'success');
    announce('Saved');
    return true;
  }, [externalChanged]);

  const leave = useCallback(() => {
    setEditMode(false);
    setDirty(false);
    setExternalChanged(false);
    argsRef.current.onBufferChange(savedRef.current);
  }, []);

  const requestLeave = useCallback(async () => {
    if (!dirty) {
      leave();
      return;
    }
    const choice = await argsRef.current.confirmUnsaved(name());
    if (choice === 'cancel') return;
    if (choice === 'save' && !(await save())) return;
    leave();
  }, [dirty, leave, save]);

  const toggleEdit = useCallback(async () => {
    if (argsRef.current.filePath === null) return;
    if (editMode) await requestLeave();
    else await enter();
  }, [editMode, enter, requestLeave]);

  const guardDirty = useCallback(
    async (action: () => void): Promise<boolean> => {
      if (!dirty) {
        await action();
        return true;
      }
      const choice = await argsRef.current.confirmUnsaved(name());
      if (choice === 'cancel') return false;
      if (choice === 'save' && !(await save())) return false;
      // The action replaces the document, so the buffer is gone either way.
      setDirty(false);
      setExternalChanged(false);
      await action();
      return true;
    },
    [dirty, save],
  );

  const onFileChanged = useCallback(
    (content: string) => {
      if (dirty) {
        // The disk version is the new baseline; the buffer stays untouched.
        savedRef.current = content;
        setExternalChanged(true);
        argsRef.current.toast('File changed on disk — your edits are unsaved', 'warning');
        return;
      }
      applyBuffer(content, content, false);
      argsRef.current.onBufferChange(content);
    },
    [applyBuffer, dirty],
  );

  const syncDocument = useCallback(
    (content: string) => {
      applyBuffer(content, content, false);
      setExternalChanged(false);
      setEditMode(false);
    },
    [applyBuffer],
  );

  return {
    editMode,
    buffer,
    dirty,
    layout,
    setLayout,
    toggleEdit,
    onChange,
    save,
    guardDirty,
    onFileChanged,
    syncDocument,
  };
}
