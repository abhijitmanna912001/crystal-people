import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SYNTHETIC_DATA_NOTICE } from "@/features/employees/synthetic-notice";

import { PageHeader } from "./page-header";
import { SampleDataBanner } from "./sample-data-banner";

describe("SampleDataBanner", () => {
  it("shows the synthetic data notice in a note region", () => {
    render(<SampleDataBanner />);

    expect(screen.getByRole("note")).toHaveTextContent(SYNTHETIC_DATA_NOTICE);
  });

  it("has no dismiss control", () => {
    render(<SampleDataBanner />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("PageHeader", () => {
  it("renders the title as the level 1 heading", () => {
    render(<PageHeader title="Overview" />);

    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
  });

  it("renders the description and actions when given", () => {
    render(
      <PageHeader
        title="Overview"
        description="Team summary"
        actions={<button type="button">Export</button>}
      />,
    );

    expect(screen.getByText("Team summary")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
  });

  it("omits the description when not given", () => {
    const { container } = render(<PageHeader title="Overview" />);

    expect(container.querySelector("p")).toBeNull();
  });
});
