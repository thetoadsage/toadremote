import { webkit, chromium } from "playwright-core";
const browser = !process.env.CHROME
  ? await webkit.launch()
  : await chromium.launch({
      executablePath: process.env.CHROME,
      chromiumSandbox: true,
    });
try {
  const page = await browser.newPage({ hasTouch: true, isMobile: true });
  page.on("pageerror", console.error);
  await page.goto("http://127.0.0.1:8081");
  await page.getByText("OK", { exact: true }).waitFor({ timeout: 3000 });
  for (const [width, height] of [
    // Safari 27.1, expanded and collapsed toolbars: https://webkit.org/blog/18486/
    [382, 580],
    [382, 618],
    [594, 368],
    [594, 406],
    [669, 867],
    [669, 902],
    [951, 585],
    [951, 620],
    [385, 571],
    [385, 609],
    [320, 568],
    [375, 667],
    [390, 844],
    [430, 932],
    [844, 390],
    [820, 1180],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width, height });
    console.log(width, await page.locator(".dial").boundingBox());
    if (
      await page.evaluate(
        () =>
          document.body.scrollHeight > innerHeight ||
          document.body.scrollWidth > innerWidth,
      )
    )
      throw Error("overflow");
    const bad = await page
      .locator("main button:visible")
      .evaluateAll((buttons) =>
        buttons
          .filter((button) => {
            const r = button.getBoundingClientRect();
            return (
              r.width < 43.9 ||
              r.height < 43.9 ||
              r.left < 0 ||
              r.right > innerWidth + 0.1 ||
              r.top < 0 ||
              r.bottom > innerHeight + 0.1
            );
          })
          .map((b) => b.outerHTML.slice(0, 80)),
      );
    if (bad.length) throw Error(JSON.stringify(bad));
    if ([951, 382, 669, 594].includes(width))
      await page.screenshot({ path: "/tmp/duo-" + width + ".png" });
    if (width === 390) await page.screenshot({ path: "/tmp/trpreview.png" });
  }
  await page.getByText("Touchpad", { exact: true }).tap();
  for (const [width, height] of [
    [382, 580],
    [951, 585],
    [385, 571],
    [669, 867],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator(".pad").waitFor();
  }
  await page.getByLabel("Apps", { exact: true }).tap();
  await page.setViewportSize({ width: 385, height: 571 });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Music", exact: true })
    .tap();
  await page.locator("small").getByText("Music").waitFor({ timeout: 2000 });
} finally {
  await browser.close();
}
