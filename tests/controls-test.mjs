import { webkit } from "playwright-core";
import assert from "node:assert/strict";
const browser = await webkit.launch();
try {
  const page = await browser.newPage({
    viewport: process.env.COMPACT
      ? { width: 320, height: 568 }
      : { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  page.setDefaultTimeout(3500);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tap = (name) => button(name).tap();
  await page.goto("http://127.0.0.1:8081");
  await tap("Apps");
  await page.getByRole("searchbox").fill("gallery");
  await tap("Favorite Gallery");
  assert.equal(
    await button("Favorite Gallery").getAttribute("aria-pressed"),
    "true",
  );
  await page.getByRole("searchbox").fill("no matching application");
  await page.getByText(/No matches/).waitFor();
  await tap("Dismiss");
  await tap("Settings");
  await tap("TV settings");
  await button("All settings").waitFor();
  await tap("TV information");
  await page.getByText("03.21.00").waitFor();
  await tap("Back");
  const picture = page.getByRole("region", { name: "Picture settings" });
  await tap("Quick settings");
  await picture.getByText("Off", { exact: true }).waitFor();
  assert.deepEqual(await picture.locator("dd").allTextContents(), [
    "90",
    "50",
    "100",
    "Off",
  ]);
  await tap("HDMI ARC");
  await page.getByText("Sound output · HDMI ARC").waitFor();
  await tap("TV speakers");
  await tap("Back");
  page.once("dialog", (d) => d.dismiss());
  await tap("Open service menu");
  await tap("Back");
  await tap("ToadRemote settings");
  assert.equal(await page.locator("input[type=range]").count(), 3);
  await tap("Customize shortcuts");
  await tap("Back");
  await tap("Back");
  await tap("Dismiss");
  await tap("Shortcuts");
  await page.getByRole("dialog").getByText("Not assigned").first().tap();
  await page.getByRole("searchbox").fill("mus");
  await tap("Music");
  await page.getByRole("dialog").getByText("Not assigned").first().tap();
  await page.getByRole("button", { name: /^Apple TV/ }).tap();
  await tap("Dismiss");
  await page.reload();
  if (process.env.COMPACT) await tap("Shortcuts");
  await tap("Music");
  await page.locator("small").filter({ hasText: "Music" }).waitFor();
  await tap("Power");
  await tap("Turn off screen only");
  await tap("Screen on");
  await button("Screen on").waitFor({ state: "hidden" });
  await tap("Power");
  await tap("Sleep timer");
  await tap("Back");
  await tap("Sleep timer");
  await tap("30 min");
  await page.locator("small").filter({ hasText: "Sleep in" }).waitFor();
  await tap("Power");
  await tap("Sleep in 30 min");
  assert.equal(await button("30 min").getAttribute("aria-pressed"), "true");
  await tap("Cancel timer");
  await tap("Dismiss");
  await tap("Volume");
  const slider = page.locator("input[type=range]");
  const level = (await slider.inputValue()) === "33" ? "34" : "33";
  await slider.fill(level);
  await tap("Set volume");
  await tap("Dismiss");
  await button("Volume").filter({ hasText: level }).waitFor();
  await tap("Inputs");
  await page.getByText("Connected", { exact: true }).waitFor();
  await tap("Dismiss");
  for (const [width, height] of [
    [390, 844],
    [382, 580],
    [594, 368],
    [669, 867],
    [951, 585],
    [385, 571],
  ]) {
    await page.setViewportSize({ width, height });
    assert(
      await page.evaluate(
        () =>
          document.body.scrollHeight <= innerHeight &&
          document.body.scrollWidth <= innerWidth,
      ),
    );
  }
  console.log("Controls and shortcut persistence passed");
} finally {
  await browser.close();
}
