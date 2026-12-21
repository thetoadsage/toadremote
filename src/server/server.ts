import { randomUUID } from "node:crypto";
import { createConnection, isIPv4 } from "node:net";
import http from "node:http";
import fs from "node:fs";
import udp from "node:dgram";
import { WebSocket as WS, WebSocketServer } from "ws";
import { lookup } from "node:dns/promises";
const env = process.env,
  mock = env.MOCK === "1",
  port = Number(env.PORT || 8080);
const primary = mock ? "127.0.0.1" : env.TV_IP!,
  origin = mock ? "http://127.0.0.1:" + port : env.ORIGIN!;
const dir = mock ? env.MOCK_DIR || ".data" : "/data";
fs.mkdirSync(dir, { recursive: true });

if (
  !mock &&
  (!/^https:\/\/[\w.-]+$/.test(origin) ||
    !isIPv4(primary) ||
    !/^([\da-f]{2}:){5}[\da-f]{2}$/i.test(env.TV_MAC || ""))
)
  throw Error("Check configuration");
const clients = new WebSocketServer({ noServer: true, maxPayload: 8192 });
type Device = { id: string; name: string; ip: string; mac: string };
const registry = dir + "/devices.json";
const configs: Device[] = fs.existsSync(registry)
  ? JSON.parse(fs.readFileSync(registry, "utf8"))
  : [{ id: "default", name: "LG OLED C1", ip: primary, mac: env.TV_MAC || "" }];
function save() {
  fs.writeFileSync(registry + ".tmp", JSON.stringify(configs), { mode: 0o600 });
  fs.renameSync(registry + ".tmp", registry);
}
const sessions = new Map<string, ReturnType<typeof session>>();
const selected = new WeakMap<WS, string>();
function sync(c: WS) {
  if (c.readyState !== 1) return;
  const id = selected.get(c) || "";
  const current = sessions.get(id);
  const devices = configs.map((d) => ({
    ...d,
    status: sessions.get(d.id)?.state.status,
  }));
  c.send(
    JSON.stringify({
      ...(current?.state || { status: "Choose TV" }),
      id,
      devices,
      canWake: !!current?.device.mac || mock,
    }),
  );
}
function syncAll() {
  for (const c of clients.clients) sync(c);
}

