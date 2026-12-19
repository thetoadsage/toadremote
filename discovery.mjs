// Host networking is only needed for SSDP. No HTTP listener or pairing data.
import udp from "node:dgram";
import fs from "node:fs";
import { isIPv4 } from "node:net";
const target = "urn:lge-com:service:webos-second-screen:1";
const dir = process.env.DISCOVERY_DIR || "/discovery/results";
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
