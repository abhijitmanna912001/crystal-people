"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// One small piece of shared state for the manager's insight panel: does the draft
// editor hold edits that are not saved? The "Generate again" button is a sibling
// of the editor, so it can not see the editor's state; this lets the editor say so
// and the button read it, so replacing a draft never silently throws edits away.
//
// The flag is only a warning aid. The server never reads it: it decides nothing
// about what is allowed, and a missing provider simply means "no unsaved edits".
type Value = { unsaved: boolean; setUnsaved: (value: boolean) => void };
const WorkspaceContext = createContext<Value | null>(null);

export function InsightWorkspace({ children }: { children: ReactNode }) {
  const [unsaved, setUnsaved] = useState(false);
  const value = useMemo(() => ({ unsaved, setUnsaved }), [unsaved]);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** True while the draft editor holds edits that are not saved. */
export function useUnsavedEdits(): boolean {
  return useContext(WorkspaceContext)?.unsaved ?? false;
}

/** For the editor: report whether it holds unsaved edits, and clear it when it goes away. */
export function useReportUnsavedEdits(unsaved: boolean): void {
  const context = useContext(WorkspaceContext);
  const setUnsaved = context?.setUnsaved;
  useEffect(() => {
    setUnsaved?.(unsaved);
    return () => setUnsaved?.(false);
  }, [unsaved, setUnsaved]);
}
