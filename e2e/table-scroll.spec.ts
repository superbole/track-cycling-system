import { expect, test, type Page } from "@playwright/test";
import { expectNoSidewaysScroll } from "./checks";
import { call, seedRace, setStatus, switchRole } from "./race-helpers";

/** Presses Tab through the whole page and returns which table wrappers took focus. */
async function tableTabStops(page: Page): Promise<number[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const stops: number[] = [];
  for (let press = 0; press < 120; press += 1) {
    await page.keyboard.press("Tab");
    const index = await page.evaluate(() => {
      const active = document.activeElement;
      if (!active || active === document.body) return -2;
      return Array.from(document.querySelectorAll('[data-testid="table-scroll"]')).indexOf(active);
    });
    if (index === -2) break;
    if (index >= 0) stops.push(index);
  }
  return stops;
}

test.describe("keyboard scrolling of wide tables (#436)", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  test("only a table that overflows is a tab stop, and arrow keys scroll it", async ({
    page,
  }, testInfo) => {
    const phone = testInfo.project.name === "phone-375";
    const api = page.request;
    const { meetingId, raceId, riders } = await seedRace(api, "E2E Table Scroll", {
      discipline: "1500m",
      distanceValue: 1500,
      distanceUnit: "m",
    });
    await call(api, "put", `/races/${raceId}/finish-order`, {
      entries: riders.map((entryId, i) => ({ entryId, position: i + 1 })),
      version: 0,
    });
    await call(api, "put", `/races/${raceId}/winner-time`, { overallMs: 109_800, version: 0 });
    await setStatus(api, raceId, "provisional");

    for (const { path, overflowsOnPhone } of [
      { path: `races/${raceId}/results`, overflowsOnPhone: true },
      { path: "records", overflowsOnPhone: true },
      { path: "records/mapping", overflowsOnPhone: true },
    ]) {
      await page.goto(`/meetings/${meetingId}/${path}`);
      const wrappers = page.getByTestId("table-scroll");
      await expect(wrappers.first()).toBeVisible();
      await expectNoSidewaysScroll(page);
      const wide = await wrappers.evaluateAll((els) =>
        els.flatMap((el, index) => (el.scrollWidth - el.clientWidth > 4 ? [index] : [])),
      );
      if (!phone) expect(wide, `${path}: every table fits`).toEqual([]);
      else if (overflowsOnPhone) expect(wide.length, `${path}: overflows`).toBeGreaterThan(0);
      expect(await tableTabStops(page), `${path}: tab stops`).toEqual(wide);

      for (const index of wide) {
        const wrapper = wrappers.nth(index);
        await expect(wrapper).toHaveClass(/table-scroll--more-cols/);
        // The cue has its own line under the table instead of covering the last row.
        const spare = await wrapper.evaluate(
          (el) =>
            el.getBoundingClientRect().bottom -
            el.querySelector("table")!.getBoundingClientRect().bottom,
        );
        expect(spare, "room for the cue").toBeGreaterThan(15);
        // Keyboard focus, so the browser shows its focus ring.
        await wrapper.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        await expect(wrapper).toBeFocused();
        const ring = await wrapper.evaluate((el) => {
          const style = getComputedStyle(el);
          return { visible: el.matches(":focus-visible"), style: style.outlineStyle };
        });
        expect(ring.visible).toBe(true);
        expect(ring.style).not.toBe("none");
        await page.keyboard.press("ArrowRight");
        await expect.poll(() => wrapper.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        await expect(async () => {
          await page.keyboard.press("ArrowRight");
          await expect(wrapper).not.toHaveClass(/table-scroll--more-cols/, { timeout: 200 });
        }).toPass();
      }
    }
  });
});
