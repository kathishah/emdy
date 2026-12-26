import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { flushSync } from 'react-dom';
import { MarkdownView, type MarkdownViewHandle } from './components/MarkdownView';
import { DirectoryBrowser } from './components/DirectoryBrowser';
import { Toolbar } from './components/Toolbar';
import { CommandPalette } from './components/CommandPalette';
import { SettingsModal } from './components/SettingsModal';
import { Minimap } from './components/Minimap';
import { OutlinePanel } from './components/OutlinePanel';
import { StatusBar } from './components/StatusBar';
import { EmptyState } from './components/EmptyState';
import { WelcomeView } from './components/WelcomeView';
import { SkipLink } from './components/SkipLink';
import { ToastNotification, type Toast } from './components/ToastNotification';
import { FileContextMenu } from './components/FileContextMenu';
import { SupportBanner } from './components/SupportBanner';
import { AboutDialog } from './components/AboutDialog';
import { UpdateDialog } from './components/UpdateDialog';
import { FindBar, type FindBarMode } from './components/FindBar';
import { EditorPane, applyFormat, editorCommands, type FormatFn } from './components/EditorPane';
import { EditToolbar, type EditCommand } from './components/EditToolbar';
import { UnsavedDialog, type UnsavedPrompt } from './components/UnsavedDialog';
import { useAnnounce } from './hooks/useAnnounce';
import { useEditMode, type EditMode, type DirtyChoice } from './hooks/useEditMode';
import { useDisplaySettings } from './hooks/useDisplaySettings';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useFileWatcher } from './hooks/useFileWatcher';
import { useFileNavigation } from './hooks/useFileNavigation';
import { useWindowState } from './hooks/useWindowState';
import type { FileEntry, NudgeState, OutlineHeading } from './lib/types';
import { DEFAULT_CONTENT_WIDTH } from './lib/types';
import { themes, type ColorTheme } from './lib/color-themes';
import { perfMark, perfMeasure } from './lib/perf';
import { parseDesignMd } from './lib/design-md';
import { parseCssDesignMd } from './lib/css-tokens';
import { prepareCopyHtml } from './lib/copy-html';
import type { ViewTheme } from './lib/code-export';
import { preparePrintPayload } from './lib/print-payload';
import { exportNeedsRendering } from './lib/diagram-export';
import { holdScrollPosition } from './lib/scroll-restore';
import { isInsideFolder } from '../shared/paths';
import { FILE_TOO_LARGE } from '../shared/read-errors';
import { toggleInline, toggleHeading, togglePrefix, insertBlock, insertLink } from './lib/markdown-edits';
import type { EditorView } from '@codemirror/view';
import { openSearchPanel, findNext, findPrevious } from '@codemirror/search';

type FindMode = 'multi-persistent' | 'zero' | 'over-cap';

interface FindState {
  query: string;
  mode: FindMode;
  matchCount: number;
  currentIndex: number;
  isCapped: boolean;
  suppressBar: boolean;
  dismissing: boolean;
}

const FIND_FADE_MS = 250;

const FIND_QUERY_DEBOUNCE_MS = 150;

const RESTORE_SCROLL_HOLD_MS = 3000;

let toastId = 0;

// What a failed open says. Main's reason arrives only as the error's text; a
// file over the size cap is the one worth naming.
function openFailureMessage(error: unknown): string {
  const tooLarge = error instanceof Error && error.message.includes(FILE_TOO_LARGE);
  return tooLarge ? 'The file is larger than 10 MB' : 'Failed to open';
}

// The first file the sidebar lists. It shows a level's files before its
// folders, while scanDirectory lists the folders first.
function findFirstFile(entries: FileEntry[]): string | null {
  const file = entries.find((entry) => !entry.isDirectory);
  if (file) return file.path;
  for (const entry of entries) {
    const nested = entry.children ? findFirstFile(entry.children) : null;
    if (nested) return nested;
  }
  return null;
}

