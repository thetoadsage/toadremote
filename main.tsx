import { TVs } from "./TVs";
import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Power,
  Keyboard,
  Grid2X2,
  Cable,
  Settings,
  Wrench,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  House,
  Undo2,
  LogOut,
  Plus,
  Minus,
  Volume2,
  VolumeX,
  Play,
  Pause,
  Square,
  Rewind,
  FastForward,
  Hash,
  SlidersHorizontal,
  X,
  Star,
  Delete,
  CornerDownLeft,
  Send,
  Scan,
} from "lucide-react";
import "./style.css";
import { Motion, requestMotion } from "./Motion";
let socket: WebSocket;
let target = "";
function send(...msg: unknown[]) {
  if (msg[0] === "ping") manage("ping");
  else if (target) manage("tv", target, msg);
}
function manage(...msg: unknown[]) {
  if (socket?.readyState === 1 && socket.bufferedAmount < 16384)
    socket.send(JSON.stringify(msg));
}
function buzz() {
  navigator.vibrate?.(9);
}
function Key({
  cmd,
  label,
  children,
  repeat = false,
  disabled = false,
}: {
  cmd: string;
  label?: string;
  children: React.ReactNode;
  repeat?: boolean;
  disabled?: boolean;
}) {
  const timer = useRef<number>(0);
  function stop() {
    clearTimeout(timer.current);
  }
  useEffect(() => {
    stop();
    if (!repeat) return;
    window.addEventListener("resize", stop);
    return () => {
      stop();
      window.removeEventListener("resize", stop);
    };
  }, [disabled, repeat]);
  return (
    <button
      aria-label={label || cmd}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.button || !repeat || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        buzz();
        send(cmd);
        function tick() {
          send(cmd);
          timer.current = window.setTimeout(tick, 115);
        }
        timer.current = window.setTimeout(tick, 375);
      }}
      onLostPointerCapture={stop}
      onPointerUp={stop}
      onPointerCancel={stop}
      onClick={(e) => {
        if (!repeat || !e.detail) {
          buzz();
          send(cmd);
        }
      }}
    >
      {children}
    </button>
  );
}
function Pad({ gain }: { gain: number }) {
  const points = useRef(new Map<number, number[]>()).current,
    tap = useRef(0);
  useEffect(() => {
    function cancel() {
      points.clear();
      tap.current = 0;
    }
    window.addEventListener("resize", cancel);
    return () => window.removeEventListener("resize", cancel);
  }, [points]);
  return (
    <div
      className="pad"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        points.set(e.pointerId, [e.clientX, e.clientY]);
        tap.current = points.size === 1 ? Date.now() : 0;
      }}
      onPointerMove={(e) => {
        const p = points.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p[0],
          dy = e.clientY - p[1];
        if (Math.hypot(dx, dy) < (tap.current ? 4 : 1)) return;
        tap.current = 0;
        if (points.size === 1)
          send("move", Math.round(dx * gain), Math.round(dy * gain));
        else if (Math.abs(dy) >= 6) send("scroll", 0, -Math.sign(dy));
        else return;
        points.set(e.pointerId, [e.clientX, e.clientY]);
      }}
      onPointerUp={(e) => {
        points.delete(e.pointerId);
        if (Date.now() - tap.current < 300) {
          buzz();
          send("click");
        }
      }}
      onPointerCancel={(e) => points.delete(e.pointerId)}
      onWheel={(e) => send("scroll", 0, Math.sign(e.deltaY))}
    >
      <Scan size={42} />
    </div>
  );
}
type Item = { id: string; title: string; app?: string; icon?: string };
function App() {
  const [s, set] = useState<any>({}),
    [sheet, open] = useState(""),
    [mode, toggle] = useState(localStorage.pad === "true" ? 1 : 0),
    [motionGain, setMotionGain] = useState(
      Number(localStorage.motionGain || 26),
    ),
    [smooth, setSmooth] = useState(Number(localStorage.motionSmooth || 28)),
    [gain, speed] = useState(Number(localStorage.gain || 2)),
    [fav, star] = useState<string[]>(JSON.parse(localStorage.fav || "[]")),
    [error, warn] = useState(""),
    [value, edit] = useState("");
  const [found, scan] = useState([]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let last = 0;
    function connect() {
      const ws = (socket = new WebSocket(
        location.href.split("#")[0].split("?")[0].replace("http", "ws") + "ws",
      ));
      last = Date.now();
      let initial = true;
      ws.onmessage = (e) => {
        last = Date.now();
        const m = JSON.parse(e.data);
        if (m?.found) {
          scan(m.found);
          return;
        }
        if (m?.selected) {
          open("");
          return;
        }
        if (m?.saved) {
          open("");
          return;
        }
        if (m?.error) {
          warn(m.error);
          setTimeout(() => warn(""), 2600);
        } else if (m?.devices) {
          if (initial) {
            initial = false;
            const wanted = localStorage.selectedTV;
            if (
              wanted &&
              wanted !== m.id &&
              m.devices.some((d: any) => d.id === wanted)
            ) {
              manage("select", wanted);
              return;
            }
          }
          if (target !== m.id) {
            target = m.id;
            localStorage.selectedTV = target;
            edit("");
            open(target ? "" : "Televisions");
            const storage = target === "default" ? "fav" : "fav." + target;
            star(JSON.parse(localStorage.getItem(storage) || "[]"));
          }

          set(m);
        }
      };
      ws.onclose = () => {
        open("");
        target = "";
        set({ status: "Reconnecting" });
        window.setTimeout(connect, 1800);
      };
    }
    connect();
    setInterval(
      () => (Date.now() - last > 35000 ? socket.close() : send("ping")),
      12000,
    );
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && Date.now() - last > 30000) socket.close();
    });
  }, []);
  const live = s.status === "Connected",
    ptr = live && s.pointer;
  useEffect(() => {
    if (sheet) dialog.current?.showModal();
    else {
      dialog.current?.close();
      edit("");
    }
  }, [sheet]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        sheet ||
        !live ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        (e.target instanceof HTMLButtonElement && e.key === "Enter")
      )
        return;
      const cmd =
        (
          {
            ArrowUp: "UP",
            ArrowDown: "DOWN",
            ArrowLeft: "LEFT",
            ArrowRight: "RIGHT",
            Enter: "ENTER",
            Escape: "BACK",
            Home: "HOME",
            "+": "up",
            "=": "up",
            "-": "down",
            m: "mute",
            " ": "pause",
            p: "play",
          } as Record<string, string>
        )[e.key] || (/^\d$/.test(e.key) ? e.key : "");
      if (cmd && (ptr || cmd.toLowerCase() === cmd)) {
        e.preventDefault();
        if (
          !e.repeat ||
          ["UP", "DOWN", "LEFT", "RIGHT", "up", "down"].includes(cmd)
        )
          send(cmd);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [sheet, live, ptr]);
  const apps: Item[] = s.apps || [],
    inputs: Item[] = s.inputs || [],
    input = inputs.find((i) => i.app && i.app === s.app),
    active = apps.find((i) => i.id === s.app);
  const show = (name: string, icon: React.ReactNode, ok = true) => (
    <button
      disabled={!live || !ok}
      aria-label={name}
      onClick={() => {
        buzz();
        open(name);
      }}
    >
      {icon}
    </button>
  );
  const nav = (cmd: string, icon: React.ReactNode, repeat = false) => (
    <Key cmd={cmd} disabled={!ptr} repeat={repeat}>
      {icon}
    </Key>
  );
  const pair = s.status === "Pair TV";
  return (
    <main onContextMenu={(e) => e.preventDefault()}>
      <header>
        <img src="./192.png" width="42" />
        <button
          aria-label="Choose TV"
          className="tvname"
          onClick={() => open("Televisions")}
        >
          <strong>
            {s.devices?.find((d: any) => d.id === s.id)?.name || "Choose TV"}{" "}
            <ChevronDown size={16} />
          </strong>
          <small className={live ? "on" : ""}>
            {live
              ? [
                  input?.title || active?.title || s.app || "Connected",
                  input?.id,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : s.status || "Connecting"}
          </small>
        </button>
        {pair ? (
          <Key cmd="pair" label="Pair TV">
            Pair TV
          </Key>
        ) : (
          <button
            aria-label="Power"
            className="power"
            disabled={
              !live &&
              (!s.canWake ||
                !["Standby likely", "Off or offline"].includes(s.status))
            }
            onClick={() => (live ? open("Power") : send("wake"))}
          >
            <Power />
          </button>
        )}
      </header>
      <section>
        {show("Inputs", <Cable />, inputs.length > 0)}
        {show("Apps", <Grid2X2 />, apps.length > 0)}
        {show(
          "Keyboard",
          <Keyboard color={s.focus ? "#a5ffcd" : undefined} />,
          s.ime,
        )}
        {show("Settings", <Settings />)}
      </section>
      <div className="switch">
        {["D-pad", "Touchpad", "Motion"].map((n, i) => (
          <button
            key={n}
            aria-pressed={mode === i}
            disabled={i === 2 && !ptr}
            onClick={async () => {
              if (i === 2) {
                try {
                  await requestMotion();
                } catch (err) {
                  warn(
                    err instanceof Error
                      ? err.message
                      : "Motion permission unavailable",
                  );
                  setTimeout(() => warn(""), 4500);
                  return;
                }
              } else localStorage.pad = String(i === 1);
              toggle(i);
            }}
          >
            {n}
          </button>
        ))}
      </div>
      <article key={s.id}>
        {!ptr ? (
          <div className="notice">
            {pair
              ? s.pairingError || "Turn on the TV, then tap Pair TV"
              : s.status === "Accept on TV"
                ? "Select Allow on your TV"
                : live
                  ? "Pointer unavailable"
                  : s.status || "Connecting"}
          </div>
        ) : mode === 2 ? (
          <Motion
            active={!sheet}
            send={send}
            gain={motionGain}
            smooth={smooth}
          />
        ) : mode === 1 ? (
          <Pad gain={gain} />
        ) : (
          <div className="dial">
            {nav("UP", <ChevronUp />, true)}
            {nav("LEFT", <ChevronLeft />, true)}
            {nav("ENTER", "OK")}
            {nav("RIGHT", <ChevronRight />, true)}
            {nav("DOWN", <ChevronDown />, true)}
          </div>
        )}
      </article>
      <section className="nav">
        {nav("BACK", <Undo2 />)}
        {nav("HOME", <House />)}
        {nav("EXIT", <LogOut />)}
      </section>
      <footer>
        <div>
          <Key cmd="up" label="Volume up" disabled={!live} repeat>
            <Plus />
          </Key>
          <b>{s.volume ?? "VOL"}</b>
          <Key cmd="down" label="Volume down" disabled={!live} repeat>
            <Minus />
          </Key>
        </div>
        <aside>
          <Key cmd="mute" disabled={!live || s.volume == null}>
            {s.mute ? <VolumeX color="#a5ffcd" /> : <Volume2 />}
          </Key>
          {show(
            "Playback",
            <>
              <Play size={17} />
              <Pause size={17} />
            </>,
          )}
          {show("Keypad", <Hash />, ptr)}
        </aside>
        <div>
          <Key cmd="channelUp" disabled={!live} repeat>
            <ChevronUp />
          </Key>
          <b>CH</b>
          <Key cmd="channelDown" disabled={!live} repeat>
            <ChevronDown />
          </Key>
        </div>
      </footer>
      <dialog
        ref={dialog}
        onCancel={() => open("")}
        onClick={(e) => {
          if (e.target === dialog.current) open("");
        }}
      >
        <div className="sheet">
          <header>
            <strong>{sheet}</strong>
            <button aria-label="Dismiss" onClick={() => open("")}>
              <X />
            </button>
          </header>
          {sheet === "Televisions" && (
            <TVs
              devices={s.devices || []}
              id={s.id}
              found={found}
              manage={manage}
            />
          )}
          {live && (
            <>
              {sheet === "Power" && (
                <button
                  className="power"
                  onClick={() => {
                    send("off");
                    open("");
                  }}
                >
                  Turn off TV
                </button>
              )}
              {sheet === "Settings" && (
                <>
                  <Key cmd="settings">
                    <Settings />
                    All settings
                  </Key>
                  {nav(
                    "MENU",
                    <>
                      <SlidersHorizontal />
                      Quick settings
                    </>,
                  )}
                  <button
                    onClick={() => {
                      if (
                        window.confirm(
                          "Open the TV’s IN-START service menu?\n\nIf prompted, enter PIN 0413 on the TV.\n\nChanging service settings can damage your TV.",
                        )
                      ) {
                        send("serviceMenu");
                        open("");
                      }
                    }}
                  >
                    <Wrench />
                    Open service menu
                  </button>
                  <label>
                    Touch sensitivity · {gain}×
                    <input
                      type="range"
                      min="0.5"
                      max="5"
                      step="0.5"
                      value={gain}
                      onChange={(e) => {
                        localStorage.gain = e.target.value;
                        speed(+e.target.value);
                      }}
                    />
                  </label>
                  <label>
                    Motion sensitivity · {motionGain}
                    <input
                      type="range"
                      min="6"
                      max="64"
                      step="2"
                      value={motionGain}
                      onChange={(e) => {
                        localStorage.motionGain = e.target.value;
                        setMotionGain(+e.target.value);
                      }}
                    />
                  </label>
                  <label>
                    Motion smoothing · {smooth} ms
                    <input
                      type="range"
                      min="0"
                      max="80"
                      step="4"
                      value={smooth}
                      onChange={(e) => {
                        localStorage.motionSmooth = e.target.value;
                        setSmooth(+e.target.value);
                      }}
                    />
                  </label>
                </>
              )}
              {sheet === "Playback" && (
                <section>
                  <Key cmd="rewind">
                    <Rewind />
                  </Key>
                  <Key cmd="play">
                    <Play />
                  </Key>
                  <Key cmd="pause">
                    <Pause />
                  </Key>
                  <Key cmd="stop">
                    <Square />
                  </Key>
                  <Key cmd="fastForward">
                    <FastForward />
                  </Key>
                </section>
              )}
              {sheet === "Keypad" && (
                <>
                  <div className="numbers">
                    {"1234567890".split("").map((n) => (
                      <Key key={n} cmd={n}>
                        {n}
                      </Key>
                    ))}
                  </div>
                  <section>
                    {["RED", "GREEN", "YELLOW", "BLUE"].map((c, i) => (
                      <Key key={c} cmd={c}>
                        <i
                          style={{
                            background: [
                              "#fa6067",
                              "#68de9b",
                              "#ffda62",
                              "#589efe",
                            ][i],
                          }}
                        />
                      </Key>
                    ))}
                  </section>
                </>
              )}
              {sheet === "Keyboard" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (value) {
                      send("text", value);
                      edit("");
                    } else send("enter");
                  }}
                >
                  <input
                    autoFocus
                    maxLength={2048}
                    placeholder="Type or paste"
                    value={value}
                    onChange={(e) => edit(e.target.value)}
                  />
                  <section>
                    <button
                      type="button"
                      aria-label="Backspace"
                      onClick={() =>
                        value ? edit(value.slice(0, -1)) : send("delete")
                      }
                    >
                      <Delete />
                    </button>
                    <button aria-label="Send">
                      <Send />
                    </button>
                    <button
                      type="button"
                      aria-label="Enter"
                      onClick={() => send("enter")}
                    >
                      <CornerDownLeft />
                    </button>
                  </section>
                </form>
              )}
              {sheet === "Inputs" &&
                inputs.map((i) => (
                  <button
                    key={i.id}
                    onClick={() => {
                      send("input", i.id);
                      open("");
                    }}
                  >
                    {i.title} · {i.id}
                  </button>
                ))}
              {sheet === "Apps" && (
                <>
                  {active && s.close && (
                    <button onClick={() => send("close", s.app)}>
                      Close {active.title}
                    </button>
                  )}
                  {[...apps]
                    .sort((a, b) => +fav.includes(b.id) - +fav.includes(a.id))
                    .map((a) => (
                      <section key={a.id}>
                        <button
                          onClick={() => {
                            send("launch", a.id);
                            open("");
                          }}
                        >
                          {
                            <span>
                              {a.title[0]}
                              {a.icon && (
                                <img
                                  loading="lazy"
                                  width="30"
                                  src={a.icon}
                                  onError={(e) =>
                                    (e.currentTarget.hidden = true)
                                  }
                                />
                              )}
                            </span>
                          }
                          {a.title}
                        </button>
                        <button
                          aria-label={"Favorite " + a.title}
                          onClick={() => {
                            const f = fav.includes(a.id)
                              ? fav.filter((i) => i !== a.id)
                              : [...fav, a.id];
                            localStorage.setItem(
                              s.id === "default" ? "fav" : "fav." + s.id,
                              JSON.stringify(f),
                            );
                            star(f);
                          }}
                        >
                          <Star
                            fill={fav.includes(a.id) ? "#a5ffcd" : "none"}
                          />
                        </button>
                      </section>
                    ))}
                </>
              )}
            </>
          )}
          {!live && sheet !== "Televisions" && s.status}
          {error && <output>{error}</output>}
        </div>
      </dialog>
      {error && !sheet && <output>{error}</output>}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
