import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync } from "node:fs";

export const MIN_TAP_TARGET_PX = 44;

/** Collects console errors and uncaught page errors for the page's lifetime. */
export function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  return errors;
}

export type PageCheckOptions = {
  /** Short slug used for the screenshot filename. */
  name: string;
  /** Controls that must be visible; every match is at least 44px tall at 375px. */
  keyControls: Locator[];
  /** Console errors collected by trackConsoleErrors. */
  errors: string[];
  /**
   * Console messages a test provokes on purpose (for example the browser's
   * "Failed to load resource" line for a mocked 4xx/5xx API reply).
   */
  allowedConsoleErrors?: RegExp[];
};

/**
 * Shared per-page assertions (issue #333): no horizontal overflow, key controls
 * visible with 44px tap targets on phones, no console errors, and zero
 * serious/critical axe violations. Saves a full-page screenshot.
 */
export async function checkPage(page: Page, testInfo: TestInfo, options: PageCheckOptions) {
  const viewportWidth = page.viewportSize()?.width ?? 0;

  for (const control of options.keyControls) {
    await expect(control.first()).toBeVisible();
  }

  const dir = "e2e-results/screenshots";
  mkdirSync(dir, { recursive: true });
  await page.screenshot({
    path: `${dir}/${testInfo.project.name}-${options.name}.png`,
    fullPage: true,
  });

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, "document must not scroll horizontally").toBeLessThanOrEqual(viewportWidth);

  if (viewportWidth <= 375) {
    for (const control of options.keyControls) {
      const count = await control.count();
      for (let index = 0; index < count; index += 1) {
        const box = await control.nth(index).boundingBox();
        const label = `${String(control)} match ${index + 1} of ${count}`;
        expect(box, `key control has a layout box: ${label}`).not.toBeNull();
        expect(box?.height ?? 0, `tap target height for ${label}`).toBeGreaterThanOrEqual(
          MIN_TAP_TARGET_PX,
        );
      }
    }
  }

  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === "serious" || violation.impact === "critical",
  );
  expect(
    blocking.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
    ),
    "axe serious/critical violations",
  ).toEqual([]);

  const allowed = options.allowedConsoleErrors ?? [];
  expect(
    options.errors.filter((message) => !allowed.some((pattern) => pattern.test(message))),
    "console errors",
  ).toEqual([]);
}

/** The document itself must not scroll sideways (inner tables may). */
export async function expectNoSidewaysScroll(page: Page) {
  const viewportWidth = page.viewportSize()?.width ?? 0;
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, "document must not scroll horizontally").toBeLessThanOrEqual(viewportWidth);
}

/** The element sits fully inside the viewport's width (no clipping at either edge). */
export async function expectWithinViewportWidth(page: Page, locator: Locator) {
  const viewportWidth = page.viewportSize()?.width ?? 0;
  const box = await locator.first().boundingBox();
  expect(box, "element has a layout box").not.toBeNull();
  expect(box?.x ?? -1, "left edge").toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0), "right edge").toBeLessThanOrEqual(viewportWidth);
}
