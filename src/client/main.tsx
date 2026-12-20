import { Library, Slots, type Item } from "./Library";
import { TVs } from "./TVs";
import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Info,
  Power,
  Keyboard,
  Grid2X2,
  Cable,
  Settings,
  Wrench,
  Tv,
  Smartphone,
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
  Timer,
  MonitorOff,
  Monitor,
  Zap,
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
  const [hint, showHint] = useState(!localStorage.padLearned);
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
        if (hint) {
          showHint(false);
          localStorage.padLearned = "1";
        }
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
      <div className="padguide">
        <Scan size={42} />
        {hint && (
          <div>
            Swipe to move · Tap to click
            <br />
            Scroll with two fingers
          </div>
        )}
      </div>
    </div>
  );
}
function SleepTime({ at }: { at: number }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 10000);
    return () => clearInterval(id);
  }, []);
  return <>Sleep in {Math.max(1, Math.ceil((at - now) / 60000))} min</>;
}
function VolumeSlider({ volume, limit }: { volume: number; limit: number }) {
  const [draft, change] = useState<number | null>(null);
  return (
    <form
      className="adjust"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft !== null) send("volume", draft);
        change(null);
      }}
    >
      <div className="tuning">
        <label>
          Volume <b>{draft ?? volume}</b>
          <input
            type="range"
            min="0"
            max={limit}
            value={draft ?? volume}
            onChange={(e) => change(+e.target.value)}
          />
        </label>
      </div>
      <button className="save" disabled={draft === null}>
        Set volume
      </button>
    </form>
  );
}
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
  const [slot, chooseSlot] = useState(0);
  const [shortcutOrigin, origin] = useState("Shortcuts");
  const [pins, pin] = useState<string[]>([]);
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
        if (m?.error || m?.notice) {
          warn(m.error || m.notice);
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
            pin(JSON.parse(localStorage.getItem("pins." + target) || "[]"));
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
    if (sheet) {
      dialog.current?.showModal();
      dialog.current?.scrollTo(0, 0);
    } else {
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
  useEffect(() => {
    if (live && (sheet === "TV information" || sheet === "Quick settings"))
      send("details");
  }, [live, sheet, s.id]);
  const apps: Item[] = s.apps || [],
    inputs: Item[] = s.inputs || [],
    input = inputs.find((i) => i.app && i.app === s.app),
    active = apps.find((i) => i.id === s.app);
  const pictureDetails = (
    <section aria-label="Picture settings" className="picture-settings">
      <h3>Picture</h3>
      {s.pictureRows?.length ? (
        <dl className="details">
          {s.pictureRows.map(
            ({ label, value }: { label: string; value: string }) => (
              <React.Fragment key={label}>
                <dt>{label}</dt>
                <dd>
                  {label === "Energy saving" && value === "off" ? "Off" : value}
                </dd>
              </React.Fragment>
            ),
          )}
        </dl>
      ) : (
        <div className="tvinfo">{s.picture || "Reading…"}</div>
      )}
    </section>
  );
  const dark = s.power === "Screen Off";
  const output =
    (
      {
        external_arc: "HDMI ARC",
        tv_speaker: "TV speakers",
        external_optical: "Optical",
        bt_soundbar: "Bluetooth",
      } as Record<string, string>
    )[s.output] ||
    s.output?.replaceAll("_", " ") ||
    "Audio";
  const choices = [
    ...inputs.map((i) => ({ ...i, cmd: "input" })),
    ...apps.map((i) => ({ ...i, cmd: "launch" })),
  ];
  const shortcuts = pins
    .map((key) => choices.find((i) => i.cmd + ":" + i.id === key))
    .map((i, index) =>
      i ? (
        <button
          key={pins[index]}
          disabled={!live}
          onClick={() => {
            send(i.cmd, i.id);
            open("");
          }}
        >
          <div>{i.title}</div>
        </button>
      ) : null,
    );
  function assign(index: number, key: string) {
    const next = Array.from({ length: 4 }, (_, i) => pins[i] || "");
    next[index] = key;
    localStorage.setItem("pins." + s.id, JSON.stringify(next));
    pin(next);
  }
  const parentSheet = ["TV information", "Quick settings"].includes(sheet)
    ? "TV settings"
    : sheet === "Pick shortcut"
      ? shortcutOrigin
      : sheet === "Sleep timer"
        ? "Power"
        : sheet === "Customize shortcuts"
          ? "ToadRemote settings"
          : sheet === "TV settings" || sheet === "ToadRemote settings"
            ? "Settings"
            : "";
  const show = (name: string, icon: React.ReactNode, ok = true) => (
    <button
      disabled={!live || !ok}
      aria-label={name}
      aria-haspopup="dialog"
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
  const title =
    sheet === "Pick shortcut"
      ? "Shortcut " + (slot + 1)
      : sheet === "Customize shortcuts"
        ? "Shortcuts"
        : sheet;
  function favorite(id: string) {
    const next = fav.includes(id) ? fav.filter((i) => i !== id) : [...fav, id];
    localStorage.setItem(
      s.id === "default" ? "fav" : "fav." + s.id,
      JSON.stringify(next),
    );
    star(next);
  }
  const pair = s.status === "Pair TV";
  return (
    <main onContextMenu={(e) => e.preventDefault()}>
      <header>
        <button
          className="quick"
          aria-label="Shortcuts"
          disabled={!live}
          onClick={() => open("Shortcuts")}
        >
          <img src="./192.png" alt="" width="42" />
          <Zap className="shortcut-mark" size={17} fill="currentColor" />
        </button>
        <button
          aria-label="Choose TV"
          aria-describedby="tv-title tv-state"
          aria-haspopup="dialog"
          className="tvname"
          onClick={() => open("Televisions")}
        >
          <strong id="tv-title">
            {s.devices?.find((d: any) => d.id === s.id)?.name || "Choose TV"}{" "}
            <ChevronDown size={16} />
          </strong>
          <small id="tv-state" aria-live="polite" className={live ? "on" : ""}>
            {live && dark ? (
              "Screen off"
            ) : live && s.sleepAt ? (
              <SleepTime at={s.sleepAt} />
            ) : live ? (
              [input?.title || active?.title || s.app || "Connected", input?.id]
                .filter(Boolean)
                .join(" · ")
            ) : (
              s.status || "Connecting"
            )}
          </small>
        </button>
        {live && dark && (
          <button className="restore" onClick={() => send("screenOn")}>
            Screen on
          </button>
        )}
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
      {live && shortcuts.some(Boolean) && (
        <section className="pins">{shortcuts}</section>
      )}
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
          <button
            className="level"
            aria-label="Volume"
            disabled={!live}
            onClick={() => open("Volume")}
          >
            {s.limit ? s.volume : s.output === "external_arc" ? "ARC" : "VOL"}
          </button>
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
              <ChevronUp className="more" size={13} />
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
        aria-label={title}
        onCancel={(event) => {
          event.preventDefault();
          open(parentSheet);
        }}
        onClick={(e) => {
          if (e.target === dialog.current) open("");
        }}
      >
        <div className="sheet">
          <header>
            {parentSheet && (
              <button
                className="back"
                aria-label="Back"
                onClick={() => open(parentSheet)}
              >
                <ChevronLeft />
              </button>
            )}
            <strong>{title}</strong>
            <button aria-label="Dismiss" onClick={() => open("")}>
              <X />
            </button>
          </header>
          {sheet === "Televisions" && (
            <TVs
              devices={s.devices || []}
              id={s.id}
              found={found}
              refresh={() => {
                manage("tv", s.id, ["refreshPairing"]);
                open("");
              }}
              manage={manage}
            />
          )}
          {live && (
            <>
              {(sheet === "Shortcuts" || sheet === "Customize shortcuts") && (
                <>
                  {shortcuts.some(Boolean) && (
                    <section className="pins">{shortcuts}</section>
                  )}
                  <Slots
                    apps={apps}
                    inputs={inputs}
                    pins={pins}
                    onEdit={(n) => {
                      chooseSlot(n);
                      origin(sheet);
                      open("Pick shortcut");
                    }}
                  />
                </>
              )}
              {["Apps", "Inputs", "Pick shortcut"].includes(sheet) && (
                <>
                  {sheet === "Pick shortcut" && pins[slot] && (
                    <button
                      className="remove"
                      onClick={() => {
                        assign(slot, "");
                        open(shortcutOrigin);
                      }}
                    >
                      Clear shortcut
                    </button>
                  )}
                  <Library
                    key={sheet}
                    apps={sheet === "Inputs" ? [] : apps}
                    inputs={sheet === "Apps" ? [] : inputs}
                    current={s.app}
                    pins={pins}
                    slot={sheet === "Pick shortcut" ? slot : undefined}
                    favorites={fav}
                    onFavorite={favorite}
                    onChoose={(cmd, id) => {
                      if (sheet === "Pick shortcut") {
                        assign(slot, cmd + ":" + id);
                        open(shortcutOrigin);
                      } else {
                        send(cmd, id);
                        open("");
                      }
                    }}
                  />
                  {sheet === "Apps" && active && s.close && (
                    <button
                      className="remove"
                      onClick={() => send("close", s.app)}
                    >
                      <X size={18} />
                      Close {active.title}
                    </button>
                  )}
                </>
              )}
              {sheet === "Volume" && (
                <>
                  <div className="tvinfo">{output}</div>
                  {s.limit > 0 && s.volume != null ? (
                    <VolumeSlider volume={s.volume} limit={s.limit} />
                  ) : (
                    <div className="detail">
                      Use + and −. The TV may not report the speaker volume.
                    </div>
                  )}
                  <section>
                    <Key cmd="down" label="Quieter" repeat>
                      <Minus />
                    </Key>
                    <Key cmd="mute">{s.mute ? "Unmute" : "Mute"}</Key>
                    <Key cmd="up" label="Louder" repeat>
                      <Plus />
                    </Key>
                  </section>
                </>
              )}
              {sheet === "Sleep timer" && (
                <>
                  {s.sleepAt > 0 && (
                    <div className="preferences countdown">
                      <strong>
                        <Timer size={20} />
                        <SleepTime at={s.sleepAt} />
                      </strong>
                      {s.sleepAt - Date.now() <= 165 * 60000 && (
                        <button onClick={() => send("extendSleep")}>
                          Add 15 minutes
                        </button>
                      )}
                      <button onClick={() => send("sleep", 0)}>
                        Cancel timer
                      </button>
                    </div>
                  )}
                  <div className="tvinfo">Turn off this TV after</div>
                  <div className="numbers durations">
                    {[15, 30, 45, 60, 90, 120].map((n) => (
                      <button
                        key={n}
                        aria-pressed={s.sleepMinutes === n}
                        onClick={() => {
                          send("sleep", n);
                          open("");
                        }}
                      >
                        {n} min
                      </button>
                    ))}
                  </div>
                  <form
                    className="adjust custom-time"
                    onSubmit={(e) => {
                      e.preventDefault();
                      send(
                        "sleep",
                        Number(new FormData(e.currentTarget).get("minutes")),
                      );
                      open("");
                    }}
                  >
                    <input
                      aria-label="Minutes"
                      name="minutes"
                      placeholder="1–180 minutes"
                      type="number"
                      min="1"
                      max="180"
                      required
                    />
                    <button className="save">Set timer</button>
                  </form>
                </>
              )}
              {sheet === "Power" && (
                <>
                  <div className="preferences">
                    <button
                      onClick={() => {
                        send(dark ? "screenOn" : "screenOff");
                        open("");
                      }}
                    >
                      {dark ? <Monitor /> : <MonitorOff />}
                      {dark ? "Turn on screen" : "Turn off screen only"}
                    </button>
                    <button onClick={() => open("Sleep timer")}>
                      <Timer />
                      {s.sleepAt ? <SleepTime at={s.sleepAt} /> : "Sleep timer"}
                      <ChevronRight />
                    </button>
                  </div>
                  <button
                    className="power"
                    onClick={() => {
                      send("off");
                      open("");
                    }}
                  >
                    <Power size={20} />
                    Turn off TV
                  </button>
                </>
              )}
              {sheet === "Settings" && (
                <div className="preferences">
                  <button onClick={() => open("TV settings")}>
                    <Tv />
                    TV settings
                    <ChevronRight />
                  </button>
                  <button onClick={() => open("ToadRemote settings")}>
                    <Smartphone />
                    ToadRemote settings
                    <ChevronRight />
                  </button>
                </div>
              )}
              {sheet === "TV information" && (
                <>
                  <dl className="details">
                    <dt>Model</dt>
                    <dd>{s.model || "Unavailable"}</dd>
                    {s.webOS && (
                      <>
                        <dt>webOS</dt>
                        <dd>{s.webOS}</dd>
                      </>
                    )}
                    <dt>Firmware</dt>
                    <dd>{s.firmware}</dd>
                    <dt>Power</dt>
                    <dd>{s.power || s.status}</dd>
                    <dt>Now showing</dt>
                    <dd>
                      {input?.title || active?.title || s.app || "Unavailable"}
                    </dd>
                    <dt>Sound output</dt>
                    <dd>{output}</dd>
                    {inputs.map((i) => (
                      <React.Fragment key={i.id}>
                        <dt>{i.title}</dt>
                        <dd>
                          {i.connected == null
                            ? "Unknown"
                            : i.connected
                              ? "Connected"
                              : "Disconnected"}
                        </dd>
                      </React.Fragment>
                    ))}
                  </dl>
                  {pictureDetails}
                  <p className="tvinfo">
                    For panel hours, check TV Information on the TV where
                    available.
                  </p>
                </>
              )}
              {sheet === "Quick settings" && (
                <>
                  {pictureDetails}
                  <div className="preferences">
                    <button
                      disabled={!ptr}
                      onClick={() => {
                        send("MENU");
                        open("");
                      }}
                    >
                      <SlidersHorizontal />
                      Adjust picture on TV
                    </button>
                    <Key
                      cmd={dark ? "screenOn" : "screenOff"}
                      label={dark ? "Screen on" : "Screen off"}
                    >
                      <Power />
                      {dark ? "Screen on" : "Screen off"}
                    </Key>
                  </div>
                  <div className="tvinfo">Sound output · {output}</div>
                  <div className="preferences">
                    {Object.entries({
                      tv_speaker: "TV speakers",
                      external_arc: "HDMI ARC",
                      external_optical: "Optical",
                    }).map(([id, name]) => (
                      <button
                        key={id}
                        aria-pressed={s.output === id}
                        onClick={() => send("soundOutput", id)}
                      >
                        <Volume2 />
                        {name}
                        {s.output === id && <span className="selected">✓</span>}
                      </button>
                    ))}
                    <Key cmd="mute" label={s.mute ? "Unmute" : "Mute"}>
                      <Volume2 />
                      {s.mute ? "Unmute" : "Mute"}
                    </Key>
                  </div>
                </>
              )}
              {sheet === "TV settings" && (
                <>
                  <div className="tvinfo">
                    {s.model || "LG TV"} · {output}
                  </div>
                  <div className="preferences">
                    <Key cmd="settings" label="All settings">
                      <Settings />
                      All settings
                    </Key>
                    <button onClick={() => open("Quick settings")}>
                      <SlidersHorizontal />
                      Quick settings
                      <ChevronRight />
                    </button>
                    <button onClick={() => open("TV information")}>
                      <Info />
                      TV information
                      <ChevronRight />
                    </button>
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
                  </div>
                </>
              )}
              {sheet === "ToadRemote settings" && (
                <>
                  <div className="preferences">
                    <button onClick={() => open("Customize shortcuts")}>
                      <Grid2X2 />
                      Customize shortcuts
                      <ChevronRight />
                    </button>
                  </div>
                  <div className="tuning">
                    <label>
                      Touch sensitivity <b>{gain}×</b>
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
                      Motion sensitivity <b>{motionGain}</b>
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
                      Motion smoothing <b>{smooth} ms</b>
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
                  </div>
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
                  <Key cmd="fastForward" label="Fast forward">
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
                  className="keyboard-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (value) {
                      send("text", value);
                      edit("");
                    } else send("enter");
                  }}
                >
                  <input
                    aria-label="Type or paste"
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
                    <button className="save" aria-label="Send">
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
