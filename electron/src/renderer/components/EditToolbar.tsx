import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListTodo,
  Quote,
  SquareCode,
  Network,
  Table,
  Minus,
  Link,
  Image,
  Undo2,
  Redo2,
  Save,
  Columns2,
  Square,
  Eye,
} from 'lucide-react';
import type { EditLayout } from '../hooks/useEditMode';
import { CODE_BLOCK, MERMAID_BLOCK, TABLE_BLOCK, HORIZONTAL_RULE } from '../lib/markdown-edits';

const ICON = { size: 15, strokeWidth: 1.5 } as const;

// One discriminated command per button; the owner of the EditorView decides
// how each lands on the document.
export type EditCommand =
  | { kind: 'inline'; marker: string }
  | { kind: 'heading'; level: 1 | 2 | 3 }
  | { kind: 'prefix'; prefix: string }
  | { kind: 'block'; block: string }
  | { kind: 'link'; image: boolean }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'save' };

interface EditToolbarProps {
  layout: EditLayout;
  onLayout: (layout: EditLayout) => void;
  onCommand: (command: EditCommand) => void;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

function EditButton({
  label,
  tooltip,
  onClick,
  disabled,
  children,
}: {
  label: string;
  tooltip: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      className="edit-toolbar-btn"
      onClick={onClick}
      disabled={disabled}
      data-tooltip={tooltip}
      aria-label={label}
    >
      {children}
    </button>
  );
}

export function EditToolbar({ layout, onLayout, onCommand, dirty, canUndo, canRedo }: EditToolbarProps) {
  const cmd = (command: EditCommand) => () => onCommand(command);
  return (
    <div className="edit-toolbar" role="toolbar" aria-label="Edit">
      <div className="edit-toolbar-seg" role="group" aria-label="Pane layout">
        {(
          [
            ['split', 'Split', <Columns2 key="s" {...ICON} />],
            ['editor', 'Editor', <Square key="e" {...ICON} />],
            ['preview', 'Preview', <Eye key="p" {...ICON} />],
          ] as const
        ).map(([value, label, icon]) => (
          <button
            key={value}
            className={`edit-toolbar-seg-btn${layout === value ? ' active' : ''}`}
            aria-pressed={layout === value}
            aria-label={label}
            data-tooltip={label}
            onClick={() => onLayout(value)}
          >
            {icon}
          </button>
        ))}
      </div>
      <span className="edit-toolbar-sep" />

      <EditButton label="Bold" tooltip="Bold" onClick={cmd({ kind: 'inline', marker: '**' })}>
        <Bold {...ICON} />
      </EditButton>
      <EditButton label="Italic" tooltip="Italic" onClick={cmd({ kind: 'inline', marker: '*' })}>
        <Italic {...ICON} />
      </EditButton>
      <EditButton label="Strikethrough" tooltip="Strikethrough" onClick={cmd({ kind: 'inline', marker: '~~' })}>
        <Strikethrough {...ICON} />
      </EditButton>
      <EditButton label="Inline code" tooltip="Inline code" onClick={cmd({ kind: 'inline', marker: '`' })}>
        <Code {...ICON} />
      </EditButton>
      <span className="edit-toolbar-sep" />

      <EditButton label="Heading 1" tooltip="Heading 1" onClick={cmd({ kind: 'heading', level: 1 })}>
        <Heading1 {...ICON} />
      </EditButton>
      <EditButton label="Heading 2" tooltip="Heading 2" onClick={cmd({ kind: 'heading', level: 2 })}>
        <Heading2 {...ICON} />
      </EditButton>
      <EditButton label="Heading 3" tooltip="Heading 3" onClick={cmd({ kind: 'heading', level: 3 })}>
        <Heading3 {...ICON} />
      </EditButton>
      <span className="edit-toolbar-sep" />

      <EditButton label="Bullet list" tooltip="Bullet list" onClick={cmd({ kind: 'prefix', prefix: '- ' })}>
        <List {...ICON} />
      </EditButton>
      <EditButton label="Task list" tooltip="Task list" onClick={cmd({ kind: 'prefix', prefix: '- [ ] ' })}>
        <ListTodo {...ICON} />
      </EditButton>
      <EditButton label="Quote" tooltip="Quote" onClick={cmd({ kind: 'prefix', prefix: '> ' })}>
        <Quote {...ICON} />
      </EditButton>
      <span className="edit-toolbar-sep" />

      <EditButton label="Code block" tooltip="Code block" onClick={cmd({ kind: 'block', block: CODE_BLOCK })}>
        <SquareCode {...ICON} />
      </EditButton>
      <EditButton label="Mermaid diagram" tooltip="Mermaid diagram" onClick={cmd({ kind: 'block', block: MERMAID_BLOCK })}>
        <Network {...ICON} />
      </EditButton>
      <EditButton label="Table" tooltip="Table" onClick={cmd({ kind: 'block', block: TABLE_BLOCK })}>
        <Table {...ICON} />
      </EditButton>
      <EditButton label="Horizontal rule" tooltip="Horizontal rule" onClick={cmd({ kind: 'block', block: HORIZONTAL_RULE })}>
        <Minus {...ICON} />
      </EditButton>
      <EditButton label="Link" tooltip="Link" onClick={cmd({ kind: 'link', image: false })}>
        <Link {...ICON} />
      </EditButton>
      <EditButton label="Image" tooltip="Image" onClick={cmd({ kind: 'link', image: true })}>
        <Image {...ICON} />
      </EditButton>
      <span className="edit-toolbar-sep" />

      <EditButton label="Undo" tooltip="Undo  ⌘Z" onClick={cmd({ kind: 'undo' })} disabled={!canUndo}>
        <Undo2 {...ICON} />
      </EditButton>
      <EditButton label="Redo" tooltip="Redo  ⇧⌘Z" onClick={cmd({ kind: 'redo' })} disabled={!canRedo}>
        <Redo2 {...ICON} />
      </EditButton>

      <span className="edit-toolbar-spacer" />
      <button className="edit-toolbar-save" onClick={cmd({ kind: 'save' })} disabled={!dirty} data-tooltip="Save  ⌘S" aria-label="Save">
        <Save {...ICON} />
        Save
      </button>
    </div>
  );
}