const server = http.createServer(async (req, res) => {
  const path = req.url === "/" ? "/index.html" : req.url || "";
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; connect-src 'self' " +
      origin.replace(/^http/, "ws") +
      "; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'",
  );
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Permissions-Policy", "accelerometer=(self), gyroscope=(self)");
  if (path === "/healthz") return res.end("ok");
  if (path.startsWith("/icons/")) {
    const source = sessions.get(path.split("/")[2])?.icons.get(path);
    if (source)
      try {
        const result = await fetch(source, {
          redirect: "error",
          signal: AbortSignal.timeout(2500),
        });

        if (result.ok && result.body) {
          const chunks = [];
          let size = 0;
          for await (const part of result.body) {
            size += part.length;
            if (size > 512000) throw Error();
            chunks.push(part);
          }
          const image = Buffer.concat(chunks);
          const header = image.subarray(0, 12).toString("hex");
          const type = header.startsWith("89504e470d0a1a0a")
            ? "image/png"
            : header.startsWith("ffd8ff")
              ? "image/jpeg"
              : header.startsWith("52494646") && header.endsWith("57454250")
                ? "image/webp"
                : null;
          if (!type) throw Error();

          res
            .writeHead(200, {
              "Content-Type": type,
              "X-Content-Type-Options": "nosniff",
            })
            .end(image);
          return;
        }
      } catch {}
    res.writeHead(404).end();
    return;
  }
  const mime: Record<string, string> = {
    html: "text/html",
    js: "text/javascript",
    css: "text/css",
    png: "image/png",
    webmanifest: "application/manifest+json",
    svg: "image/svg+xml",
  };
  const type = mime[path.split(".").pop()!];
  if (!type || !/^\/(assets\/)?[\w-]+\.[a-z]+$/.test(path)) {
    res.writeHead(404).end();
    return;
  }
  fs.readFile("dist" + path, (err, data) =>
    err
      ? res.writeHead(404).end()
      : res.writeHead(200, { "Content-Type": type }).end(data),
  );
});
server.on("upgrade", async (req, socket, head) => {
  if (
    req.url != "/ws" ||
    req.headers.origin !== origin ||
    req.headers.host !== new URL(origin).host
  )
    return socket.destroy();
  if (
    !mock &&
    (!req.headers["remote-user"] ||
      req.socket.remoteAddress !==
        (await lookup("traefik", { family: 4 })
          .then((x) => x.address)
          .catch(() => "")))
  )
    return socket.destroy();
  clients.handleUpgrade(req, socket, head, (s) =>
    clients.emit("connection", s),
  );
});
function session(device: Device) {
  const host = mock ? "127.0.0.1" : device.ip;
  const file =
    dir + "/" + (device.id === "default" ? "key" : device.id + ".key");
  let key = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const pinFile = file + ".tls";
  let pin = fs.existsSync(pinFile) ? fs.readFileSync(pinFile, "utf8") : "";
  const icons = new Map<string, string>();
  let disposed = false;
  let previous = "";
  let tv: WS | undefined,
    pointer: WS | undefined,
    seq = 0,
    retry = 1000,
    offUntil = 0;
  type Item = { id: string; title: string; connected?: boolean; icon?: string };
  const state = {
    pairingError: "",
    status: key ? "Connecting" : "Pair TV",
    volume: null as number | null,
    mute: false,
    output: "",
    limit: 0,
    sleepAt: 0,
    sleepMinutes: 0,
    model: "",
    firmware: "",
    webOS: "",
    picture: "",
    pictureRows: [] as { label: string; value: string }[],
    app: "",
    apps: [] as Item[],
    inputs: [] as Item[],
    pointer: false,
    focus: false,
    power: "",
    close: true,
    ime: true,
  };
  function publish() {
    if (disposed) return;
    const changed = previous !== state.status;
    previous = state.status;
    for (const c of clients.clients)
      if (changed || selected.get(c) === device.id) sync(c);
  }
  const pending = new Map<
    string,
    { fn: (p: any) => void; sub: boolean; fail: () => void }
  >();
  function request(
    uri: string,
    payload = {},
    fn = (p: any) => {},
    sub = false,
    fail = () => {},
  ) {
    if (tv?.readyState !== 1) return;
    const id = String(++seq);
    pending.set(id, { fn, sub, fail });
    tv.send(
      JSON.stringify({
        id,
        type: sub ? "subscribe" : "request",
        uri: "ssap://" + uri,
        payload,
      }),
    );
    setTimeout(() => {
      if (pending.get(id)?.sub === false) {
        pending.delete(id);
        fail();
      }
    }, 8000).unref();
  }
  const timerFile = file + ".sleep";
  let sleepTimer: NodeJS.Timeout | undefined;
  let offlineTimer: NodeJS.Timeout | undefined;
  function schedule(at: number, minutes = 0) {
    if (at) {
      fs.writeFileSync(timerFile + ".tmp", String(at), { mode: 0o600 });
      fs.renameSync(timerFile + ".tmp", timerFile);
    } else if (state.sleepAt) fs.rmSync(timerFile, { force: true });
    clearTimeout(sleepTimer);
    clearTimeout(offlineTimer);
    offlineTimer = undefined;
    state.sleepAt = at;
    state.sleepMinutes = minutes;
    if (at)
      sleepTimer = setTimeout(() => {
        schedule(0);
        if (state.status !== "Connected" || disposed) return;
        offUntil = Date.now() + 120000;
        request(
          "system/turnOff",
          {},
          () => {},
          false,
          () => console.warn("Sleep timer declined", device.id),
        );
      }, at - Date.now());
    publish();
  }
  const ime = "com.webos.service.ime/";
  function iconPath(icon: unknown) {
    if (typeof icon !== "string" || !URL.canParse(icon)) return;
    const url = new URL(icon);
    if (
      url.origin !== "http://" + host + ":3000" ||
      url.username ||
      url.password ||
      !url.pathname.startsWith("/resources/")
    )
      return;
    const path = "/icons/" + device.id + "/" + icons.size;
    icons.set(path, url.href);
    return "." + path;
  }
  function setup() {
    icons.clear();
    state.status = "Connected";
    console.info("SSAP registered");
    retry = 1000;
    offUntil = 0;
    state.close = state.ime = true;
    clearTimeout(offlineTimer);
    offlineTimer = undefined;
    request(
      "system/getSystemInfo",
      {},
      (p) => (state.model = String(p.modelName || "").split(".")[0]),
    );
    request(
      "audio/getVolume",
      {},
      (p) => {
        const v = p.volumeStatus || p;
        state.volume = v.volume;
        state.output = String(v.soundOutput || "");
        state.limit =
          state.output === "tv_speaker" &&
          v.adjustVolume !== false &&
          Number.isInteger(v.maxVolume)
            ? Math.min(100, v.maxVolume)
            : 0;
        state.mute = !!(v.muteStatus ?? v.muted ?? v.mute ?? state.mute);
      },
      true,
    );
    request(
      "audio/getStatus",
      {},
      (p) => {
        if (typeof p.mute === "boolean") state.mute = p.mute;
      },
      true,
    );
    request(
      "com.webos.applicationManager/getForegroundAppInfo",
      {},
      (p) => (state.app = p.appId),
      true,
    );
    request(
      "com.webos.applicationManager/listLaunchPoints",
      {},
      (p) => {
        if (p.launchPoints) icons.clear();
        if (p.launchPoints)
          state.apps = p.launchPoints
            .filter((a: any) => a.id && a.title && a.visible !== false)
            .map((a: any) => ({
              id: a.id,
              title: a.title,
              icon: iconPath(a.icon),
            }));
      },
      true,
    );
    request(
      "tv/getExternalInputList",
      {},
      (p) =>
        (state.inputs = (p.devices || []).map((a: any) => ({
          id: a.id,
          title: a.label || a.id,
          connected: typeof a.connected === "boolean" ? a.connected : undefined,
          app: a.appId,
        }))),
      true,
    );
    request(
      ime + "registerRemoteKeyboard",
      {},
      (p) => (state.focus = !!p.currentWidget?.focus),
      true,
    );
    request(
      "com.webos.service.tvpower/power/getPowerState",
      {},
      (p) => {
        state.power = p.state;
        if (
          state.sleepAt &&
          ["Power Off", "Suspend", "Active Standby"].includes(p.state)
        )
          schedule(0);
      },
      true,
    );
    request("com.webos.service.networkinput/getPointerInputSocket", {}, (p) => {
      if (!URL.canParse(p.socketPath)) return;
      const u = new URL(p.socketPath);
      if (u.hostname !== host || !["ws:", "wss:"].includes(u.protocol)) return;
      const s = (pointer = new WS(u, {
        rejectUnauthorized: false,
        handshakeTimeout: 5000,
      }));
      s.on("error", () => s.terminate())
        .on("open", () => {
          state.pointer = true;
          console.info("Pointer connected");
          publish();
        })
        .on("close", () => {
          if (pointer === s) {
            state.pointer = false;
            publish();
            tv?.terminate();
          }
        });
    });
  }
  let reconnectTimer: NodeJS.Timeout | undefined;
  let wakeUntil = 0;
  const waking = () => Date.now() < wakeUntil;

  let refreshRequested: WS | undefined;
  function connect(legacy = false, refresh?: WS) {
    clearTimeout(reconnectTimer);
    if (tv || disposed) return;
    const pairing =
      !!refresh ||
      !key ||
      state.status === "Pair TV" ||
      state.status === "Pairing";
    const secure =
      !!pin ||
      (mock ? !!env.MOCK_TLS_DIR && device.ip !== primary : !legacy && !key);
    state.pairingError = "";
    if (waking()) state.status = "Waking…";
    else if (pairing) state.status = "Pairing";
    else if (!["Off or offline", "Standby likely"].includes(state.status))
      state.status = "Connecting";
    publish();
    const port = mock
      ? device.ip === primary
        ? 39001
        : 39002
      : secure
        ? 3001
        : 3000;
    const s = (tv = new WS((secure ? "wss://" : "ws://") + host + ":" + port, {
      handshakeTimeout: waking() ? 1200 : 4500,
      // webOS uses a self-signed certificate. Pin it on approved pairing.
      rejectUnauthorized: false,
    }));
    let fingerprint = "",
      opened = false,
      failure = "";
    if (secure)
      s.on("upgrade", (response) => {
        fingerprint =
          (response.socket as import("node:tls").TLSSocket).getPeerCertificate()
            ?.fingerprint256 || "";
      });
    let registered = false,
      alive = true,
      prompt = false;
    const timer = setTimeout(() => s.terminate(), 45000);
    const registrationDeadline = waking()
      ? setTimeout(() => {
          if (!registered && !prompt) s.terminate();
        }, 6000)
      : undefined;
    const ping = setInterval(() => {
      if (!alive) return s.terminate();
      alive = false;
      if (s.readyState === 1) s.ping();
    }, 15000);
    s.on("pong", () => (alive = true));
    s.on("open", () => {
      opened = true;
      if (secure && (!fingerprint || (pin && pin !== fingerprint))) {
        failure =
          "TV certificate changed. Verify the TV before removing and adding it again.";
        return s.terminate();
      }
      s.send(
        JSON.stringify({
          id: "register_0",
          type: "register",
          payload: {
            pairingType: "PROMPT",
            forcePairing: !!refresh,
            "client-key": refresh ? undefined : key || undefined,
            manifest: {
              manifestVersion: 1,
              appVersion: "1.0",
              permissions:
                "LAUNCH LAUNCH_WEBAPP APP_TO_APP CLOSE TEST_OPEN TEST_PROTECTED CONTROL_AUDIO CONTROL_DISPLAY CONTROL_INPUT_JOYSTICK CONTROL_INPUT_MEDIA_RECORDING CONTROL_INPUT_MEDIA_PLAYBACK CONTROL_INPUT_TV CONTROL_POWER CONTROL_TV_SCREEN READ_APP_STATUS READ_CURRENT_CHANNEL READ_INPUT_DEVICE_LIST READ_NETWORK_STATE READ_RUNNING_APPS READ_TV_CHANNEL_LIST WRITE_NOTIFICATION_TOAST READ_POWER_STATE READ_COUNTRY_INFO CONTROL_INPUT_TEXT CONTROL_MOUSE_AND_KEYBOARD READ_INSTALLED_APPS READ_SETTINGS".split(
                  " ",
                ),
            },
          },
        }),
      );
    });
    s.on("error", () => s.terminate()).on("close", (code, reason) => {
      clearInterval(ping);
      clearTimeout(registrationDeadline);
      clearTimeout(timer);
      tv = undefined;
      if (disposed) return;
      if (!mock && secure && !opened && !pin && !key) return connect(true);
      if (!registered && (pairing || prompt || failure)) {
        state.pairingError =
          failure ||
          (reason.toString().includes("Try Again Later")
            ? "TV is busy or starting up. Wait a moment and retry."
            : prompt
              ? "Pairing expired or was declined. Tap Pair TV to retry."
              : opened
                ? "TV closed the connection. Check mobile control settings and retry."
                : "No response. Turn on the TV and check its IP address.");
        console.warn(
          "Pairing failed",
          device.id,
          port,
          code,
          state.pairingError,
        );
      }
      pointer?.terminate();
      pointer = undefined;
      pending.clear();
      if (state.sleepAt && !offlineTimer)
        offlineTimer = setTimeout(() => schedule(0), 60000);
      Object.assign(state, {
        volume: null,
        limit: 0,
        output: "",
        pointer: false,
        focus: false,
        power: "",
        app: "",
        status:
          !key || !!state.pairingError || (prompt && !registered)
            ? "Pair TV"
            : waking()
              ? "Waking…"
              : Date.now() < offUntil
                ? "Standby likely"
                : "Off or offline",
      });
      if (refreshRequested || (refresh && !registered)) {
        const requester = refreshRequested;
        refreshRequested = undefined;
        if (!requester && refresh?.readyState === WS.OPEN)
          refresh.send(
            JSON.stringify({
              error: "Refresh failed. Retrying saved pairing.",
            }),
          );
        state.status = "Connecting";
        return connect(false, requester);
      }
      publish();
      if (state.status !== "Pair TV")
        reconnectTimer = setTimeout(
          connect,
          waking() ? 400 : (retry = Math.min(retry * 2, 15000)),
        );
    });
    s.on("message", (raw) => {
      if (disposed) return;
      let m;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const p = m.payload || {};
      if (m.type === "hello" && typeof p.deviceOSReleaseVersion === "string") {
        state.webOS = p.deviceOSReleaseVersion;
        return publish();
      }
      if (m.type === "registered") {
        if (
          refresh &&
          (typeof p["client-key"] !== "string" || !p["client-key"])
        )
          return s.terminate();
        clearTimeout(timer);
        registered = true;
        state.webOS = "";
        s.send(JSON.stringify({ type: "hello", id: "hello" }));
        wakeUntil = 0;
        clearTimeout(registrationDeadline);
        if (p["client-key"]) {
          if (secure && !pin) {
            pin = fingerprint;
            fs.writeFileSync(pinFile, pin, { mode: 0o600 });
          }
          console.info("Paired", device.id, port);
          key = p["client-key"];
          fs.writeFileSync(file + ".tmp", key, { mode: 0o600 });
          fs.renameSync(file + ".tmp", file);
        }
        setup();
        if (refresh?.readyState === WS.OPEN)
          refresh.send(
            JSON.stringify({ notice: "Pairing refreshed for " + device.name }),
          );
      } else if (m.id === "register_0") {
        if (m.type === "error") {
          prompt = true;
          failure =
            "TV rejected pairing. Check mobile control settings and retry.";
          s.close();
        } else {
          prompt = true;
          state.status = "Accept on TV";
        }
      } else {
        const job = pending.get(m.id);
        if (!job) return;
        if (m.type === "error" || p.returnValue === false) {
          pending.delete(m.id);
          job.fail();
          console.warn("TV request rejected", m.error?.slice(0, 60));
        } else {
          if (!job.sub) pending.delete(m.id);
          job.fn(p);
        }
      }
      publish();
    });
  }
  const buttons =
    "UP DOWN LEFT RIGHT ENTER HOME BACK EXIT MENU QMENU RED GREEN YELLOW BLUE 0 1 2 3 4 5 6 7 8 9".split(
      " ",
    );
  const actions: Record<string, string> = {
    up: "audio/volumeUp",
    down: "audio/volumeDown",
    channelUp: "tv/channelUp",
    channelDown: "tv/channelDown",
    off: "system/turnOff",
    play: "media.controls/play",
    pause: "media.controls/pause",
    stop: "media.controls/stop",
    rewind: "media.controls/rewind",
    fastForward: "media.controls/fastForward",
    enter: ime + "sendEnterKey",
    delete: ime + "deleteCharacters",
  };
  function wake() {
    if (waking() || (!mock && !device.mac)) return;
    wakeUntil = Date.now() + 45000;
    retry = 1000;
    state.status = "Waking…";
    publish();
    // Replace any slow background attempt with the short wake timeout.
    if (tv?.readyState === WS.CONNECTING) tv.terminate();
    if (mock) return connect();
    const mac = Buffer.from(device.mac.replaceAll(":", ""), "hex"),
      packet = Buffer.concat([Buffer.alloc(6, 255), ...Array(16).fill(mac)]);
    const sock = udp.createSocket("udp4");
    sock.on("error", () => sock.close());
    sock.send(packet, 9, host, () => sock.close());
    // A bridge-network broadcast may never reach the physical LAN.
    const relay = createConnection("/discovery/results/wake.sock");
    relay.setTimeout(9000, () => relay.destroy(new Error("timeout")));
    relay.on("error", (err) =>
      console.warn("Wake relay unavailable", err.message),
    );
    relay.on("data", (result) =>
      console.info("Wake", device.id, result.toString()),
    );
    relay.end(Buffer.concat([mac, Buffer.from(host.split(".").map(Number))]));
    if (key) connect();
  }
  let detailsVersion = 0;
  function command(c: WS, cmd: string, x: any, y: any) {
    if (cmd === "pair" && state.status === "Pair TV") return connect();
    if (
      cmd === "wake" &&
      ["Standby likely", "Off or offline"].includes(state.status)
    )
      return wake();
    if (cmd === "sleep" && x === 0) return schedule(0);
    if (state.status !== "Connected") return;
    if (cmd === "refreshPairing" && key && tv && !refreshRequested) {
      refreshRequested = c;
      state.status = "Pairing";
      publish();
      return tv.terminate();
    }
    if (
      cmd === "extendSleep" &&
      state.sleepAt > Date.now() &&
      state.sleepAt - Date.now() <= 165 * 60000
    )
      return schedule(state.sleepAt + 15 * 60000);
    if (cmd === "sleep" && Number.isInteger(x) && x >= 1 && x <= 180)
      return schedule(Date.now() + x * 60000, x);
    const fail = () => {
      if (c.readyState === 1)
        c.send(JSON.stringify({ error: "TV declined " + cmd }));
      if (cmd === "close") state.close = false;
      if (["text", "delete", "enter"].includes(cmd)) state.ime = false;
      publish();
    };
    const run = (uri: string, data = {}) =>
      request(uri, data, () => {}, false, fail);
    if (
      cmd === "volume" &&
      state.limit > 0 &&
      Number.isInteger(x) &&
      x >= 0 &&
      x <= state.limit
    )
      return run("audio/setVolume", { volume: x });
    if (
      cmd === "soundOutput" &&
      ["tv_speaker", "external_arc", "external_optical"].includes(x)
    )
      return run("com.webos.service.apiadapter/audio/changeSoundOutput", {
        output: x,
      });
    if (cmd === "details") {
      const version = ++detailsVersion;
      state.pictureRows = [];
      state.firmware = state.picture = "Reading…";
      publish();
      const unavailable = "Unavailable";
      request(
        "com.webos.service.update/getCurrentSWInformation",
        {},
        (p) => {
          if (version !== detailsVersion) return;
          state.firmware =
            (typeof p.product_version === "string" && p.product_version) ||
            unavailable;
        },
        false,
        () => {
          if (version !== detailsVersion) return;
          state.firmware = unavailable;
          publish();
        },
      );
      // A single unsupported key can reject every other value in the batch.
      const fields = Object.entries({
        pictureMode: "Mode",
        backlight: "Panel light",
        brightness: "Brightness",
        contrast: "Contrast",
        energySaving: "Energy saving",
      });
      const values = new Map<string, string>();
      let remaining = fields.length;
      for (const [key] of fields) {
        const finish = (value?: unknown) => {
          if (version !== detailsVersion) return;
          if (
            (typeof value === "string" && value.trim()) ||
            typeof value === "number"
          )
            values.set(key, String(value));
          remaining--;
          state.pictureRows = fields.flatMap(([k, label]) => {
            const value = values.get(k);
            return value === undefined ? [] : [{ label, value }];
          });
          // Keep already-open remotes working across a server update.
          state.picture =
            state.pictureRows
              .map(({ label, value }) => label + " " + value)
              .join(" · ") || (remaining ? "Reading…" : unavailable);
        };
        request(
          "settings/getSystemSettings",
          { category: "picture", keys: [key] },
          (p) => finish(p.settings?.[key]),
          false,
          () => {
            finish();
            publish();
          },
        );
      }
      return;
    }
    if (cmd === "screenOff" || cmd === "screenOn") {
      const off = cmd === "screenOff";
      return request(
        "com.webos.service.tvpower/power/" +
          (off ? "turnOffScreen" : "turnOnScreen"),
        {},
        () => {
          state.power = off ? "Screen Off" : "Active";
        },
        false,
        () => {
          if (c.readyState === 1)
            c.send(
              JSON.stringify({
                error:
                  "TV declined screen control. Try a navigation key to restore the picture.",
              }),
            );
        },
      );
    }
    if (Object.hasOwn(actions, cmd)) {
      if (cmd === "off") {
        schedule(0);
        offUntil = Date.now() + 120000;
      }
      return run(actions[cmd], cmd === "delete" ? { count: 1 } : {});
    }
    if (cmd === "serviceMenu")
      return run("system.launcher/launch", {
        id: "com.webos.app.factorywin",
        params: { id: "executeFactory", irKey: "inStart" },
      });
    if (cmd === "settings")
      return run("system.launcher/launch", { id: "com.palm.app.settings" });
    if (cmd === "mute") return run("audio/setMute", { mute: !state.mute });
    if (cmd === "text" && typeof x === "string" && x.length <= 2048)
      return run(ime + "insertText", { text: x, replace: false });
    if (cmd === "input" && state.inputs.some((i) => i.id === x))
      return run("tv/switchInput", { inputId: x });
    if (cmd === "launch" && state.apps.some((i) => i.id === x))
      return run("system.launcher/launch", { id: x });
    if (cmd === "close" && state.app && state.app === x && state.close)
      return run("system.launcher/close", { id: x });
    if (pointer?.readyState !== 1) return;
    if (buttons.includes(cmd))
      pointer.send("type:button\nname:" + cmd + "\n\n");
    else if (cmd === "click") pointer.send("type:click\n\n");
    else if (
      ["move", "scroll"].includes(cmd) &&
      [x, y].every((v) => Number.isInteger(v) && Math.abs(v) <= 500)
    )
      pointer.send(
        "type:" +
          cmd +
          "\ndx:" +
          x +
          "\ndy:" +
          y +
          (cmd === "move" ? "\ndown:0" : "") +
          "\n\n",
      );
  }
  return {
    state,
    device,
    icons,
    command,
    start() {
      if (fs.existsSync(timerFile)) {
        const at = Number(fs.readFileSync(timerFile, "utf8"));
        if (at > Date.now() && at <= Date.now() + 180 * 60000) schedule(at);
        else fs.rmSync(timerFile, { force: true });
      }
      if (key || (mock && device.id === "default")) connect();
    },
    stop() {
      disposed = true;
      schedule(0);
      clearTimeout(reconnectTimer);
      tv?.terminate();
      pointer?.terminate();
      pending.clear();
      if (fs.existsSync(file)) fs.unlinkSync(file);
      if (fs.existsSync(pinFile)) fs.unlinkSync(pinFile);
    },
  };
}
function install(d: Device) {
  const item = session(d);
  sessions.set(d.id, item);
  item.start();
}
for (const d of configs) install(d);
function allowed(ip: unknown): ip is string {
  return (
    typeof ip === "string" &&
    isIPv4(ip) &&
    ip.startsWith(primary.slice(0, primary.lastIndexOf(".") + 1)) &&
    !/\.(0|255)$/.test(ip) &&
    (!mock || ip === "127.0.0.2" || ip === primary)
  );
}
const validMac = (m: unknown) =>
  typeof m === "string" &&
  /^([a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(m) &&
  m !== "00:00:00:00:00:00" &&
  !(parseInt(m.slice(0, 2), 16) & 1);
function discovered() {
  if (mock) return [{ ip: "127.0.0.2", mac: "02:00:00:00:00:02" }];
  try {
    const scan = JSON.parse(
      fs.readFileSync("/discovery/results/scan.json", "utf8"),
    );
    if (Date.now() - scan.at < 75000)
      return scan.devices
        .filter((d: Device) => allowed(d.ip))
        .map((d: Device) => ({ ip: d.ip, mac: validMac(d.mac) ? d.mac : "" }));
  } catch {}
  return [];
}
clients.on("connection", (c) => {
  selected.set(c, sessions.has("default") ? "default" : "");
  sync(c);
  let count = 0,
    start = Date.now();
  c.on("message", (raw) => {
    if (Date.now() - start > 1000) {
      count = 0;
      start = Date.now();
    }
    if (++count > 150) return c.close(1008);
    let a;
    try {
      a = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!Array.isArray(a)) return;
    const [cmd, x, y] = a;
    if (typeof cmd !== "string") return;
    if (cmd === "ping") return c.send("null");

    const error = (error: string) => c.send(JSON.stringify({ error }));
    if (cmd === "select") {
      if (!sessions.has(x)) return error("Choose an available TV");
      selected.set(c, x);
      sync(c);
      c.send(JSON.stringify({ selected: true }));
      return;
    }
    if (cmd === "discover")
      return c.send(JSON.stringify({ found: discovered() }));
    if (cmd === "add" || cmd === "edit") {
      const name = typeof x?.name === "string" ? x.name.trim() : "";
      const mac =
        typeof x?.mac === "string"
          ? x.mac.trim().replaceAll("-", ":").toLowerCase()
          : "";
      if (!name || name.length > 36) return error("Enter a TV name");
      if (mac && !validMac(mac)) return error("Check the MAC address");
      const existing = cmd === "edit" ? sessions.get(x.id) : undefined;
      if (cmd === "edit" && !existing) return error("TV no longer available");
      if (
        configs.some(
          (d) =>
            d.id !== existing?.device.id && mac && d.mac.toLowerCase() === mac,
        )
      )
        return error("MAC already saved");
      if (existing) {
        Object.assign(existing.device, { name, mac });
      } else {
        if (configs.length >= 16) return error("Up to 16 TVs supported");
        if (!allowed(x.ip))
          return error("Use an IPv4 address on the original TV’s /24 network");
        if (configs.some((d) => d.ip === x.ip))
          return error("TV already saved");
        const d = { id: randomUUID(), ip: x.ip, name, mac };
        configs.push(d);
        install(d);
        selected.set(c, d.id);
      }
      save();
      syncAll();
      c.send(JSON.stringify({ saved: true }));
      return;
    }
    if (cmd === "remove") {
      const current = sessions.get(x);
      if (!current) return error("TV no longer available");
      configs.splice(configs.indexOf(current.device), 1);
      save();
      sessions.delete(x);
      current.stop();
      for (const peer of clients.clients)
        if (selected.get(peer) === x) selected.set(peer, "");
      syncAll();
      c.send(JSON.stringify({ saved: true }));
      return;
    }
    const id = selected.get(c);
    if (!id) return;
    if (
      cmd === "tv" &&
      x === id &&
      Array.isArray(y) &&
      typeof y[0] === "string"
    )
      sessions.get(id)?.command(c, y[0], y[1], y[2]);
    else if (cmd !== "tv" && id === "default")
      sessions.get(id)?.command(c, cmd, x, y);
  });
});
server.listen(port, mock ? "127.0.0.1" : "0.0.0.0");