export function App() {
  const [content, setContent] = useState<string | null>(null);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [dirEntries, setDirEntries] = useState<FileEntry[] | null>(null);
  const [dirPath, setDirPath] = useState<string | null>(null);
  const [sidebarVisible, setSidebarVisible] = useState(false);
  const [searchVisible, setSearchVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [fileDeleted, setFileDeleted] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; filePath: string } | null>(null);
  const [nudgeState, setNudgeState] = useState<NudgeState | null>(null);
  const [aboutVisible, setAboutVisible] = useState(false);
  const [updateVisible, setUpdateVisible] = useState(false);
  const [updateReady, setUpdateReady] = useState<{ version: string; notes: string | null } | null>(null);
  // Counts Check for Updates… picks, so a pick while the dialog is open checks again.
  const [updateCheckRequest, setUpdateCheckRequest] = useState(0);
  // 'checking' while awaiting main's reply; resolves to true (new window) or false (main window).
  const [pendingOpen, setPendingOpen] = useState<'checking' | boolean>('checking');
  const pendingShownAtRef = useRef<number>(Date.now());
  const MIN_SPINNER_MS = 400;

  useEffect(() => {
    let cancelled = false;
    window.electronAPI.checkPendingOpen().then((v) => {
      if (cancelled) return;
      setPendingOpen(v === true);
    }).catch(() => {
      if (!cancelled) setPendingOpen(false);
    });
    return () => { cancelled = true; };
  }, []);

  // Clear pending after a minimum display time so the spinner is visible.
  const clearPendingWithMinTime = useCallback(() => {
    const elapsed = Date.now() - pendingShownAtRef.current;
    if (elapsed >= MIN_SPINNER_MS) {
      setPendingOpen(false);
    } else {
      setTimeout(() => setPendingOpen(false), MIN_SPINNER_MS - elapsed);
    }
  }, []);
  const [outlineHeadings, setOutlineHeadings] = useState<OutlineHeading[]>([]);
  const [activeOutlineId, setActiveOutlineId] = useState<string | null>(null);

  const contentRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const markdownViewRef = useRef<MarkdownViewHandle | null>(null);

  const [findState, setFindState] = useState<FindState | null>(null);
  const [pulseNonce, setPulseNonce] = useState(0);

  const isFreshPickRef = useRef(false);
  const pendingLineNumberRef = useRef<number | null>(null);
  const editDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Edit mode: hook lives below (needs nav + toasts); callbacks before it
  // reach it through the ref.
  const editRef = useRef<EditMode | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const [unsavedPrompt, setUnsavedPrompt] = useState<UnsavedPrompt | null>(null);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const splitRef = useRef<HTMLDivElement>(null);
  const [historyDepths, setHistoryDepths] = useState<[boolean, boolean]>([false, false]);
  const previewDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPreviewRef = useRef<string | null>(null);

  const display = useDisplaySettings();
  const { announce, announceAssertive } = useAnnounce();
  const outlineVisible = display.outline;
  const minimapVisible = display.minimap;
  // Exports keep a light theme's code colors and recolor a dark theme's.
  const viewTheme = useMemo<ViewTheme>(
    () => ({ colors: display.resolvedColors, appearance: display.resolvedAppearance }),
    [display.resolvedColors, display.resolvedAppearance]
  );
  // Both appearances, for diagrams whose own background calls for the other
  // one. The active appearance is the resolved scale, so Neutral's diagrams keep
  // the macOS accent; the other keeps the stock accent, which only shows when an
  // authored background flips a diagram to it.
  const palette = useMemo<ColorTheme>(
    () => ({
      ...(Object.hasOwn(themes, display.colorTheme) ? themes[display.colorTheme] : themes.warm),
      [display.resolvedAppearance]: display.resolvedColors,
    }),
    [display.colorTheme, display.resolvedAppearance, display.resolvedColors]
  );

  const closeFind = useCallback(() => {
    if (editDebounceRef.current) {
      clearTimeout(editDebounceRef.current);
      editDebounceRef.current = null;
    }
    isFreshPickRef.current = false;
    pendingLineNumberRef.current = null;
    setFindState((prev) => {
      if (!prev) return null;
      if (prev.dismissing) return prev;
      return { ...prev, dismissing: true };
    });
    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    fadeTimerRef.current = setTimeout(() => {
      fadeTimerRef.current = null;
      setFindState(null);
    }, FIND_FADE_MS);
  }, []);

  const handleOpenPalette = useCallback(() => {
    closeFind();
    setSearchVisible(true);
  }, [closeFind]);

  // In edit mode CodeMirror owns find: its panel, its shortcuts, its matches.
  // Returns whether it took the command (false in read mode or when the
  // editor isn't mounted, e.g. preview layout).
  const editorFind = useCallback((command: 'open' | 'next' | 'prev') => {
    const view = editorViewRef.current;
    if (!editRef.current?.editMode || !view) return false;
    if (command === 'open') openSearchPanel(view);
    else if (command === 'next') findNext(view);
    else findPrevious(view);
    return true;
  }, []);

  const applyHighlight = useCallback((query: string, lineNumber?: number) => {
    if (fadeTimerRef.current) {
      clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    isFreshPickRef.current = true;
    pendingLineNumberRef.current = lineNumber ?? null;
    setFindState({
      query,
      mode: 'multi-persistent',
      matchCount: 0,
      currentIndex: 0,
      isCapped: false,
      suppressBar: false,
      dismissing: false,
    });
  }, []);

  const handleMatchesChanged = useCallback(
    (count: number, isCapped: boolean) => {
      const pending = pendingLineNumberRef.current;
      pendingLineNumberRef.current = null;
      const wasFreshPick = isFreshPickRef.current;
      isFreshPickRef.current = false;

      let scrollTarget: number | null = null;
      setFindState((prev) => {
        if (!prev) return null;

        let finalIndex = 0;
        if (count > 0) {
          if (wasFreshPick && pending !== null && markdownViewRef.current) {
            const idx = markdownViewRef.current.focusMatchAtLine(pending);
            if (idx !== null) finalIndex = idx;
          } else if (!wasFreshPick) {
            finalIndex = Math.min(Math.max(prev.currentIndex, 0), count - 1);
          }
        }

        let mode: FindMode;
        if (count === 0) mode = 'zero';
        else if (isCapped) mode = 'over-cap';
        else mode = 'multi-persistent';

        const suppressBar = count === 1 && wasFreshPick;

        scrollTarget = count > 0 ? finalIndex : null;
        return { ...prev, matchCount: count, isCapped, mode, currentIndex: finalIndex, suppressBar };
      });

      if (scrollTarget !== null) {
        requestAnimationFrame(() => {
          markdownViewRef.current?.scrollToMatch(scrollTarget as number);
        });
      }
    },
    []
  );

  useEffect(() => {
    if (!findState || findState.matchCount === 0) return;
    markdownViewRef.current?.scrollToMatch(findState.currentIndex);
  }, [findState?.currentIndex, findState?.matchCount]);

  useEffect(() => {
    if (!findState) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeFind();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [findState, closeFind]);

  // Silent single-match pick: highlight persists until the user signals intent
  // to move on. Wheel/click/keydown all count. Programmatic scroll-to-match
  // doesn't fire `wheel`, so we don't need to wait before arming.
  useEffect(() => {
    if (!findState?.suppressBar) return;
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;

    const handleWheel = () => closeFind();
    const handleClick = () => closeFind();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Meta' || e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt') return;
      closeFind();
    };

    scrollEl.addEventListener('wheel', handleWheel, { passive: true });
    scrollEl.addEventListener('click', handleClick);
    window.addEventListener('keydown', handleKey);
    return () => {
      scrollEl.removeEventListener('wheel', handleWheel);
      scrollEl.removeEventListener('click', handleClick);
      window.removeEventListener('keydown', handleKey);
    };
  }, [findState?.suppressBar, closeFind]);

  // Announce for screen readers when we enter silent-pick mode (the FindBar's
  // own announcement doesn't run because the bar is hidden).
  useEffect(() => {
    if (!findState?.suppressBar) return;
    announce(findState.query ? `1 match for ${findState.query}` : '1 match');
  }, [findState?.suppressBar, findState?.query, announce]);

  useEffect(() => {
    return () => {
      if (editDebounceRef.current) clearTimeout(editDebounceRef.current);
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    };
  }, []);

  const handleFindQueryChange = useCallback((newQuery: string) => {
    if (editDebounceRef.current) clearTimeout(editDebounceRef.current);
    editDebounceRef.current = setTimeout(() => {
      editDebounceRef.current = null;
      isFreshPickRef.current = false;
      setFindState((prev) => (prev ? { ...prev, query: newQuery } : null));
    }, FIND_QUERY_DEBOUNCE_MS);
  }, []);

  const cycleMatchNext = useCallback(() => {
    if (!findState || findState.matchCount <= 1) {
      handleOpenPalette();
      return;
    }
    setFindState((prev) => {
      if (!prev || prev.matchCount <= 1) return prev;
      const next = (prev.currentIndex + 1) % prev.matchCount;
      const wrapped = prev.currentIndex === prev.matchCount - 1 && next === 0;
      if (wrapped) {
        announce('Wrapped to first match');
        setPulseNonce((n) => n + 1);
      }
      return { ...prev, currentIndex: next };
    });
  }, [findState, handleOpenPalette, announce]);

  const cycleMatchPrev = useCallback(() => {
    if (!findState || findState.matchCount <= 1) {
      handleOpenPalette();
      return;
    }
    setFindState((prev) => {
      if (!prev || prev.matchCount <= 1) return prev;
      const prevIdx = (prev.currentIndex - 1 + prev.matchCount) % prev.matchCount;
      const wrapped = prev.currentIndex === 0 && prevIdx === prev.matchCount - 1;
      if (wrapped) {
        announce('Wrapped to last match');
        setPulseNonce((n) => n + 1);
      }
      return { ...prev, currentIndex: prevIdx };
    });
  }, [findState, handleOpenPalette, announce]);

  const addToast = useCallback((message: string, type: Toast['type'] = 'info') => {
    const id = ++toastId;
    setToasts((prev) => [...prev, { id, message, type }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const prevZoomRef = useRef(display.zoom);
  useEffect(() => {
    if (prevZoomRef.current !== display.zoom) {
      announce(`Zoom ${Math.round(display.zoom * 100)}%`);
      prevZoomRef.current = display.zoom;
    }
  }, [display.zoom, announce]);

  const prevFileRef = useRef(filePath);
  useEffect(() => {
    if (filePath && prevFileRef.current !== filePath) {
      announce(`Opened ${filePath.split('/').pop()}`);
    }
    prevFileRef.current = filePath;
  }, [filePath, announce]);

  // Notify main process of file state for dynamic menu
  useEffect(() => {
    window.electronAPI.setMenuHasFile(content !== null);
  }, [content]);

  const showDocument = useCallback((path: string, fileContent: string) => {
    perfMark('render-start');
    setContent(fileContent);
    editRef.current?.syncDocument(fileContent);
    // Measure render on next frame (after React commits the DOM)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        perfMeasure('render', 'render-start');
      });
    });
    setFilePath(path);
    setFileDeleted(false);
    setFileError(null);
  }, []);

  const readFileForNavigation = useCallback(async (path: string) => {
    perfMark('file-load-start');
    const fileContent = await window.electronAPI.readFile(path);
    perfMeasure('file-load', 'file-load-start');
    return fileContent;
  }, []);

  const handleNavigationReadError = useCallback(() => {
    addToast('Failed to read file', 'error');
    announceAssertive('Error: could not read file');
  }, [addToast, announceAssertive]);

  const nav = useFileNavigation({
    scrollRef: scrollContainerRef,
    readFile: readFileForNavigation,
    show: showDocument,
    onReadError: handleNavigationReadError,
    onNavigate: closeFind,
    announce,
  });
  const { reset: resetHistory, goBack, goForward } = nav;

  // The preview mirrors the editor buffer on a debounce, so a keystroke
  // doesn't reparse the whole document; leaving or replacing the doc cancels
  // whatever is pending so a stale mirror can't land on another file.
  const onBufferChange = useCallback((text: string) => {
    pendingPreviewRef.current = text;
    if (previewDebounceRef.current) clearTimeout(previewDebounceRef.current);
    previewDebounceRef.current = setTimeout(() => {
      previewDebounceRef.current = null;
      const pending = pendingPreviewRef.current;
      pendingPreviewRef.current = null;
      if (pending !== null) setContent(pending);
    }, 300);
  }, []);

  const confirmUnsaved = useCallback((fileName: string) =>
    new Promise<DirtyChoice>((resolve) => {
      setUnsavedPrompt({
        kind: 'unsaved',
        fileName,
        resolve: (choice) => {
          setUnsavedPrompt(null);
          resolve(choice);
        },
      });
    }), []);

  const confirmOverwrite = useCallback((fileName: string) =>
    new Promise<boolean>((resolve) => {
      setUnsavedPrompt({
        kind: 'overwrite',
        fileName,
        resolve: (choice) => {
          setUnsavedPrompt(null);
          resolve(choice === 'save');
        },
      });
    }), []);

  const edit = useEditMode({
    filePath,
    content: content ?? '',
    onBufferChange,
    writeFile: window.electronAPI.writeFile,
    canWriteFile: window.electronAPI.canWriteFile,
    confirmUnsaved,
    confirmOverwrite,
    toast: addToast,
    announce,
  });
  editRef.current = edit;

  // A pending mirror mustn't land on another document or after read mode is back.
  useEffect(() => {
    return () => {
      if (previewDebounceRef.current) {
        clearTimeout(previewDebounceRef.current);
        previewDebounceRef.current = null;
      }
      pendingPreviewRef.current = null;
    };
  }, [filePath, edit.editMode]);

  // Main's close guard reads this.
  useEffect(() => {
    window.electronAPI.setUnsaved(edit.dirty);
  }, [edit.dirty]);

  // "Save" in the native close dialog: the window stays open if the write fails.
  useEffect(() => {
    return window.electronAPI.onSaveAndClose(() => {
      void editRef.current?.save().then((ok) => {
        if (ok) window.electronAPI.confirmClose();
      });
    });
  }, []);

  const guardedGoBack = useCallback(() => editRef.current?.guardDirty(() => goBack()), [goBack]);
  const guardedGoForward = useCallback(() => editRef.current?.guardDirty(() => goForward()), [goForward]);

  // Everything that swaps the document goes through the dirty guard; the
  // resolved value is false both for "couldn't read" and "cancelled", so the
  // guard's own null marks the cancel for callers that set an error on false.
  const navigateWithGuard = useCallback(
    async (path: string, anchor?: string | null): Promise<boolean | null> => {
      let result: boolean | null = null;
      await edit.guardDirty(async () => {
        result = await nav.navigateTo(path, anchor);
      });
      return result;
    },
    [edit.guardDirty, nav.navigateTo],
  );

  // Copy/export read the DOM, so land the pending mirror first.
  const flushPreview = useCallback(() => {
    if (!previewDebounceRef.current) return;
    clearTimeout(previewDebounceRef.current);
    previewDebounceRef.current = null;
    const pending = pendingPreviewRef.current;
    pendingPreviewRef.current = null;
    if (pending !== null) flushSync(() => setContent(pending));
  }, []);

  const handleEditCommand = useCallback((command: EditCommand) => {
    const view = editorViewRef.current;
    const format = (fn: FormatFn) => {
      if (view) applyFormat(view, fn);
    };
    switch (command.kind) {
      case 'inline': format((t, s, e) => toggleInline(t, s, e, command.marker)); break;
      case 'heading': format((t, s, e) => toggleHeading(t, s, e, command.level)); break;
      case 'prefix': format((t, s, e) => togglePrefix(t, s, e, command.prefix)); break;
      case 'block': format((t, s, e) => insertBlock(t, s, e, command.block)); break;
      case 'link': format((t, s, e) => insertLink(t, s, e, command.image)); break;
      case 'undo': if (view) editorCommands.undo(view); break;
      case 'redo': if (view) editorCommands.redo(view); break;
      case 'save': editRef.current?.save(); break;
    }
  }, []);

  // Dragging the divider sizes the editor pane; the preview takes what's left.
  const startDividerDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const split = splitRef.current;
    if (!split) return;
    const rect = split.getBoundingClientRect();
    const move = (ev: MouseEvent) => {
      setSplitRatio(Math.min(0.8, Math.max(0.2, (ev.clientX - rect.left) / rect.width)));
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }, []);

  // Tell main what this window shows (see useWindowState). While a restored
  // window is getting its scroll position back, report that position rather
  // than wherever the page is mid-load.
  const heldScrollRef = useRef<number | null>(null);
  const getScrollTop = useCallback(
    () => heldScrollRef.current ?? scrollContainerRef.current?.scrollTop ?? 0,
    [],
  );
  useWindowState({ filePath, dirPath, scrollContainerRef, getScrollTop });

  // A restored window goes back to where it was once its content is on screen.
  useEffect(() => {
    const top = heldScrollRef.current;
    const scrollEl = scrollContainerRef.current;
    const contentEl = contentRef.current;
    if (top === null || pendingOpen !== false || !scrollEl || !contentEl) return;
    return holdScrollPosition(scrollEl, contentEl, top, {
      ms: RESTORE_SCROLL_HOLD_MS,
      onDone: () => {
        heldScrollRef.current = null;
      },
    });
  }, [content, pendingOpen]);

  // The open folder, through a ref for callbacks that run later than the
  // render that made them: openHere once its dialog has closed, and the
  // listeners below, which are registered once per effect run.
  const dirPathRef = useRef(dirPath);
  dirPathRef.current = dirPath;

  const openHere = useCallback(async () => {
    try {
      const result = await window.electronAPI.openDialog();
      if (!result) return;
      closeFind();
      if (result.type === 'file') {
        // Same rule as a file from outside: one outside the open folder
        // replaces the folder; one inside it keeps the sidebar.
        const openFolder = dirPathRef.current;
        if (openFolder !== null && !isInsideFolder(result.filePath, openFolder)) {
          setDirEntries(null);
          setDirPath(null);
          setSidebarVisible(false);
        }
        setContent(result.content);
        editRef.current?.syncDocument(result.content);
        setFilePath(result.filePath);
        setFileDeleted(false);
        setFileError(null);
        resetHistory(result.filePath);
        if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
      } else {
        setDirEntries(result.entries);
        setDirPath(result.dirPath);
        setSidebarVisible(true);
        const first = findFirstFile(result.entries);
        if (!first) {
          setContent(null);
          setFilePath(null);
          setFileDeleted(false);
          setFileError(null);
          addToast('No Markdown files found in this directory', 'info');
          return;
        }
        const fileContent = await window.electronAPI.readFile(first);
        setContent(fileContent);
        editRef.current?.syncDocument(fileContent);
        setFilePath(first);
        setFileDeleted(false);
        setFileError(null);
        resetHistory(first);
        if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
      }
    } catch (error) {
      addToast(openFailureMessage(error), 'error');
    }
  }, [addToast, closeFind, resetHistory]);

  // The Open dialog replaces the document: ask about unsaved edits first.
  const openWithGuard = useCallback(() => editRef.current?.guardDirty(() => openHere()), [openHere]);

  const handleOpen = useCallback(async () => {
    const hasContent = content !== null || dirPath !== null;
    if (hasContent) {
      try {
        await window.electronAPI.openDialogInNewWindow();
      } catch (error) {
        addToast(openFailureMessage(error), 'error');
      }
      return;
    }
    await openWithGuard();
  }, [addToast, content, dirPath, openWithGuard]);

  // ⌘-click in the sidebar, and Open in New Window in a file's menu.
  const handleOpenInNewWindow = useCallback(async (path: string) => {
    try {
      await window.electronAPI.openInNewWindow(path);
    } catch (error) {
      addToast(openFailureMessage(error), 'error');
    }
  }, [addToast]);

  const handleFileSelect = useCallback(async (path: string) => {
    const navigated = await navigateWithGuard(path);
    if (navigated === false) setFileError('Could not read the file.');
  }, [navigateWithGuard]);

  const handleFileSelectWithQuery = useCallback(
    async (path: string, query: string, lineNumber?: number) => {
      if (path !== filePath) {
        const navigated = await navigateWithGuard(path);
        if (!navigated) return;
      }
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          applyHighlight(query, lineNumber);
        });
      });
    },
    [filePath, applyHighlight, navigateWithGuard]
  );

  // Diagrams are re-rendered for print first; say so when that isn't instant.
  const announceDiagramPrep = useCallback(() => {
    if (exportNeedsRendering(contentRef.current)) addToast('Preparing diagrams…', 'info');
  }, [addToast]);

  const handleExportPDF = useCallback(async () => {
    flushPreview();
    announceDiagramPrep();
    const payload = await preparePrintPayload(contentRef.current, filePath, viewTheme);
    if (!payload) return;
    const result = await window.electronAPI.exportPDF(payload);
    if (result === 'saved') addToast('PDF exported', 'success');
    else if (result === 'failed') addToast('PDF export failed', 'error');
  }, [addToast, announceDiagramPrep, filePath, viewTheme, flushPreview]);

  const handlePrint = useCallback(async () => {
    flushPreview();
    announceDiagramPrep();
    const payload = await preparePrintPayload(contentRef.current, filePath, viewTheme);
    if (!payload) return;
    try {
      const result = await window.electronAPI.print(payload);
      if (result === 'failed') addToast('Print failed', 'error');
    } catch {
      addToast('Print failed', 'error');
    }
  }, [addToast, announceDiagramPrep, filePath, viewTheme, flushPreview]);

  const handleFileContextMenu = useCallback((e: React.MouseEvent, path: string) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, filePath: path });
  }, []);

  const handleCopyHTML = useCallback(async () => {
    flushPreview();
    if (!contentRef.current) return;
    announceDiagramPrep();
    const html = await prepareCopyHtml(contentRef.current, viewTheme);
    if (await window.electronAPI.writeClipboardHTML(html)) addToast('Copied to clipboard', 'success');
    else addToast('Copy failed', 'error');
  }, [addToast, announceDiagramPrep, viewTheme, flushPreview]);

  useFileWatcher(filePath, {
    onChanged: async (path) => {
      try {
        const fileContent = await window.electronAPI.readFile(path);
        // While editing, the hook decides: a clean buffer takes the reload,
        // a dirty one just gets the conflict flag and keeps its text.
        if (editRef.current?.editMode) {
          editRef.current.onFileChanged(fileContent);
          if (!editRef.current.dirty) addToast('File updated', 'info');
          return;
        }
        setContent(fileContent);
        setFileDeleted(false);
        setFileError(null);
        addToast('File updated', 'info');
      } catch {
        setFileError('File changed but could not be re-read.');
      }
    },
    onDeleted: () => {
      if (editRef.current?.dirty) {
        // The buffer is the only copy left; keep it and say so.
        addToast('File was deleted on disk — your edits are unsaved', 'warning');
        announceAssertive('File was deleted on disk');
        return;
      }
      setFileDeleted(true);
      addToast('File was deleted', 'error');
      announceAssertive('File was deleted');
    },
  });

  // Directory watching — live-update sidebar when files are added/removed
  useEffect(() => {
    if (!dirPath) return;

    window.electronAPI.watchDir(dirPath);

    const removeEntriesUpdated = window.electronAPI.onDirEntriesUpdated((entries) => {
      setDirEntries(entries as FileEntry[]);
    });

    return () => {
      window.electronAPI.unwatchDir();
      removeEntriesUpdated();
    };
  }, [dirPath]);

  useKeyboardShortcuts({
    onZoomIn: display.zoomIn,
    onZoomOut: display.zoomOut,
    onZoomReset: display.resetZoom,
    onOpen: handleOpen,
    onFind: () => { if (!editorFind('open')) handleOpenPalette(); },
    onNextMatch: () => { if (!editorFind('next')) cycleMatchNext(); },
    onPrevMatch: () => { if (!editorFind('prev')) cycleMatchPrev(); },
    onToggleMinimap: () => display.setMinimap(!display.minimap),
  });

  useEffect(() => {
    window.electronAPI.getNudgeState().then(setNudgeState);
  }, []);

  const syncOutlineHeadings = useCallback(() => {
    const markdownBody = contentRef.current?.querySelector('.markdown-body');
    if (!markdownBody) {
      setOutlineHeadings([]);
      setActiveOutlineId(null);
      return;
    }

    const nextHeadings = Array.from(markdownBody.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'))
      .map((heading) => {
        const id = heading.dataset.outlineId || heading.id;
        const text = heading.textContent?.trim() || '';
        const level = Number(heading.tagName.slice(1)) as OutlineHeading['level'];

        if (!id || !text) return null;
        return { id, text, level };
      })
      .filter((heading): heading is OutlineHeading => heading !== null);

    setOutlineHeadings(nextHeadings);
    setActiveOutlineId((current) => (
      current && nextHeadings.some((heading) => heading.id === current)
        ? current
        : nextHeadings[0]?.id ?? null
    ));
  }, []);

  useEffect(() => {
    if (content === null) {
      setOutlineHeadings([]);
      setActiveOutlineId(null);
      return;
    }
    if (pendingOpen !== false) return;

    let frame = requestAnimationFrame(syncOutlineHeadings);
    const contentNode = contentRef.current;
    if (!contentNode) {
      return () => cancelAnimationFrame(frame);
    }

    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncOutlineHeadings);
    });

    observer.observe(contentNode, { childList: true, subtree: true, characterData: true });

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [content, pendingOpen, syncOutlineHeadings]);

  const handleOutlineSelect = useCallback((id: string) => {
    const container = scrollContainerRef.current;
    const target = contentRef.current?.querySelector<HTMLElement>(`[data-outline-id="${id}"]`);
    if (!container || !target) return;

    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 24;

    container.scrollTo({
      top: Math.max(0, nextTop),
      behavior: 'smooth',
    });
    setActiveOutlineId(id);
  }, []);

  useEffect(() => {
    const container = scrollContainerRef.current;
    const contentNode = contentRef.current;
    if (!container || !contentNode || outlineHeadings.length === 0) {
      setActiveOutlineId(null);
      return;
    }

    let frame = 0;
    const updateActiveHeading = () => {
      const containerTop = container.getBoundingClientRect().top;
      let nextActiveId = outlineHeadings[0]?.id ?? null;

      for (const heading of outlineHeadings) {
        const element = contentNode.querySelector<HTMLElement>(`[data-outline-id="${heading.id}"]`);
        if (!element) continue;
        if (element.getBoundingClientRect().top - containerTop <= 48) {
          nextActiveId = heading.id;
        } else {
          break;
        }
      }

      setActiveOutlineId(nextActiveId);
    };

    const scheduleUpdate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateActiveHeading);
    };

    scheduleUpdate();
    container.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);

    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [outlineHeadings]);

  // Listen for silent auto-update completion
  useEffect(() => {
    // Check if an update was already downloaded before this component mounted
    window.electronAPI.getUpdateStatus().then((result) => {
      if (result.status === 'downloaded' && result.version) {
        setUpdateReady({ version: result.version, notes: result.notes ?? null });
        setUpdateVisible(true);
      }
    });

    const removeReady = window.electronAPI.onUpdateReady((info) => {
      setUpdateReady(info);
      setUpdateVisible(true);
    });

    return () => { removeReady(); };
  }, []);

  // Handle menu events from main process
  useEffect(() => {
    const removeMenu = window.electronAPI.onMenuEvent((event) => {
      switch (event) {
        case 'open': handleOpen(); break;
        case 'export-pdf': handleExportPDF(); break;
        case 'print': handlePrint(); break;
        case 'find': if (!editorFind('open')) handleOpenPalette(); break;
        case 'find-next': if (!editorFind('next')) cycleMatchNext(); break;
        case 'find-previous': if (!editorFind('prev')) cycleMatchPrev(); break;
        case 'copy-formatted': void handleCopyHTML(); break;
        case 'zoom-in': display.zoomIn(); break;
        case 'zoom-out': display.zoomOut(); break;
        case 'zoom-reset': display.resetZoom(); break;
        case 'nav-back': guardedGoBack(); break;
        case 'nav-forward': guardedGoForward(); break;
        case 'file-save': editRef.current?.save(); break;
        case 'edit-toggle': editRef.current?.toggleEdit(); break;
        case 'toggle-sidebar': setSidebarVisible((v) => !v); break;
        case 'toggle-line-numbers': display.setLineNumbers(!display.lineNumbers); break;
        case 'width-default': display.setContentWidth('default'); break;
        case 'width-wide': display.setContentWidth('wide'); break;
        case 'settings': setSettingsVisible(true); break;
        case 'show-about': setAboutVisible(true); break;
        // Forget any update shown earlier, so the dialog asks main what it has
        // now, even when it's already open.
        case 'check-for-updates': setUpdateReady(null); setUpdateCheckRequest((n) => n + 1); setUpdateVisible(true); break;
      }
    });

    const removeFileOpen = window.electronAPI.onFileOpen((path, fileContent) => {
      void editRef.current?.guardDirty(() => {
        closeFind();
        // Opened into a window that's still restoring, it starts at the top,
        // not at the restored file's position.
        heldScrollRef.current = null;
        // A file from outside the open folder replaces the folder; a file
        // inside it keeps the sidebar, which highlights it.
        const openFolder = dirPathRef.current;
        if (openFolder !== null && !isInsideFolder(path, openFolder)) {
          setDirEntries(null);
          setDirPath(null);
          setSidebarVisible(false);
        }
        setContent(fileContent);
        editRef.current?.syncDocument(fileContent);
        setFilePath(path);
        setFileDeleted(false);
        setFileError(null);
        resetHistory(path);
        clearPendingWithMinTime();
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
      });
    });

    const removeDirOpen = window.electronAPI.onDirOpen((dirOpenPath, entries) => {
      void editRef.current?.guardDirty(async () => {
        closeFind();
        // Opened into a window that's still restoring, its first file starts at
        // the top too.
        heldScrollRef.current = null;
        setDirEntries(entries);
        setDirPath(dirOpenPath);
        setSidebarVisible(true);
        clearPendingWithMinTime();
        const first = findFirstFile(entries);
        if (!first) {
          // Nothing to show: don't leave the previous document under the new sidebar.
          setContent(null);
          setFilePath(null);
          setFileDeleted(false);
          setFileError(null);
          addToast('No Markdown files found in this directory', 'info');
          return;
        }
        try {
          const fileContent = await window.electronAPI.readFile(first);
          setContent(fileContent);
          editRef.current?.syncDocument(fileContent);
          setFilePath(first);
          setFileDeleted(false);
          setFileError(null);
          resetHistory(first);
          if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
        } catch {
          addToast('Failed to read file', 'error');
        }
      });
    });

    const removeDropRejected = window.electronAPI.onDropRejected(({ unsupported, unreadable }) => {
      if (unsupported > 0) addToast('Emdy opens Markdown files and folders', 'info');
      if (unreadable > 0) addToast("Couldn't read the dropped file", 'error');
    });

    const removeRestore = window.electronAPI.onWindowRestore((state) => {
      void editRef.current?.guardDirty(() => {
        closeFind();
        if (state.dirPath !== null && state.entries !== null) {
          setDirEntries(state.entries);
          setDirPath(state.dirPath);
          setSidebarVisible(true);
        }
        heldScrollRef.current = state.scrollTop > 0 ? state.scrollTop : null;
        setContent(state.content);
        editRef.current?.syncDocument(state.content);
        setFilePath(state.filePath);
        setFileDeleted(false);
        setFileError(null);
        resetHistory(state.filePath);
        clearPendingWithMinTime();
      });
    });

    // Main holds what it sends this window until now: a message that arrives
    // before these listeners exist is lost. Saying so again when the effect
    // re-runs is harmless.
    window.electronAPI.reportReady();

    return () => { removeMenu(); removeFileOpen(); removeDirOpen(); removeDropRejected(); removeRestore(); };
  }, [handleOpen, handleExportPDF, handlePrint, display, addToast, closeFind, handleOpenPalette, cycleMatchNext, cycleMatchPrev, resetHistory, guardedGoBack, guardedGoForward, editorFind, handleCopyHTML]);

  // Mouse back/forward buttons
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        guardedGoBack();
      } else if (e.button === 4) {
        e.preventDefault();
        guardedGoForward();
      }
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [guardedGoBack, guardedGoForward]);

  // Welcome = nothing loaded at all. Once a folder or file is open, show toolbar.
  const isWelcome = content === null && dirEntries === null;
  const showToolbar = content !== null || dirEntries !== null;

  const fontFamilyVar =
    display.fontFamily === 'sans' ? 'var(--font-sans)' :
    display.fontFamily === 'serif' ? 'var(--font-serif)' :
    'var(--font-mono)';

  const designParsed = useMemo(
    () => (content !== null ? parseDesignMd(content) ?? parseCssDesignMd(content, filePath) : null),
    [content, filePath]
  );

  const markdownStyle = useMemo(() => ({
    width: '100%',
    fontFamily: fontFamilyVar,
    fontSize: `${display.zoom}rem`,
    maxWidth: display.contentWidth === 'wide'
      ? '100%'
      : `min(${DEFAULT_CONTENT_WIDTH * display.zoom}px, 100%)`,
  }), [fontFamilyVar, display.zoom, display.contentWidth]);

  const renderContent = () => {
    // Spinner wins for its minimum display time, even if content has already arrived.
    if (pendingOpen === 'checking' || pendingOpen === true) {
      return (
        <main id="main-content" className="empty-state">
          <span className="loading-spinner" role="progressbar" aria-label="Loading" />
        </main>
      );
    }
    if (fileDeleted) {
      return (
        <main id="main-content">
          <EmptyState type="file-deleted" onAction={openHere} actionLabel="Open Another File" />
        </main>
      );
    }
    if (fileError) {
      return (
        <main id="main-content">
          <EmptyState type="error" message={fileError} onAction={openHere} actionLabel="Open Another File" />
        </main>
      );
    }
    if (content === null && dirEntries !== null) {
      return (
        <main id="main-content" className="empty-state">
          <p className="empty-state-message">Select a file to start reading</p>
        </main>
      );
    }
    if (content === null) {
      return (
        <main id="main-content">
          <WelcomeView onOpen={handleOpen} />
        </main>
      );
    }
    const highlight = findState
      ? {
          query: findState.query,
          currentIndex: findState.currentIndex,
          mode: 'multi-persistent' as const,
          dismissing: findState.dismissing,
        }
      : null;

    const findBarMode: FindBarMode = findState?.mode ?? 'multi-persistent';
    const findBarVisible = findState !== null && !findState.suppressBar && !findState.dismissing;

    return (
      <main id="main-content" className="content-column">
        <SupportBanner nudgeState={nudgeState} />
        <div className="content-wrapper">
          <OutlinePanel
            visible={outlineVisible}
            headings={outlineHeadings}
            activeHeadingId={activeOutlineId}
            onHeadingSelect={handleOutlineSelect}
          />
          {edit.editMode && edit.layout !== 'preview' ? (
            <div className="edit-split" ref={splitRef}>
              <div
                className="editor-pane"
                style={edit.layout === 'split' ? { width: `${splitRatio * 100}%` } : undefined}
              >
                <EditToolbar
                  layout={edit.layout}
                  onLayout={edit.setLayout}
                  onCommand={handleEditCommand}
                  dirty={edit.dirty}
                  canUndo={historyDepths[0]}
                  canRedo={historyDepths[1]}
                />
                <EditorPane
                  value={edit.buffer}
                  onChange={edit.onChange}
                  dark={display.resolvedAppearance === 'dark'}
                  viewRef={editorViewRef}
                  onHistory={(canUndo, canRedo) => setHistoryDepths([canUndo, canRedo])}
                />
              </div>
              {edit.layout === 'split' && (
                <div
                  className="editor-divider"
                  onMouseDown={startDividerDrag}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize editor"
                />
              )}
              {edit.layout === 'split' && (
              <div className={`content-area edit-preview${minimapVisible ? ' hide-scrollbar' : ''}`} ref={scrollContainerRef}>
                <MarkdownView
                  ref={markdownViewRef}
                  content={content}
                  designTokens={designParsed?.tokens ?? null}
                  // Tokens read from CSS are still in the document's code blocks, so
                  // only show them where a section heading names them.
                  designAppendix={designParsed?.source !== 'css'}
                  colors={display.resolvedColors}
                  palette={palette}
                  contentWidth={display.contentWidth}
                  lineNumbers={display.lineNumbers}
                  zoom={display.zoom}
                  filePath={filePath}
                  style={markdownStyle}
                  contentRef={contentRef}
                  highlight={highlight}
                  onMatchesChanged={handleMatchesChanged}
                  onNavigateFile={navigateWithGuard}
                  onNavigateAnchor={nav.navigateAnchor}
                />
              </div>
              )}
            </div>
          ) : edit.editMode && edit.layout === 'preview' ? (
            <div className="editor-pane edit-preview-pane">
              <EditToolbar
                layout={edit.layout}
                onLayout={edit.setLayout}
                onCommand={handleEditCommand}
                dirty={edit.dirty}
                canUndo={historyDepths[0]}
                canRedo={historyDepths[1]}
              />
              <div className={`content-area edit-preview${minimapVisible ? ' hide-scrollbar' : ''}`} ref={scrollContainerRef}>
                <MarkdownView
                  ref={markdownViewRef}
                  content={content}
                  designTokens={designParsed?.tokens ?? null}
                  // Tokens read from CSS are still in the document's code blocks, so
                  // only show them where a section heading names them.
                  designAppendix={designParsed?.source !== 'css'}
                  colors={display.resolvedColors}
                  palette={palette}
                  contentWidth={display.contentWidth}
                  lineNumbers={display.lineNumbers}
                  zoom={display.zoom}
                  filePath={filePath}
                  style={markdownStyle}
                  contentRef={contentRef}
                  highlight={highlight}
                  onMatchesChanged={handleMatchesChanged}
                  onNavigateFile={navigateWithGuard}
                  onNavigateAnchor={nav.navigateAnchor}
                />
              </div>
            </div>
          ) : (
            <div className={`content-area${minimapVisible ? ' hide-scrollbar' : ''}`} ref={scrollContainerRef}>
              <MarkdownView
                ref={markdownViewRef}
                content={content}
                designTokens={designParsed?.tokens ?? null}
                // Tokens read from CSS are still in the document's code blocks, so
                // only show them where a section heading names them.
                designAppendix={designParsed?.source !== 'css'}
                colors={display.resolvedColors}
                palette={palette}
                contentWidth={display.contentWidth}
                lineNumbers={display.lineNumbers}
                zoom={display.zoom}
                filePath={filePath}
                style={markdownStyle}
                contentRef={contentRef}
                highlight={highlight}
                onMatchesChanged={handleMatchesChanged}
                onNavigateFile={navigateWithGuard}
                onNavigateAnchor={nav.navigateAnchor}
              />
            </div>
          )}
          <Minimap
            visible={minimapVisible}
            contentRef={contentRef}
            scrollContainerRef={scrollContainerRef}
            contentWidth={display.contentWidth}
            currentMatchIndex={findState?.currentIndex ?? null}
          />
        </div>
        <FindBar
          visible={findBarVisible}
          query={findState?.query ?? ''}
          currentIndex={findState?.currentIndex ?? 0}
          totalMatches={findState?.matchCount ?? 0}
          isCapped={findState?.isCapped ?? false}
          mode={findBarMode}
          pulseNonce={pulseNonce}
          onQueryChange={handleFindQueryChange}
          onNext={cycleMatchNext}
          onPrev={cycleMatchPrev}
          onClose={closeFind}
        />
        <StatusBar filePath={filePath} rootPath={dirPath} content={content} />
      </main>
    );
  };

  return (
    <div className="app">
      <SkipLink />
      <div className={`titlebar${isWelcome ? ' titlebar-compact' : ''}`} onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button, .toolbar-btn, .toolbar-dropdown-wrapper, .toolbar-filename, .toolbar-zoom-group')) return;
        window.electronAPI.toggleMaximize();
      }}>
        {showToolbar && (
          <Toolbar
            zoom={display.zoom}
            fontFamily={display.fontFamily}
            fileName={filePath ? filePath.split('/').pop() || null : null}
            filePath={filePath}
            onFileContextMenu={handleFileContextMenu}
            onZoomIn={display.zoomIn}
            onZoomOut={display.zoomOut}
            onZoomReset={display.resetZoom}
            onFontChange={display.setFontFamily}
            contentWidth={display.contentWidth}
            onContentWidthChange={display.setContentWidth}
            sidebarVisible={sidebarVisible}
            hasSidebar={dirEntries !== null}
            onToggleSidebar={() => setSidebarVisible((v) => !v)}
            outlineVisible={outlineVisible}
            hasOutline={outlineHeadings.length > 0}
            onToggleOutline={() => display.setOutline(!display.outline)}
            minimapVisible={minimapVisible}
            onToggleMinimap={() => display.setMinimap(!display.minimap)}
            onSearch={handleOpenPalette}
            onExportPDF={handleExportPDF}
            onCopyHTML={handleCopyHTML}
            onOpenSettings={() => setSettingsVisible(true)}
            hasContent={content !== null}
            canGoBack={nav.canGoBack}
            canGoForward={nav.canGoForward}
            onBack={guardedGoBack}
            onForward={guardedGoForward}
            editMode={edit.editMode}
            dirty={edit.dirty}
            onToggleEdit={() => edit.toggleEdit()}
          />
        )}
      </div>
      <CommandPalette
        visible={searchVisible}
        onClose={() => setSearchVisible(false)}
        onFileSelect={handleFileSelect}
        onFileSelectWithQuery={handleFileSelectWithQuery}
        currentFilePath={filePath}
        rootPath={dirPath}
      />
      <SettingsModal
        visible={settingsVisible}
        onClose={() => setSettingsVisible(false)}
        theme={display.theme}
        colorTheme={display.colorTheme}
        fontFamily={display.fontFamily}
        onFontChange={display.setFontFamily}
        systemAccentColor={display.systemAccentColor}
        onThemeChange={display.setTheme}
        onColorThemeChange={display.setColorTheme}
        minimap={display.minimap}
        outline={display.outline}
        onToggleMinimap={display.setMinimap}
        onToggleOutline={display.setOutline}
      />
      <UnsavedDialog prompt={unsavedPrompt} />
      <AboutDialog
        visible={aboutVisible}
        onClose={() => setAboutVisible(false)}
      />
      <UpdateDialog
        visible={updateVisible}
        onClose={() => setUpdateVisible(false)}
        readyVersion={updateReady}
        checkRequest={updateCheckRequest}
      />
      <div className="main-layout">
        {dirEntries && (
          <nav aria-label="Files" className={`sidebar-container${sidebarVisible ? ' open' : ''}`}>
            <DirectoryBrowser
              entries={dirEntries}
              activePath={filePath}
              rootPath={dirPath}
              onFileSelect={handleFileSelect}
              onFileContextMenu={handleFileContextMenu}
              onOpenInNewWindow={handleOpenInNewWindow}
            />
          </nav>
        )}
        {renderContent()}
      </div>
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      {contextMenu && (
        <FileContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          filePath={contextMenu.filePath}
          isOpenFile={contextMenu.filePath === filePath}
          onClose={() => setContextMenu(null)}
          onCopyHTML={handleCopyHTML}
          onExportPDF={handleExportPDF}
          onOpenInNewWindow={handleOpenInNewWindow}
        />
      )}
    </div>
  );
}
