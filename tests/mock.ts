import { createServer } from "node:https";
import { readFileSync } from "node:fs";
import { WebSocketServer } from "ws";
for (const port of [39001, 39002]) {
  const tls = port === 39002 && process.env.MOCK_TLS_DIR;
  const server = tls
    ? createServer({
        key: readFileSync(tls + "/key.pem"),
        cert: readFileSync(tls + "/cert.pem"),
      })
    : undefined;
  const mock = new WebSocketServer(
    server ? { server } : { host: "127.0.0.1", port },
  );
  server?.listen(port, "127.0.0.1");
  let refreshes = 0;
  let readyAt = 0;
  let soundOutput = port === 39001 ? "tv_speaker" : "external_arc";
  let power = "Active";
  let volume = port === 39001 ? 24 : 46,
    mute = false,
    appId = "cinema";
  mock.on("connection", (s, req) => {
    if (Date.now() < readyAt) return s.close();
    if (req.url === "/pointer") {
      s.on("message", (m) => console.log(String(m).trim()));
      return;
    }
    const ids: Record<string, string> = {};
    const send = (id: string, payload: any, type = "response") =>
      s.send(JSON.stringify({ id, payload, type }));
    const update = () => {
      if (ids.getPowerState) send(ids.getPowerState, { state: power });
      if (ids.getVolume)
        send(ids.getVolume, {
          volumeStatus: {
            volume,
            muted: mute,
            maxVolume: 100,
            adjustVolume: true,
            soundOutput,
          },
        });
      if (ids.getForegroundAppInfo) send(ids.getForegroundAppInfo, { appId });
    };
    s.on("message", (raw) => {
      const { type, id, uri, payload } = JSON.parse(String(raw));
      if (type === "register") {
        const permissions = payload.manifest.permissions;
        if (
          !["CONTROL_TV_SCREEN", "CONTROL_DISPLAY", "READ_SETTINGS"].every(
            (p) => permissions.includes(p),
          )
        )
          return s.close();
        if (payload.forcePairing) {
          if (payload["client-key"]) return s.close();
          send(id, { pairingType: "PROMPT" });
          if (++refreshes === 1) return send(id, {}, "error");
          return send(id, { "client-key": "renewed" }, "registered");
        }
        if (refreshes === 1 && payload["client-key"] !== "mock")
          return s.close();
        return send(
          id,
          { "client-key": payload["client-key"] || "mock" },
          "registered",
        );
      }
      if (type === "hello")
        return send(id, { deviceOSReleaseVersion: "6.5.3" }, "hello");
      const op = uri.split("/").pop();
      ids[op] = id;
      if (op === "getPointerInputSocket")
        return send(id, {
          socketPath: `${tls ? "wss" : "ws"}://127.0.0.1:${port}/pointer`,
        });
      if (op === "listLaunchPoints")
        return send(id, {
          launchPoints: [
            "Cinema",
            "Music",
            "Gallery",
            "Browser",
            "Live TV",
            "Games",
            "A very long application name for testing narrow screens",
          ].map((title) => ({ title, id: title.toLowerCase() })),
        });
      if (op === "getExternalInputList")
        return send(id, {
          devices: [
            {
              id: "HDMI_1",
              label: "Apple TV",
              connected: true,
              appId: "apple",
            },
            {
              id: "HDMI_2",
              label: "Living room console and media center",
              connected: false,
              appId: "console",
            },
          ],
        });
      if (op === "getCurrentSWInformation")
        return send(id, { product_version: "03.21.00" });
      if (op === "getSystemSettings") {
        if (payload.keys.includes("pictureMode"))
          return send(id, { returnValue: false });
        return send(id, {
          settings: {
            brightness: "50",
            backlight: 90,
            contrast: "100",
            energySaving: "off",
          },
        });
      }
      if (op === "changeSoundOutput") soundOutput = payload.output;
      if (op === "getSystemInfo") return send(id, { modelName: "Mock OLED" });
      if (op === "turnOffScreen") power = "Screen Off";
      if (op === "turnOnScreen") power = "Active";
      if (op === "setVolume") volume = payload.volume;
      if (op === "volumeUp") volume = Math.min(100, volume + 1);
      if (op === "volumeDown") volume = Math.max(0, volume - 1);
      if (op === "setMute") mute = payload.mute;
      if (op === "launch") {
        if (
          payload.id === "com.webos.app.factorywin" &&
          (uri !== "ssap://system.launcher/launch" ||
            payload.params?.id !== "executeFactory" ||
            payload.params?.irKey !== "inStart")
        )
          return send(id, { returnValue: false });
        appId = payload.id;
      }
      if (op === "switchInput") appId = "apple";
      if (op === "close") appId = "";
      if (op === "turnOff") {
        readyAt = Date.now() + 1400;
        return s.close();
      }
      send(id, { returnValue: true });
      update();
    });
  });
}
