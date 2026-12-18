import { expect, test } from "./fixtures";
import { ACCOUNTS, DEMO_PASSWORD, employeeId, storageStatePath } from "./support/accounts";
import { NO_RECORD_LOGIN, createLogin, removeTemporaryAccounts } from "./support/db";

// Who can open which route, using the real seeded accounts. This is the
// navigation layer (RoleGuard + proxy). The data boundary itself is Postgres
// RLS, covered by the pgTAP and integration tests; here we also check that no
// protected data reaches the browser in the response.
//
// Seeded people used below: Amara Okafor (emp-001, employee login), Bastian
// Lindqvist (emp-002, employee login), Marcus Hale (manager).
const ANON = { cookies: [], origins: [] };
const AMARA = employeeId("emp-001");
const BASTIAN = employeeId("emp-002");

/** Every protected URL a visitor might type or be sent. */
const MANAGER_ROUTES = [
  "/manager",
  `/manager/employees/${BASTIAN}`,
  `/manager/employees/${BASTIAN}/review/2026-12`,
] as const;

/**
 * Text that only appears on pages that show other people's data. The generic
 * feedback sentence is included for the raw manager-route responses; it is NOT
 * used after a redirect to /employee, because an employee's own dashboard
 * legitimately shows their own feedback (see FOREIGN_TEXT).
 */
const PROTECTED_TEXT = ["Bastian Lindqvist", "Camila Reyes", "Here is the feedback for the month"];

/** What must not appear on Amara's own page: other people, by name. */
const FOREIGN_TEXT = ["Bastian Lindqvist", "Camila Reyes", "Marcus Hale"];

test.describe("signed-out visitor", () => {
  test.use({ storageState: ANON });

  for (const route of [...MANAGER_ROUTES, "/employee"]) {
    test(`${route} redirects to /login`, async ({ page }) => {
      await page.goto(route);

      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
      for (const text of PROTECTED_TEXT) {
        await expect(page.getByText(text)).toHaveCount(0);
      }
    });
  }

  test("the raw response never contains protected data", async ({ request }) => {
    for (const route of MANAGER_ROUTES) {
      const response = await request.get(route, { maxRedirects: 0 });
      const body = await response.text();
      for (const text of PROTECTED_TEXT) expect(body, `${route} leaked "${text}"`).not.toContain(text);
    }
  });

  test("a made-up session cookie does not sign anyone in", async ({ context, page }) => {
    await context.addCookies([
      {
        name: "sb-127-auth-token",
        value: "base64-eyJhY2Nlc3NfdG9rZW4iOiJmb3JnZWQiLCJyZWZyZXNoX3Rva2VuIjoiZm9yZ2VkIn0",
        url: "http://localhost:3100",
      },
    ]);

    await page.goto("/manager");

    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe("employee (Amara Okafor)", () => {
  test.use({ storageState: storageStatePath("employee") });

  test("lands on their own area", async ({ page }) => {
    await page.goto("/employee");

    await expect(page.getByRole("heading", { level: 1, name: "My Performance" })).toBeVisible();
    await expect(page.getByRole("button", { name: `User menu: ${ACCOUNTS.employee.name}` })).toBeVisible();
  });

  for (const route of [
    "/manager",
    `/manager/employees/${AMARA}`, // even their own record, through the manager route
    `/manager/employees/${BASTIAN}`, // another employee
    `/manager/employees/${BASTIAN}/review/2026-12`,
    `/manager/employees/${AMARA}/review/2026-12`,
  ]) {
    test(`${route} is sent back to /employee and shows nothing from the manager area`, async ({
      page,
    }) => {
      await page.goto(route);

      await expect(page).toHaveURL(/\/employee$/);
      await expect(page.getByRole("heading", { level: 1, name: "My Performance" })).toBeVisible();
      await expect(page.getByRole("form", { name: "Monthly review form" })).toHaveCount(0);
      // Her own dashboard shows her own feedback, but nobody else's.
      for (const text of FOREIGN_TEXT) {
        await expect(page.getByRole("main").getByText(text)).toHaveCount(0);
      }
    });
  }

  test("the raw manager-route responses carry no other person's data", async ({ page }) => {
    // `page.request` shares the signed-in cookies.
    for (const route of MANAGER_ROUTES) {
      const response = await page.request.get(route, { maxRedirects: 0 });
      const body = await response.text();
      for (const text of PROTECTED_TEXT) expect(body, `${route} leaked "${text}"`).not.toContain(text);
    }
  });

  test("no manager navigation or demo manager shortcut is offered as a page link", async ({
    page,
  }) => {
    await page.goto("/employee");

    await expect(page.getByRole("link", { name: "Overview" })).toHaveCount(0);
    await expect(page.locator('a[href^="/manager"]')).toHaveCount(0);
  });
});

test.describe("a different employee (Bastian Lindqvist)", () => {
  test.use({ storageState: storageStatePath("otherEmployee") });

  test("sees their own identity, never Amara's", async ({ page }) => {
    await page.goto("/employee");

    await expect(
      page.getByRole("button", { name: `User menu: ${ACCOUNTS.otherEmployee.name}` }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Amara Okafor/ })).toHaveCount(0);
  });

  test("is sent back from Amara's employee page", async ({ page }) => {
    await page.goto(`/manager/employees/${AMARA}`);

    await expect(page).toHaveURL(/\/employee$/);
    await expect(page.getByText("Amara Okafor")).toHaveCount(0);
  });
});

test.describe("manager (Marcus Hale)", () => {
  test.use({ storageState: storageStatePath("manager") });

  for (const route of MANAGER_ROUTES) {
    test(`can open ${route}`, async ({ page }) => {
      await page.goto(route);

      await expect(page).toHaveURL(new RegExp(`${route.replace(/\//g, "\\/")}$`));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("button", { name: `User menu: ${ACCOUNTS.manager.name}` })).toBeVisible();
    });
  }

  test("control: the same raw responses DO contain that data for the manager", async ({ page }) => {
    // Proves the "no leak" checks above can fail: the text is really there when allowed.
    const body = await (await page.request.get(`/manager/employees/${BASTIAN}`)).text();
    expect(body).toContain("Bastian Lindqvist");
  });

  test("is sent from the employee area to their own", async ({ page }) => {
    await page.goto("/employee");

    await expect(page).toHaveURL(/\/manager$/);
  });
});

test.describe("an account with no employee record", () => {
  // A login that exists in Auth but has no row in `employees` must get no
  // access at all. It is created and removed around this group only.
  test.describe.configure({ mode: "serial" });
  test.use({ storageState: ANON });

  const EMAIL = NO_RECORD_LOGIN.email;

  test.beforeAll(() => createLogin(NO_RECORD_LOGIN));

  // Runs even when a test failed. global-teardown removes it again as a backstop.
  test.afterAll(() => removeTemporaryAccounts());

  test("can sign in to Auth but is told the account has no access, and nothing opens", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Email", { exact: true }).fill(EMAIL);
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page.getByText(/This account is not set up to use Crystal People/)).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);

    for (const route of [...MANAGER_ROUTES, "/employee"]) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login$/);
    }
  });
});
