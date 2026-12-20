// Host networking for SSDP and Wake-on-LAN. No HTTP listener or pairing data.
import udp from "node:dgram";
import fs from "node:fs";
import { createServer, isIPv4 } from "node:net";
const target = "urn:lge-com:service:webos-second-screen:1";
const dir = process.env.DISCOVERY_DIR || "/discovery/results";
// Only a six-byte MAC crosses the shared socket. The destination stays fixed.
const broadcast = process.env.BROADCAST;
if (broadcast) {
  if (!isIPv4(broadcast)) throw Error("Invalid BROADCAST");
  const path = dir + "/wake.sock";
  fs.rmSync(path, { force: true });
  const relay = createServer({ allowHalfOpen: true }, (client) => {
    client.on("error", () => client.destroy());
    client.setTimeout(2500, () => client.destroy());
    let mac = Buffer.alloc(0);
    client.on("data", (part) => {
      if (mac.length + part.length > 6) return client.destroy();
      mac = Buffer.concat([mac, part]);
    });
    client.on("end", () => {
      if (mac.length !== 6 || mac[0] & 1 || mac.equals(Buffer.alloc(6)))
        return client.end("invalid MAC");
      const packet = Buffer.concat([
        Buffer.alloc(6, 255),
        ...Array(16).fill(mac),
      ]);
      const socket = udp.createSocket("udp4");
      let sent = 0;
      let timer;
      function finish() {
        clearTimeout(timer);
        socket.close();
        const result = `broadcast ${sent}/3`;
        console.info("Wake", result);
        client.end(result);
      }
      function send() {
        socket.send(packet, 9, broadcast, (err) => {
          if (err || ++sent === 3) return finish();
          timer = setTimeout(send, 300);
        });
      }
      socket.once("error", finish);
      socket.bind(() => {
        socket.setBroadcast(true);
        send();
      });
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
