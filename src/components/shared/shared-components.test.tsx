import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./empty-state";
import { KpiCard } from "./kpi-card";

describe("KpiCard", () => {
  it("shows the label, value and description in a labelled group", () => {
    render(<KpiCard label="Total employees" value={20} description="On the team" />);

    const group = screen.getByRole("group", { name: "Total employees" });
    expect(group).toHaveTextContent("20");
    expect(group).toHaveTextContent("On the team");
  });

  it("shows a zero value as 0, not as empty", () => {
    render(<KpiCard label="Pending" value={0} />);

    expect(screen.getByRole("group", { name: "Pending" })).toHaveTextContent("0");
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("shows an em dash with a text alternative for null and undefined", () => {
    render(
      <>
        <KpiCard label="Team average" value={null} />
        <KpiCard label="Other" value={undefined} />
      </>,
    );

    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getAllByText("No data")).toHaveLength(2);
    expect(screen.queryByText("NaN")).not.toBeInTheDocument();
  });

  it("omits the description when not given", () => {
    const { container } = render(<KpiCard label="Completed" value={17} />);

    expect(container.querySelectorAll("p")).toHaveLength(2);
  });
});

describe("EmptyState", () => {
  it("renders the title and description", () => {
    render(<EmptyState title="Nothing here" description="Try another search." />);

    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByText("Try another search.")).toBeInTheDocument();
  });

  it("renders the action when given", () => {
    render(<EmptyState title="Nothing here" action={<button type="button">Clear</button>} />);

    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });

  it("renders without a description or action", () => {
    render(<EmptyState title="Nothing here" />);

    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
