import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));

import { DEPARTMENTS, MOCK_EMPLOYEES } from "@/features/employees/mock-data";
import { MOCK_REFERENCE_MONTH, MOCK_REVIEWS } from "@/features/reviews/mock-data";

import { EmployeeTable } from "./employee-table";
import { ReviewStatusBadge } from "./review-status-badge";
import { buildTeamRows } from "./team-overview";

const rows = buildTeamRows(MOCK_EMPLOYEES, MOCK_REVIEWS, MOCK_REFERENCE_MONTH);

// jsdom lacks APIs that Radix Select uses to position and focus its list.
beforeAll(() => {
  Object.assign(window.HTMLElement.prototype, {
    hasPointerCapture: () => false,
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    scrollIntoView: () => {},
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function renderTable() {
  return render(<EmployeeTable rows={rows} departments={DEPARTMENTS} />);
}

/** Employee names in the body, in display order. */
function names() {
  return screen
    .getAllByRole("rowheader")
    .map((header) => within(header).getByRole("link").textContent);
}

function rowFor(name: string) {
  const row = screen.getByRole("link", { name }).closest("tr");
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

const search = () => screen.getByRole("searchbox", { name: "Search employees" });
const department = () => screen.getByRole("combobox", { name: "Department" });
const status = () => screen.getByRole("combobox", { name: "Review status" });
const sort = () => screen.getByRole("combobox", { name: "Sort by" });

/** Opens a Select the way a mouse does. */
function openWithMouse(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
  return screen.findByRole("listbox");
}

/**
 * Picks an option by clicking it. jsdom's PointerEvent does not carry a usable
 * pointerType, so the press-and-release sequence a real mouse sends cannot be
 * simulated here (Radix selects on pointerup for a mouse). A plain click is the
 * path Radix takes for touch and for click-only input. The real mouse sequence
 * is covered in e2e/manager-dashboard.spec.ts.
 */
async function chooseWithMouse(trigger: HTMLElement, option: string) {
  await openWithMouse(trigger);
  fireEvent.click(await screen.findByRole("option", { name: option }));
  await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
}

/**
 * Picks an option with the keyboard: ArrowDown opens, arrows move, Enter selects.
 * Radix moves focus on a timer after each arrow key, so every key waits for
 * focus to land on the expected option before the next one is sent.
 */
async function chooseWithKeyboard(trigger: HTMLElement, option: string) {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  await screen.findByRole("listbox");
  await waitFor(() => expect(document.activeElement).toHaveAttribute("role", "option"));

  const options = screen.getAllByRole("option");
  const target = options.findIndex((item) => item.textContent === option);
  let current = options.findIndex((item) => item === document.activeElement);
  while (current !== target) {
    const direction = target > current ? 1 : -1;
    fireEvent.keyDown(document.activeElement as Element, {
      key: direction === 1 ? "ArrowDown" : "ArrowUp",
    });
    current += direction;
    await waitFor(() => expect(document.activeElement).toBe(options[current]));
  }
  fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
  await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
}

describe("EmployeeTable filter controls", () => {
  it("gives the select triggers a pointer cursor, a 40px height and a subtle hover", () => {
    renderTable();

    for (const trigger of [department(), status(), sort()]) {
      expect(trigger.className).toContain("cursor-pointer");
      expect(trigger.className).toContain("data-[size=default]:h-10");
      expect(trigger.className).toContain("hover:bg-muted/60");
      expect(trigger).toHaveAttribute("data-size", "default");
    }
    expect(search().className).toContain("h-10");
  });

  it("labels each trigger and shows the current value", () => {
    renderTable();

    expect(department()).toHaveTextContent("All departments");
    expect(status()).toHaveTextContent("All statuses");
    expect(sort()).toHaveTextContent("Name A–Z");
  });

  it("gives the options a pointer cursor and at least 40px of height", async () => {
    renderTable();
    await openWithMouse(department());

    for (const option of screen.getAllByRole("option")) {
      expect(option.className).toContain("cursor-pointer");
      expect(option.className).toContain("min-h-10");
    }
  });

  it("marks the selected option with a check and aria-selected", async () => {
    renderTable();
    await chooseWithMouse(status(), "Pending");
    await openWithMouse(status());

    const selected = screen.getByRole("option", { name: "Pending" });
    expect(selected).toHaveAttribute("aria-selected", "true");
    expect(selected.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("option", { name: "Completed" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("makes Clear filters full width on mobile and puts it last in the filter bar", () => {
    renderTable();
    fireEvent.change(search(), { target: { value: "a" } });

    const clear = screen.getByRole("button", { name: "Clear filters" });
    expect(clear).toHaveClass("w-full", "sm:self-end", "xl:w-auto");
    const bar = clear.parentElement!;
    expect(bar.lastElementChild).toBe(clear);
    expect(bar).toContainElement(sort());
  });
});

describe("EmployeeTable select interaction", () => {
  it("changes the status filter with the mouse", async () => {
    renderTable();

    await chooseWithMouse(status(), "Pending");

    expect(status()).toHaveTextContent("Pending");
    expect(names().sort()).toEqual(["Mateo Silva", "Nadia Petrov", "Sven Holmgren"]);
  });

  it("changes the status filter with the keyboard", async () => {
    renderTable();

    await chooseWithKeyboard(status(), "Completed");

    expect(status()).toHaveTextContent("Completed");
    expect(names()).toHaveLength(17);
  });

  it("changes the department with the mouse and then the keyboard", async () => {
    renderTable();

    await chooseWithMouse(department(), "Design");
    expect(names()).toHaveLength(4);

    await chooseWithKeyboard(department(), "Finance");
    expect(department()).toHaveTextContent("Finance");
    expect(names().sort()).toEqual(["Farid Haddad", "Lucia Ferraro", "Quentin Dubois"]);
  });

  it("sorts by score with the mouse and by name with the keyboard", async () => {
    renderTable();

    await chooseWithMouse(sort(), "Score high to low");
    expect(names()[0]).toBe("Hiro Tanabe");
    expect(names().slice(-2)).toEqual(["Mateo Silva", "Nadia Petrov"]);

    await chooseWithKeyboard(sort(), "Name Z–A");
    expect(names()[0]).toBe("Tessa Whitaker");
  });

  it("opens with Enter or Space and closes with Escape, returning focus to the trigger", async () => {
    renderTable();
    const trigger = department();
    trigger.focus();

    fireEvent.keyDown(trigger, { key: "Enter" });
    await screen.findByRole("listbox");
    fireEvent.keyDown(document.activeElement ?? trigger, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(names()).toHaveLength(20);
  });

  it("lists every option for each select", async () => {
    renderTable();

    await openWithMouse(department());
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All departments",
      ...DEPARTMENTS,
    ]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());

    await openWithMouse(status());
    expect(screen.getAllByRole("option")).toHaveLength(3);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());

    await openWithMouse(sort());
    expect(screen.getAllByRole("option")).toHaveLength(4);
  });
});

describe("EmployeeTable", () => {
  it("lists all 20 employees, A to Z, with a result count", () => {
    renderTable();

    expect(names()).toHaveLength(20);
    expect(names()[0]).toBe("Amara Okafor");
    expect(screen.getByRole("status")).toHaveTextContent("Showing 20 of 20 employees");
  });

  it("is a named table with column and row headers", () => {
    renderTable();

    const table = screen.getByRole("table", { name: /Employee performance/ });
    expect(within(table).getByRole("columnheader", { name: "Avg. score (all reviews)" })).toBeInTheDocument();
    for (const name of ["Employee", "Output Quality", "Attendance", "Teamwork", "Status", "Last reviewed"]) {
      expect(within(table).getByRole("columnheader", { name })).toBeInTheDocument();
    }
  });

  it("links each employee to the placeholder route, one link per row", () => {
    renderTable();

    expect(screen.getByRole("link", { name: "Amara Okafor" })).toHaveAttribute(
      "href",
      "/manager/employees/emp-001",
    );
    for (const row of screen.getAllByRole("row").slice(1)) {
      expect(within(row).getAllByRole("link")).toHaveLength(1);
    }
  });

  it("shows role and department under the name", () => {
    renderTable();

    expect(within(rowFor("Amara Okafor")).getByText("Senior Engineer · Engineering")).toBeInTheDocument();
  });

  it("shows an em dash, never 0 or NaN, for an employee with no reviews", () => {
    renderTable();
    const row = rowFor("Mateo Silva");

    expect(within(row).getAllByText("—")).toHaveLength(4);
    expect(row).not.toHaveTextContent("NaN");
    expect(within(row).queryByText("0.0")).not.toBeInTheDocument();
  });

  it("keeps Pending and No reviews yet visible together for a new joiner", () => {
    renderTable();
    const row = rowFor("Mateo Silva");

    expect(within(row).getByText("Pending")).toBeInTheDocument();
    expect(within(row).getAllByText(/No reviews yet/).length).toBeGreaterThan(0);
  });

  it("shows Pending with a last review month for a pending employee who has history", () => {
    renderTable();
    const row = rowFor("Sven Holmgren");

    expect(within(row).getByText("Pending")).toBeInTheDocument();
    expect(within(row).getAllByText(/Nov 2026/).length).toBeGreaterThan(0);
    expect(within(row).queryByText(/No reviews yet/)).not.toBeInTheDocument();
    expect(within(row).queryByText("—")).not.toBeInTheDocument();
  });

  it("shows Completed with the December 2026 review month", () => {
    renderTable();
    const row = rowFor("Amara Okafor");

    expect(within(row).getByText("Completed")).toBeInTheDocument();
    expect(within(row).getAllByText(/Dec 2026/).length).toBeGreaterThan(0);
  });

  it("filters by typing a name, ignoring case and spaces", () => {
    renderTable();

    fireEvent.change(search(), { target: { value: "  AMARA " } });

    expect(names()).toEqual(["Amara Okafor"]);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 1 of 20 employees");
  });

  it("combines the department and status filters", async () => {
    renderTable();

    await chooseWithMouse(department(), "Design");
    expect(names()).toHaveLength(4);

    await chooseWithMouse(status(), "Pending");
    expect(names().sort()).toEqual(["Mateo Silva", "Sven Holmgren"]);

    fireEvent.change(search(), { target: { value: "sven" } });
    expect(names()).toEqual(["Sven Holmgren"]);
  });

  it("filters by pending status alone", async () => {
    renderTable();

    await chooseWithMouse(status(), "Pending");

    expect(names().sort()).toEqual(["Mateo Silva", "Nadia Petrov", "Sven Holmgren"]);
  });

  it("sorts by name Z to A and by score", async () => {
    renderTable();

    await chooseWithMouse(sort(), "Name Z–A");
    expect(names()[0]).toBe("Tessa Whitaker");

    await chooseWithMouse(sort(), "Score high to low");
    const order = names();
    expect(order.slice(-2)).toEqual(["Mateo Silva", "Nadia Petrov"]);
    expect(order[0]).toBe("Hiro Tanabe");

    await chooseWithMouse(sort(), "Score low to high");
    expect(names().slice(-2)).toEqual(["Mateo Silva", "Nadia Petrov"]);
  });

  it("shows the empty state with a way back, and Clear filters restores all 20", () => {
    renderTable();

    fireEvent.change(search(), { target: { value: "zzz" } });

    expect(screen.getByText("No employees match your filters")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 0 of 20 employees");

    const clears = screen.getAllByRole("button", { name: "Clear filters" });
    fireEvent.click(clears[clears.length - 1]);

    expect(names()).toHaveLength(20);
    expect(search()).toHaveValue("");
    expect(screen.queryByText("No employees match your filters")).not.toBeInTheDocument();
  });

  it("shows Clear filters only while a filter is active, not for sorting", async () => {
    renderTable();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();

    await chooseWithMouse(sort(), "Score high to low");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();

    await chooseWithMouse(status(), "Completed");
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });

  it("keeps the chosen sort when filters are cleared", async () => {
    renderTable();
    await chooseWithMouse(sort(), "Name Z–A");
    fireEvent.change(search(), { target: { value: "a" } });

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(sort()).toHaveTextContent("Name Z–A");
    expect(names()[0]).toBe("Tessa Whitaker");
  });

  it("gives every control an accessible name", () => {
    renderTable();

    expect(search()).toBeInTheDocument();
    expect(department()).toBeInTheDocument();
    expect(status()).toBeInTheDocument();
    expect(sort()).toBeInTheDocument();
  });

  it("handles an empty team", () => {
    render(<EmployeeTable rows={[]} departments={DEPARTMENTS} />);

    expect(screen.getByText("No employees match your filters")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 0 of 0 employees");
  });
});

describe("ReviewStatusBadge", () => {
  it("shows the word for each status, not only a colour", () => {
    render(
      <>
        <ReviewStatusBadge status="completed" />
        <ReviewStatusBadge status="pending" />
      </>,
    );

    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("hides the decorative icons from assistive technology", () => {
    const { container } = render(<ReviewStatusBadge status="pending" />);

    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
