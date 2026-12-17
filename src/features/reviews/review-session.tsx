"use client";

// The demo's in-memory review overlay. Reviews a manager creates or edits are
// kept here, on top of the synthetic base data. Nothing is written to cookies,
// localStorage, sessionStorage or a server, so the overlay lives exactly as
// long as this provider stays mounted:
//   - client navigation inside the manager area keeps it (the layout persists);
//   - a reload, a typed URL or navigating to any path outside /manager resets it.
//
// The initial state is empty on the server and in the browser, so the first
// client render always matches the server HTML (no hydration mismatch).

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { SaveMode } from "@/features/reviews/demo-messages";
import { employeeHref } from "@/features/reviews/review-links";
import { reviewKey } from "@/features/reviews/review-rules";
import type { MonthKey, Review } from "@/types/performance";

/**
 * What was just saved. The employee page shows it while you stay on that page.
 * It is cleared when you dismiss it, reset, or move to any other page.
 */
export type LastSaved = { employeeId: string; month: MonthKey; mode: SaveMode };

type ReviewSession = {
  /** Reviews created or edited in this session. Merge them over the base data. */
  overlayReviews: readonly Review[];
  changeCount: number;
  lastSaved: LastSaved | null;
  /** Adds the review, or replaces the session's review for the same employee and month. */
  saveReview: (review: Review, mode: SaveMode) => void;
  clearLastSaved: () => void;
  /** Drops every session change and the saved notice. */
  resetDemoChanges: () => void;
};

const ReviewSessionContext = createContext<ReviewSession | null>(null);

function isManagerPath(path: string): boolean {
  return path === "/manager" || path.startsWith("/manager/");
}

export function ReviewSessionProvider({ children }: { children: ReactNode }) {
  const [overlay, setOverlay] = useState<Readonly<Record<string, Review>>>({});
  const [lastSaved, setLastSaved] = useState<LastSaved | null>(null);

  const saveReview = useCallback((review: Review, mode: SaveMode) => {
    setOverlay((current) => ({
      ...current,
      [reviewKey(review.employeeId, review.month)]: review,
    }));
    setLastSaved({ employeeId: review.employeeId, month: review.month, mode });
  }, []);

  const clearLastSaved = useCallback(() => setLastSaved(null), []);

  // Next.js keeps a page, and the layout around it, mounted but hidden when
  // you navigate away, so "this provider unmounted" is not a reliable signal
  // that the manager left. The provider is never hidden from the router's point
  // of view, so it watches the path itself:
  //   - any path outside /manager discards every demo change (the promise the
  //     demo notices make: changes last until you reload or leave the manager area);
  //   - the saved message belongs to the employee page that follows a save, so
  //     it is cleared as soon as the path is anything but that page.
  // `pathname` is null only outside the Next.js router (unit tests).
  const pathname = usePathname();
  const [seenPath, setSeenPath] = useState(pathname);
  if (pathname !== seenPath) {
    setSeenPath(pathname);
    if (pathname !== null) {
      if (!isManagerPath(pathname)) {
        setOverlay({});
        setLastSaved(null);
      } else if (lastSaved && pathname !== employeeHref(lastSaved.employeeId)) {
        setLastSaved(null);
      }
    }
  }

  const resetDemoChanges = useCallback(() => {
    setOverlay({});
    setLastSaved(null);
  }, []);

  const value = useMemo<ReviewSession>(() => {
    const overlayReviews = Object.values(overlay);
    return {
      overlayReviews,
      changeCount: overlayReviews.length,
      lastSaved,
      saveReview,
      clearLastSaved,
      resetDemoChanges,
    };
  }, [overlay, lastSaved, saveReview, clearLastSaved, resetDemoChanges]);

  return <ReviewSessionContext.Provider value={value}>{children}</ReviewSessionContext.Provider>;
}

export function useReviewSession(): ReviewSession {
  const session = useContext(ReviewSessionContext);
  if (!session) {
    throw new Error("useReviewSession must be used inside <ReviewSessionProvider>.");
  }
  return session;
}
