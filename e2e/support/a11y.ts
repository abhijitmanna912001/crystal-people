import { expect, type Page } from "@playwright/test";

/**
 * Structural accessibility checks that must hold on every screen, including
 * after Next.js has left earlier pages mounted but hidden in the DOM:
 * unique ids, every aria / label reference resolves, heading levels never skip
 * a level, exactly one visible main and h1, and every visible control has a name.
 */
export async function expectSoundStructure(page: Page, where: string) {
  const report = await page.evaluate(() => {
    const visible = (element: Element) =>
      (element as HTMLElement).checkVisibility({ checkVisibilityCSS: true });

    const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
    const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);

    const brokenReferences: string[] = [];
    for (const attribute of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
      for (const element of document.querySelectorAll(`[${attribute}]`)) {
        for (const id of (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) {
          if (!document.getElementById(id)) brokenReferences.push(`${attribute}="${id}"`);
        }
      }
    }
    for (const label of document.querySelectorAll("label[for]")) {
      const id = label.getAttribute("for") ?? "";
      if (!document.getElementById(id)) brokenReferences.push(`label for="${id}"`);
    }

    const levels = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")]
      .filter(visible)
      .map((heading) => Number(heading.tagName[1]));
    const skippedHeadingLevels = levels.filter(
      (level, index) => index > 0 && level - levels[index - 1] > 1,
    );

    const unnamedControls = [...document.querySelectorAll("a[href], button, input, textarea, select")]
      .filter(visible)
      .filter((element) => {
        const control = element as HTMLInputElement;
        const named =
          control.getAttribute("aria-label") ||
          control.getAttribute("aria-labelledby") ||
          control.labels?.length ||
          (control.textContent ?? "").trim();
        return !named;
      })
      .map((element) => element.outerHTML.slice(0, 80));

    return {
      duplicateIds,
      brokenReferences,
      skippedHeadingLevels,
      unnamedControls,
      visibleMain: [...document.querySelectorAll("main")].filter(visible).length,
      visibleH1: [...document.querySelectorAll("h1")].filter(visible).length,
      language: document.documentElement.lang,
    };
  });

  expect(report.duplicateIds, `${where}: duplicate ids`).toEqual([]);
  expect(report.brokenReferences, `${where}: references to missing ids`).toEqual([]);
  expect(report.skippedHeadingLevels, `${where}: skipped heading levels`).toEqual([]);
  expect(report.unnamedControls, `${where}: controls without a name`).toEqual([]);
  expect(report.visibleMain, `${where}: visible main landmarks`).toBe(1);
  expect(report.visibleH1, `${where}: visible h1 headings`).toBe(1);
  expect(report.language, `${where}: document language`).toBe("en");
}
