import { webkit } from "playwright-core";
const browser = await webkit.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 382, height: 580 },
    hasTouch: true,
    isMobile: true,
  });
  page.setDefaultTimeout(3500);
  const tap = (name) => page.getByRole("button", { name, exact: true }).tap();
  await page.goto("http://127.0.0.1:8081");
  await page.getByText("OK", { exact: true }).waitFor();
  await tap("Shortcuts");
  await page.getByRole("dialog").getByText("Not assigned").first().tap();
  await page.getByRole("searchbox").fill("mus");
  await tap("Music");
  await tap("Dismiss");
  await tap("Choose TV");
  await tap("LG TV · 127.0.0.2");
  await page.getByLabel("TV name").fill("Bedroom");
  await tap("Add TV");
  await tap("Pair TV");
  await page.getByText("OK", { exact: true }).waitFor();
  await tap("Shortcuts");
  if ((await page.getByText("Not assigned").count()) !== 4)
    throw Error("Shared pins");
  await tap("Dismiss");
  await tap("Volume");
  await page.getByText("HDMI ARC", { exact: true }).waitFor();
  if (await page.locator("input[type=range]").count())
    throw Error("ARC slider");
  await page.reload();
  await page.locator(".tvname").getByText("Bedroom").waitFor();
  await tap("Choose TV");
  await page.screenshot({ path: "/tmp/trpicker.png" });
  await page.locator(".tvrow").first().locator("button").first().tap();
  await page.locator(".tvname").getByText("LG OLED C1").waitFor();
  await tap("Choose TV");
  await tap("Edit Bedroom");
  await tap("Remove TV");
  await tap("Remove TV");
  await page.locator("dialog").waitFor({ state: "hidden" });
  console.log("Picker passed");
} finally {
  await browser.close();
}
