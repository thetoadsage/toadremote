import { webkit } from "playwright-core";
import assert from "node:assert/strict";
const browser = await webkit.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  page.setDefaultTimeout(3000);
  const tap = (name) => page.getByRole("button", { name, exact: true }).tap();
  await page.goto("http://127.0.0.1:8081");
  await page.getByText("OK", { exact: true }).waitFor();
  for (const [width, height] of [
    [390, 844],
    [320, 568],
    [594, 368],
  ]) {
    await page.setViewportSize({ width, height });

    for (const name of [
      "Apps",
      "Inputs",
      "Shortcuts",
      "Choose TV",
      "Power",
      "Sleep timer",
      "Volume",
      "Keyboard",
      "Playback",
      "Keypad",
      "Settings",
      "ToadRemote settings",
      "TV settings",
    ]) {
      if (name === "Sleep timer") await tap("Power");
      if (name.endsWith(" settings")) await tap("Settings");
      await tap(name);
      const d = page.locator("dialog");
      await d.waitFor();

      const bad = await d.evaluate((d) => [
        d.scrollWidth - d.clientWidth,
        ...Array.from(d.querySelectorAll("button"))
          .filter((b) => b.offsetHeight < 44 || b.offsetWidth < 44)
          .map((b) => b.outerHTML.slice(0, 70)),
      ]);
      assert.deepEqual(bad, [0], width + " " + name + " " + bad);
      await d.evaluate((d) => (d.scrollTop = d.scrollHeight));
      assert(
        await d
          .locator("header")
          .evaluate((h) => h.getBoundingClientRect().top >= 0),
      );
      await tap("Dismiss");
    }
  }
  console.log("Sheet widths, touch targets and sticky headers passed");
} finally {
  await browser.close();
}
