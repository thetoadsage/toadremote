import assert from "node:assert/strict";
import WS from "ws";
import { once } from "node:events";
const url = "ws://127.0.0.1:8081/ws";
const bad = new WS(url, { origin: "https://evil.invalid" });
await once(bad, "error");
function client() {
  const c = new WS(url, { origin: "http://127.0.0.1:8081" });
  c.on("message", (m) => {
    assert(!String(m).includes("client-key"));
    c.state = JSON.parse(m);
  });
  return c;
}
const a = client(),
  b = client();
async function wait(check) {
  for (let i = 0; i < 500; i++) {
    if ([a, b].every((c) => c.state && check(c.state))) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error("timeout");
}
await wait((s) => s.pointer && s.volume != null);
await wait(
  (s) => s.inputs[0]?.connected && s.model === "Mock OLED" && s.limit === 100,
);
a.send('["details"]');
await wait(
  (s) =>
    s.firmware === "03.21.00" &&
    s.webOS === "6.5.3" &&
    s.picture ===
      "Panel light 90 · Brightness 50 · Contrast 100 · Energy saving off",
);
assert.deepEqual(a.state.pictureRows, [
  { label: "Panel light", value: "90" },
  { label: "Brightness", value: "50" },
  { label: "Contrast", value: "100" },
  { label: "Energy saving", value: "off" },
]);
a.send('["soundOutput","external_arc"]');
await wait((s) => s.output === "external_arc" && !s.limit);
a.send('["soundOutput","tv_speaker"]');
await wait((s) => s.limit === 100);
a.send('["volume",101]');
a.send('["volume",37]');
await wait((s) => s.volume === 37);
a.send('["screenOff"]');
await wait((s) => s.power === "Screen Off" && s.status === "Connected");
a.send('["screenOn"]');
await wait((s) => s.power === "Active");
a.send('["sleep",30]');
await wait((s) => s.sleepAt > Date.now() + 29 * 60000);
const deadline = a.state.sleepAt;
a.send('["extendSleep"]');
await wait((s) => s.sleepAt === deadline + 900000);
a.send('["sleep",0]');
await wait((s) => s.sleepAt === 0);
const mute = a.state.mute,
  start = performance.now();
a.send('["mute"]');
await wait((s) => s.mute !== mute);
console.log("Mock two-client mute sync, ms", performance.now() - start);
a.send('["serviceMenu"]');
await wait((s) => s.app === "com.webos.app.factorywin");
a.send('["launch","invalid"]');
a.send('["input","HDMI_1"]');
await wait((s) => s.app === "apple");
a.send('["sleep",15]');
await wait((s) => s.sleepAt > 0);
a.send('["off"]');
await wait((s) => s.status === "Standby likely" && !s.sleepAt);
await wait((s) => s.pointer);
console.log("Reconnected");
a.send('["off"]');
await wait((s) => s.status === "Standby likely");
const wakeStart = performance.now();
a.send('["wake"]');
await wait((s) => s.status === "Waking…");
await wait((s) => s.pointer && s.status === "Connected");
const elapsed = performance.now() - wakeStart;
console.log("Mock wake with 1400 ms startup, ms", elapsed);
assert(elapsed < 2000);
a.close();
b.close();
