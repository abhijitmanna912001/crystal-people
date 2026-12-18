import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SampleDataBanner } from "@/components/layout/sample-data-banner";

import { SYNTHETIC_DATA_NOTICE } from "./synthetic-notice";

describe("the synthetic-data disclosure", () => {
  it("says the data is synthetic and not real people or performance information", () => {
    expect(SYNTHETIC_DATA_NOTICE.trim().length).toBeGreaterThan(0);
    expect(SYNTHETIC_DATA_NOTICE).toMatch(/synthetic/i);
    expect(SYNTHETIC_DATA_NOTICE).toMatch(/not real people/i);
  });

  it("is shown on every screen that uses the banner, as a note landmark", () => {
    render(<SampleDataBanner />);

    expect(screen.getByRole("note")).toHaveTextContent(SYNTHETIC_DATA_NOTICE);
  });
});
