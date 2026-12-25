import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createConnection } from "node:net";
import { createSocket } from "node:dgram";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const dir = mkdtempSync(tmpdir() + "/wol-");
const path = dir + "/wake.sock";
const listener = createSocket("udp4");
const packets = [];
listener.on("message", (p) => packets.push(p));
const seven = createSocket("udp4");
const direct = [];
seven.on("message", (p) => direct.push(p));
seven.bind(7);
await once(seven, "listening");
listener.bind(9);
await once(listener, "listening");
const binary = dir + "/discovery";
execFileSync("go", ["build", "-o", binary, "."], { cwd: "src/discovery" });
const child = spawn(binary, [], {
  env: { DISCOVERY_DIR: dir, BROADCAST: "127.0.0.1" },
  stdio: "inherit",
});
async function request(bytes) {
  const c = createConnection(path);
  c.setTimeout(9000, () => c.destroy(new Error("relay timeout")));
  c.end(bytes);
  let reply = "";
  for await (const part of c) reply += part;
  return reply;
}
try {
  for (let i = 0; i < 100 && !existsSync(path); i++) await delay(20);
  assert.equal(await request(Buffer.alloc(6)), "invalid MAC");
  assert.equal(await request(Buffer.alloc(5)), "invalid MAC");
  const mac = Buffer.from("02000000feed", "hex");
  assert.equal(await request(mac), "broadcast 3/3");
  await delay(100);
  assert.equal(packets.length, 3);
  assert.equal(
    await request(Buffer.concat([mac, Buffer.from([10, 0, 0, 1])])),
    "broadcast 3/3",
  );
  assert.equal(
    await request(Buffer.concat([mac, Buffer.from([127, 0, 0, 1])])),
    "broadcast 3/3 unicast 12/12",
  );
  await delay(100);
  assert.equal(packets.length, 15);
  assert.equal(direct.length, 6);
  for (const packet of [...packets, ...direct])
    assert.deepEqual(
      packet,
      Buffer.concat([Buffer.alloc(6, 255), ...Array(16).fill(mac)]),
    );
} finally {
  child.kill();
  listener.close();
  seven.close();
  rmSync(dir, { recursive: true, force: true });
}
