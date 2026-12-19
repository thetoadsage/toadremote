import assert from "node:assert/strict";
import { webkit } from "playwright-core";
const browser = await webkit.launch();
try {
  const page = await browser.newPage({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 27_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    hasTouch: true,
    isMobile: true,
    viewport: { width: 382, height: 580 },
  });
  const sent = [];
  page.on("websocket", (ws) =>
    ws.on("framesent", ({ payload }) => sent.push(JSON.parse(payload)[2] ?? [])),
  );
  await page.addInitScript(() => {
    Object.defineProperty(screen, "orientation", {
      value: { angle: 0 },
      configurable: true,
    });
    Object.defineProperty(window, "DeviceMotionEvent", {
      value: {
        requestPermission: async () => (window.grant ? "granted" : "denied"),
      },
      configurable: true,
    });
    window.sample = (alpha, beta, gamma) =>
      window.dispatchEvent(
        Object.assign(new Event("devicemotion"), {
          rotationRate: { alpha, beta, gamma },
          accelerationIncludingGravity: { x: 0, y: 0, z: -9.81 },
        }),
      );
  });
  page.setDefaultTimeout(4000);
  await page.goto("http://127.0.0.1:8081");
  const mode = page.getByRole("button", { name: "Motion", exact: true });
  await mode.tap();
  await page.getByRole("status").waitFor();
  await page.evaluate(() => (window.grant = true));
  await mode.tap();
  const pad = page.locator(".motion");
  await pad.waitFor();
  async function rotate() {
    await page.waitForTimeout(250);
    await page.evaluate(async () => {
      for (let i = 0; i < 14; i++) {
        window.sample(12, 0, -25);
        await new Promise((r) => setTimeout(r, 17));
      }
    });
    await page.waitForTimeout(60);
  }
  await rotate();
  assert(
    sent.some(([cmd, x, y]) => cmd === "move" && x > 0 && y < 0),
    JSON.stringify(sent),
  );
  await pad.tap();
  await page.waitForTimeout(60);
  assert(sent.some(([cmd]) => cmd === "click"));
  const box = await pad.boundingBox();
  await page.mouse.move(box.x + 60, box.y + 40);
  await page.mouse.down();
  sent.length = 0;
  await rotate();
  await page.mouse.move(box.x + 60, box.y + 80);
  await page.mouse.up();
  await page.waitForTimeout(60);
  assert(sent.some(([cmd]) => cmd === "scroll"));
  assert(!sent.some(([cmd]) => cmd === "click" || cmd === "move"));
  await page.getByRole("button", { name: "Settings", exact: true }).tap();
  await rotate();
  assert(!sent.some(([cmd]) => cmd === "move"));
  await page.getByLabel("Dismiss").tap();
  await page.getByText("D-pad", { exact: true }).tap();
  await rotate();
  assert(!sent.some(([cmd]) => cmd === "move"));
  console.log(
    "Permission deny/grant, iOS motion, click, pause, scroll, settings and exit passed",
  );
} finally {
  await browser.close();
}
