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
  let readyAt = 0;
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
      if (ids.getVolume) send(ids.getVolume, { volume, muted: mute });
      if (ids.getForegroundAppInfo) send(ids.getForegroundAppInfo, { appId });
    };
    s.on("message", (raw) => {
      const { type, id, uri, payload } = JSON.parse(String(raw));
      if (type === "register")
        return send(id, { "client-key": "mock" }, "registered");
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
          ].map((title) => ({ title, id: title.toLowerCase() })),
        });
      if (op === "getExternalInputList")
        return send(id, {
          devices: [{ id: "HDMI_1", label: "Apple TV", appId: "apple" }],
        });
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
