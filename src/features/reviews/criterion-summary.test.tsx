import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CriterionSummary } from "./criterion-summary";

describe("CriterionSummary", () => {
  it("titles the card with the period and lists each criterion with its value", () => {
    render(
      <CriterionSummary
        headingId="h"
        periodLabel="December 2026"
        reviewCount={17}
        averages={{ outputQuality: 3.8, attendance: 4, teamwork: 3.5 }}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Team average by criterion (December 2026)" }),
    ).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText("Output Quality")).toBeInTheDocument();
    expect(within(items[0]).getByText("3.8")).toBeInTheDocument();
    expect(within(items[1]).getByText("4.0")).toBeInTheDocument();
    expect(screen.getByText(/From 17 reviews/)).toBeInTheDocument();
  });

  it("hides the decorative bars from assistive technology and scales them to 5", () => {
    const { container } = render(
      <CriterionSummary
        headingId="h"
        periodLabel="December 2026"
        reviewCount={1}
        averages={{ outputQuality: 2.5, attendance: 5, teamwork: 1 }}
      />,
    );

    const bars = container.querySelectorAll('[aria-hidden="true"]');
    expect(bars).toHaveLength(3);
    const widths = [...container.querySelectorAll<HTMLElement>("[style]")].map(
      (bar) => bar.style.width,
    );
    expect(widths).toEqual(["50%", "100%", "20%"]);
    expect(screen.getByText(/From 1 review /)).toBeInTheDocument();
  });

  it("shows an empty state, not zeros, when there are no reviews", () => {
    render(
      <CriterionSummary headingId="h" periodLabel="December 2026" reviewCount={0} averages={null} />,
    );

    expect(screen.getByText("No reviews for December 2026 yet")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.queryByText("0.0")).not.toBeInTheDocument();
  });
});
