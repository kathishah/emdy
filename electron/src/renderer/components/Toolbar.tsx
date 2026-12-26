import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ListTree, PanelRight, Pencil } from 'lucide-react';

const ICON = { size: 16, strokeWidth: 1.5 } as const;
const FILENAME_MAX = 40;

interface ToolbarProps {
  fileName: string | null;
  filePath: string | null;
  onFileContextMenu: (e: React.MouseEvent, path: string) => void;
  outlineVisible: boolean;
  hasOutline: boolean;
  onToggleOutline: () => void;
  minimapVisible: boolean;
  onToggleMinimap: () => void;
  hasContent: boolean;
  editMode: boolean;
  dirty: boolean;
  onToggleEdit: () => void;
}

// Long names lose the middle of the stem, keeping the start, the end, and the
// extension: "a-very-long-readme-file.md" -> "a-very-long-r…ile.md". The full
// path stays one hover away on the `title` attribute.
export function shortFileName(name: string, max = FILENAME_MAX): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const room = Math.max(6, max - ext.length - 1);
  const head = Math.ceil(room * 0.7);
  const tail = Math.max(0, room - head);
  return `${stem.slice(0, head)}…${stem.slice(-tail)}${ext}`;
}

export function Toolbar({
  fileName,
  filePath,
  onFileContextMenu,
  outlineVisible,
  hasOutline,
  onToggleOutline,
  minimapVisible,
  onToggleMinimap,
  hasContent,
  editMode,
  dirty,
  onToggleEdit,
}: ToolbarProps) {
  const [rovingIndex, setRovingIndex] = useState(0);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const getToolbarButtons = useCallback((): HTMLButtonElement[] => {
    if (!toolbarRef.current) return [];
    return Array.from(
      toolbarRef.current.querySelectorAll<HTMLButtonElement>('[data-toolbar-btn]')
    );
  }, []);

  const handleToolbarKeyDown = useCallback((e: React.KeyboardEvent) => {
    const buttons = getToolbarButtons();
    if (buttons.length === 0) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const direction = e.key === 'ArrowRight' ? 1 : -1;
      const next = (rovingIndex + direction + buttons.length) % buttons.length;
      setRovingIndex(next);
      buttons[next]?.focus();
    }
  }, [rovingIndex, getToolbarButtons]);

  useEffect(() => {
    const buttons = getToolbarButtons();
    if (buttons.length > 0 && rovingIndex >= buttons.length) {
      setRovingIndex(0);
      return;
    }
    buttons.forEach((btn, i) => {
      btn.tabIndex = i === rovingIndex ? 0 : -1;
    });
  }, [rovingIndex, getToolbarButtons, hasContent]);

  return (
    <div className="toolbar" role="toolbar" aria-label="Document tools" ref={toolbarRef} onKeyDown={handleToolbarKeyDown}>
      {/* Left: filename */}
      <div className="toolbar-left">
        {fileName && filePath && (
          <span
            className="toolbar-filename"
            title={filePath}
            onContextMenu={(e) => onFileContextMenu(e, filePath)}
          >
            {shortFileName(fileName)}
            {dirty && <span className="toolbar-dirty-dot" aria-label="Unsaved changes" title="Unsaved changes" />}
          </span>
        )}
      </div>

      {/* Center: spacer for drag region */}
      <div className="toolbar-center" />

      {/* Right: edit, outline, minimap */}
      <div className="toolbar-right">
        {hasContent && (
          <>
            <button
              className={`toolbar-btn${editMode ? ' on' : ''}`}
              onClick={onToggleEdit}
              data-tooltip={editMode ? 'Done editing  ⌘E' : 'Edit  ⌘E'}
              aria-label={editMode ? 'Done editing' : 'Edit'}
              aria-pressed={editMode}
              data-toolbar-btn
            >
              <Pencil {...ICON} />
            </button>

            {hasOutline && (
              <button
                className={`toolbar-btn${outlineVisible ? ' on' : ''}`}
                onClick={onToggleOutline}
                data-tooltip="Toggle outline"
                aria-label="Toggle outline"
                aria-expanded={outlineVisible}
                data-toolbar-btn
              >
                <ListTree {...ICON} />
              </button>
            )}

            {/* Minimap — rightmost */}
            <button
              className={`toolbar-btn${minimapVisible ? ' on' : ''}`}
              onClick={onToggleMinimap}
              data-tooltip="Toggle minimap  ⇧⌘M"
              aria-label="Toggle minimap"
              aria-expanded={minimapVisible}
              data-toolbar-btn
            >
              <PanelRight {...ICON} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
