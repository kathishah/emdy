import { useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';

export interface UnsavedPrompt {
  kind: 'unsaved' | 'overwrite';
  fileName: string;
  resolve: (choice: 'save' | 'discard' | 'cancel') => void;
}

interface UnsavedDialogProps {
  prompt: UnsavedPrompt | null;
}

// The renderer-side unsaved-changes dialog: guards navigation, file picks and
// leaving edit mode. Window close gets main's native dialog instead.
export function UnsavedDialog({ prompt }: UnsavedDialogProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, prompt !== null, () => prompt?.resolve('cancel'));

  if (!prompt) return null;

  const answer = (choice: 'save' | 'discard' | 'cancel') => prompt.resolve(choice);
  const overwrite = prompt.kind === 'overwrite';

  return (
    <div className="settings-overlay active" onClick={() => answer('cancel')}>
      <div
        ref={modalRef}
        className="unsaved-modal"
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-title"
      >
        <h2 id="unsaved-title" className="unsaved-title">
          {overwrite ? `${prompt.fileName} changed on disk` : `You have unsaved changes to ${prompt.fileName}`}
        </h2>
        <p className="unsaved-detail">
          {overwrite
            ? 'Saving will replace the version on disk with your edits.'
            : 'Your changes will be lost if you continue without saving.'}
        </p>
        <div className="unsaved-actions">
          {overwrite ? (
            <>
              <button className="unsaved-btn unsaved-primary" onClick={() => answer('save')} autoFocus>
                Overwrite
              </button>
              <button className="unsaved-btn" onClick={() => answer('cancel')} autoFocus={false}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button className="unsaved-btn unsaved-primary" onClick={() => answer('save')} autoFocus>
                Save &amp; Continue
              </button>
              <button className="unsaved-btn" onClick={() => answer('discard')}>
                Discard
              </button>
              <button className="unsaved-btn" onClick={() => answer('cancel')}>
                Cancel
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
