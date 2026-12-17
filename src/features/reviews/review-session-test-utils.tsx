// Test helper shared by the component tests that need the session overlay.
// Not imported by application code.

import type { ReactNode } from "react";

import { type Review } from "@/types/performance";

import { ReviewSessionProvider, useReviewSession } from "./review-session";

export type Session = ReturnType<typeof useReviewSession>;

/** Renders one button per action. Clicking it runs the action with the live session. */
export function Controls({ actions }: { actions: Record<string, (session: Session) => void> }) {
  const session = useReviewSession();
  return (
    <div>
      {Object.entries(actions).map(([name, run]) => (
        <button key={name} type="button" onClick={() => run(session)}>
          {name}
        </button>
      ))}
    </div>
  );
}

export function withSession(children: ReactNode) {
  return <ReviewSessionProvider>{children}</ReviewSessionProvider>;
}

export function makeReview(overrides: Partial<Review> & Pick<Review, "employeeId" | "month">): Review {
  return {
    id: `rev-${overrides.employeeId}-${overrides.month}`,
    scores: { outputQuality: 4, attendance: 4, teamwork: 4 },
    feedback: "Demo feedback.",
    ...overrides,
  };
}
