import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useEditMode, type UseEditModeArgs } from './useEditMode';

const PATH = '/notes/arch.md';

function makeArgs(overrides: Partial<UseEditModeArgs> = {}) {
  const args: UseEditModeArgs = {
    filePath: PATH,
    content: '# Notes\n',
    onBufferChange: vi.fn(),
    writeFile: vi.fn(async () => undefined),
    canWriteFile: vi.fn(async () => true),
    confirmUnsaved: vi.fn(async () => 'cancel' as const),
    confirmOverwrite: vi.fn(async () => false),
    toast: vi.fn(),
    announce: vi.fn(),
    ...overrides,
  };
  return args;
}

function setup(args = makeArgs(), path: string | null = PATH) {
  const utils = renderHook(
    ({ filePath, content }: { filePath: string | null; content: string }) =>
      useEditMode({ ...args, filePath, content }),
    { initialProps: { filePath: path, content: args.content } },
  );
  return { args, ...utils };
}

async function enter(result: { current: ReturnType<typeof useEditMode> }) {
  await act(async () => result.current.toggleEdit());
}

describe('useEditMode', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('enters with the file content and split layout; the toggle announces it', async () => {
    const args = makeArgs();
    const { result } = setup(args);
    await enter(result);
    expect(result.current.editMode).toBe(true);
    expect(result.current.layout).toBe('split');
    expect(result.current.buffer).toBe('# Notes\n');
    expect(result.current.dirty).toBe(false);
    expect(args.announce).toHaveBeenCalledWith('Edit mode');
    expect(args.canWriteFile).toHaveBeenCalledWith(PATH);
  });

  it('refuses a read-only file', async () => {
    const args = makeArgs({ canWriteFile: vi.fn(async () => false) });
    const { result } = setup(args);
    await enter(result);
    expect(result.current.editMode).toBe(false);
    expect(args.toast).toHaveBeenCalledWith('File is read-only', 'warning');
  });

  it('does nothing with no file open', async () => {
    const args = makeArgs();
    const { result } = setup(args, null);
    await enter(result);
    expect(result.current.editMode).toBe(false);
    expect(args.canWriteFile).not.toHaveBeenCalled();
  });

  it('tracks dirtiness off the buffer and mirrors it to the preview', async () => {
    const args = makeArgs();
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Edited\n'));
    expect(result.current.buffer).toBe('# Edited\n');
    expect(result.current.dirty).toBe(true);
    expect(args.onBufferChange).toHaveBeenCalledWith('# Edited\n');
    // Typing back to the saved text cleans up.
    act(() => result.current.onChange('# Notes\n'));
    expect(result.current.dirty).toBe(false);
  });

  it('saves through writeFile and clears dirty; a failure stays dirty', async () => {
    const args = makeArgs();
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Edited\n'));
    let ok = false;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(true);
    expect(args.writeFile).toHaveBeenCalledWith(PATH, '# Edited\n');
    expect(result.current.dirty).toBe(false);
    expect(args.toast).toHaveBeenCalledWith('Saved', 'success');

    act(() => result.current.onChange('# Broken\n'));
    vi.mocked(args.writeFile).mockRejectedValueOnce(new Error('EACCES'));
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(false);
    expect(result.current.dirty).toBe(true);
    expect(args.toast).toHaveBeenCalledWith('Could not save: EACCES', 'error');
  });

  it('lets the watcher reload land in a clean buffer but flags it while dirty', async () => {
    const args = makeArgs();
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onFileChanged('# New disk\n'));
    expect(result.current.buffer).toBe('# New disk\n');
    expect(result.current.dirty).toBe(false);

    act(() => result.current.onChange('# Mine\n'));
    act(() => result.current.onFileChanged('# Newer disk\n'));
    expect(result.current.buffer).toBe('# Mine\n');
    expect(result.current.dirty).toBe(true);
    expect(args.toast).toHaveBeenCalledWith('File changed on disk — your edits are unsaved', 'warning');
  });

  it('asks before overwriting an externally changed file, then saves', async () => {
    const args = makeArgs({ confirmOverwrite: vi.fn(async () => true) });
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Mine\n'));
    act(() => result.current.onFileChanged('# Newer disk\n'));
    let ok = false;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(args.confirmOverwrite).toHaveBeenCalledWith('arch.md');
    expect(ok).toBe(true);
    expect(args.writeFile).toHaveBeenCalledWith(PATH, '# Mine\n');
  });

  it('aborts the save when overwrite is declined', async () => {
    const args = makeArgs();
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Mine\n'));
    act(() => result.current.onFileChanged('# Newer disk\n'));
    let ok = true;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(false);
    expect(args.writeFile).not.toHaveBeenCalled();
  });

  it('leaves cleanly without asking, and asks when dirty', async () => {
    const args = makeArgs({ confirmUnsaved: vi.fn(async () => 'discard' as const) });
    const { result } = setup(args);
    await enter(result);
    // Clean: straight out.
    await act(async () => result.current.toggleEdit());
    expect(result.current.editMode).toBe(false);
    expect(args.confirmUnsaved).not.toHaveBeenCalled();

    // Dirty + discard: out without writing.
    await enter(result);
    act(() => result.current.onChange('# Edited\n'));
    await act(async () => result.current.toggleEdit());
    expect(args.confirmUnsaved).toHaveBeenCalledWith('arch.md');
    expect(result.current.editMode).toBe(false);
    expect(args.writeFile).not.toHaveBeenCalled();
    // Leaving restores the saved text for the preview.
    expect(args.onBufferChange).toHaveBeenLastCalledWith('# Notes\n');
  });

  it('dirty + save on leave writes first; cancel stays', async () => {
    const args = makeArgs({ confirmUnsaved: vi.fn(async () => 'save' as const) });
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Edited\n'));
    await act(async () => result.current.toggleEdit());
    expect(args.writeFile).toHaveBeenCalledWith(PATH, '# Edited\n');
    expect(result.current.editMode).toBe(false);
  });

  it('cancel on the unsaved dialog keeps editing', async () => {
    const args = makeArgs();
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Edited\n'));
    await act(async () => result.current.toggleEdit());
    expect(result.current.editMode).toBe(true);
    expect(result.current.dirty).toBe(true);
  });

  it('a failed save on leave keeps edit mode', async () => {
    const args = makeArgs({
      confirmUnsaved: vi.fn(async () => 'save' as const),
      writeFile: vi.fn(async () => {
        throw new Error('gone');
      }),
    });
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Edited\n'));
    await act(async () => result.current.toggleEdit());
    expect(result.current.editMode).toBe(true);
    expect(args.toast).toHaveBeenCalledWith('Could not save: gone', 'error');
  });

  describe('guardDirty', () => {
    it('runs the action straight away when clean', async () => {
      const args = makeArgs();
      const { result } = setup(args);
      await enter(result);
      const action = vi.fn();
      await act(async () => expect(await result.current.guardDirty(action)).toBe(true));
      expect(action).toHaveBeenCalled();
    });

    it.each(['discard' as const, 'save' as const])('runs the action after %s', async (choice) => {
      const args = makeArgs({ confirmUnsaved: vi.fn(async () => choice) });
      const { result } = setup(args);
      await enter(result);
      act(() => result.current.onChange('# Edited\n'));
      const action = vi.fn();
      await act(async () => expect(await result.current.guardDirty(action)).toBe(true));
      expect(action).toHaveBeenCalled();
      expect(vi.mocked(args.writeFile).mock.calls.length).toBe(choice === 'save' ? 1 : 0);
    });

    it('blocks the action on cancel or a failed save', async () => {
      const args = makeArgs();
      const { result } = setup(args);
      await enter(result);
      act(() => result.current.onChange('# Edited\n'));
      const action = vi.fn();
      await act(async () => expect(await result.current.guardDirty(action)).toBe(false));
      expect(action).not.toHaveBeenCalled();
    });
  });

  it('syncDocument drops all edit state when the document is replaced', async () => {
    const args = makeArgs();
    const { result } = setup(args);
    await enter(result);
    act(() => result.current.onChange('# Edited\n'));
    act(() => result.current.syncDocument('# Other\n'));
    expect(result.current.editMode).toBe(false);
    expect(result.current.dirty).toBe(false);
    expect(result.current.buffer).toBe('# Other\n');
  });
});
