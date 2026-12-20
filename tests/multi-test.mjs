import assert from "node:assert/strict";
import WS from "ws";
const url = "ws://127.0.0.1:8081/ws";
function client() {
  const c = new WS(url, { origin: "http://127.0.0.1:8081" });
  c.on("message", (raw) => {
    const m = JSON.parse(raw);
    if (m?.devices) c.state = m;
    if (m?.notice) c.notice = m.notice;
    if (m?.error) c.error = m.error;
    if (m?.found) c.found = m.found;
  });
  c.sendCmd = (...args) => c.send(JSON.stringify(args));
  return c;
}
const a = client(),
  b = client();
async function wait(fn) {
  for (let i = 0; i < 250; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw Error("timeout " + fn);
}
await wait(() => a.state?.pointer && b.state?.pointer);
const original = b.state.volume;
a.sendCmd("discover");
await wait(() => a.found?.length);
a.sendCmd("add", { name: "Invalid", ip: "8.8.8.8" });
await wait(() => a.error);
a.sendCmd("add", { name: "Bedroom", ...a.found[0] });
await wait(() => a.state.status === "Pair TV");
const id = a.state.id;
assert.notEqual(id, "default");
a.sendCmd("tv", id, ["pair"]);
await wait(() => a.state.pointer && a.state.volume === 46);
assert.equal(b.state.id, "default");
assert.equal(a.state.output, "external_arc");
assert.equal(a.state.limit, 0);
a.sendCmd("tv", id, ["volume", 90]);
a.sendCmd("tv", id, ["sleep", 15]);
await wait(() => a.state.sleepAt > 0);
assert.equal(b.state.sleepAt, 0);
const deadline = a.state.sleepAt;
a.error = "";
a.sendCmd("tv", id, ["refreshPairing"]);
await wait(() => a.error.includes("Retrying saved pairing") && a.state.pointer);
a.sendCmd("tv", id, ["refreshPairing"]);
await wait(() => a.notice?.includes("Bedroom") && a.state.pointer);
assert.equal(a.state.sleepAt, deadline);
assert.equal(a.state.id, id);
assert(b.state.pointer);
a.sendCmd("tv", "default", ["up"]);
a.sendCmd("tv", id, ["down"]);
await wait(() => a.state.volume === 45);
a.sendCmd("edit", { ...a.state.devices[1], name: "Guest" });
await wait(() => b.state.devices[1]?.name === "Guest");
assert.equal(b.state.volume, original);
b.sendCmd("select", id);
await wait(() => b.state.volume === 45);
a.sendCmd("select", "default");
await wait(() => a.state.volume === original);
a.sendCmd("remove", id);
await wait(() => !b.state.id && a.state.devices.length === 1);
assert(a.state.pointer);
console.log(
  "Passed discovery, address validation, pairing, routing, rename, select and removal",
);
a.close();
b.close();
