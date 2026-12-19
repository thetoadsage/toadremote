import { WebSocketServer } from "ws";
const mock = new WebSocketServer({ host: "127.0.0.1", port: 39001 });
let readyAt = 0;
let volume = 24,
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
      return send(id, { socketPath: "ws://127.0.0.1:39001/pointer" });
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
    if (op === "launch") appId = payload.id;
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
