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
a.send('["off"]');
await wait((s) => s.status === "Standby likely");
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
