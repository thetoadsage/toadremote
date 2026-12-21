// Host networking for SSDP and Wake-on-LAN. No HTTP listener or pairing data.
import udp from "node:dgram";
import fs from "node:fs";
import { createServer, isIPv4 } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
const target = "urn:lge-com:service:webos-second-screen:1";
const dir = process.env.DISCOVERY_DIR || "/discovery/results";
const broadcast = process.env.BROADCAST;
if (broadcast) {
  if (!isIPv4(broadcast)) throw Error("Invalid BROADCAST");
  const path = dir + "/wake.sock";
  fs.rmSync(path, { force: true });
  const relay = createServer({ allowHalfOpen: true }, (client) => {
    client.on("error", () => client.destroy());
    client.setTimeout(2500, () => client.destroy());
    let bytes = Buffer.alloc(0);
    client.on("data", (part) => {
      if (bytes.length + part.length > 10) return client.destroy();
      bytes = Buffer.concat([bytes, part]);
    });
    client.on("end", async () => {
      client.setTimeout(0);
      const mac = bytes.subarray(0, 6);
      if (
        ![6, 10].includes(bytes.length) ||
        mac[0] & 1 ||
        mac.equals(Buffer.alloc(6))
      )
        return client.end("invalid MAC");
      // Legacy clients send only a MAC. Limit direct delivery to the LAN /24.
      const ip = bytes.subarray(6).join(".");
      const direct =
        ip &&
        ip.startsWith(broadcast.slice(0, broadcast.lastIndexOf(".") + 1)) &&
        bytes[9] > 0 &&
        bytes[9] < 255;
      const packet = Buffer.concat([
        Buffer.alloc(6, 255),
        ...Array(16).fill(mac),
      ]);
      const socket = udp.createSocket("udp4");
      const ready = await new Promise((resolve) => {
        socket.once("error", () => resolve(false));
        socket.bind(() => resolve(true));
      });
      if (!ready) {
        socket.close();
        return client.end("wake bind failed");
      }
      async function burst(address, ports, rounds, interval) {
        let sent = 0;
        for (let i = 0; i < rounds; i++) {
          if (i) await delay(interval);
          await Promise.all(
            ports.map(
              (port) =>
                new Promise((resolve) => {
                  socket.send(packet, port, address, (err) => {
                    if (!err) sent++;
                    resolve();
                  });
                }),
            ),
          );
        }
        return sent + "/" + rounds * ports.length;
      }
      try {
        socket.setBroadcast(true);
        const [lan, tv] = await Promise.all([
          burst(broadcast, [9], 3, 300),
          direct ? burst(ip, [9, 7], 6, 1000) : null,
        ]);
        const result = "broadcast " + lan + (tv ? " unicast " + tv : "");
        console.info("Wake", result);
        client.end(result);
      } catch {
        client.end("wake failed");
      } finally {
        socket.close();
      }
    });
  });
  relay.maxConnections = 16;
  relay.listen(path, () => fs.chmodSync(path, 0o600));
}

function scan() {
  const socket = udp.createSocket("udp4");
  const found = new Set();
  socket.on("message", (data, peer) => {
    if (
      found.size < 32 &&
      isIPv4(peer.address) &&
      data
        .toString()
        .split(/\r?\n/)
        .some(
          (line) => line.toLowerCase().replace(/\s/g, "") === "st:" + target,
        )
    )
      found.add(peer.address);
  });
  socket.on("error", () => console.warn("SSDP unavailable"));
  socket.bind(() =>
    socket.send(
      'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ' +
        target +
        "\r\n\r\n",
      1900,
      "239.255.255.250",
    ),
  );
  setTimeout(() => {
    socket.close();
    let arp = [];
    try {
      arp = fs
        .readFileSync("/proc/net/arp", "utf8")
        .split("\n")
        .map((line) => line.split(/\s+/));
    } catch {}
    const devices = [...found].map((ip) => ({
      ip,
      mac: arp.find((r) => r[0] === ip && r[2] === "0x2")?.[3] || "",
    }));
    fs.writeFileSync(
      dir + "/scan.tmp",
      JSON.stringify({ at: Date.now(), devices }),
    );
    fs.renameSync(dir + "/scan.tmp", dir + "/scan.json");
  }, 3000);
}
scan();
setInterval(scan, 30000);
