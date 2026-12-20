import { useEffect, useRef, useState } from "react";
import { Crosshair, Pause } from "lucide-react";

type Sensor = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<string>;
};
type Props = {
  send: (...msg: unknown[]) => void;
  active: boolean;
  gain: number;
  smooth: number;
};
export function Motion({ send, active, gain, smooth }: Props) {
  const [status, set] = useState("Starting motion…");
  const [held, hold] = useState(false);
  const touch = useRef<{
    id: number;
    y: number;
    x: number;
    time: number;
    drag: boolean;
  } | null>(null);
  useEffect(() => {
    if (!active) return;
    let last = 0,
      dx = 0,
      dy = 0,
      vx = 0,
      vy = 0,
      ready = false,
      skip = 0,
      frame = 0;
    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    function reset() {
      last = dx = dy = vx = vy = 0;
      cancelAnimationFrame(frame);
      frame = 0;
      skip = performance.now() + 200;
      touch.current = null;
      hold(false);
    }
    function flush() {
      frame = 0;
      if (touch.current || document.hidden) {
        dx = dy = 0;
        return;
      }
      const x = Math.round(dx),
        y = Math.round(dy);
      dx -= x;
      dy -= y;
      if (x || y)
        send(
          "move",
          Math.max(-120, Math.min(120, x)),
          Math.max(-120, Math.min(120, y)),
        );
    }
    function sample(e: DeviceMotionEvent) {
      const r = e.rotationRate;
      if (
        !r ||
        typeof r.alpha !== "number" ||
        typeof r.beta !== "number" ||
        typeof r.gamma !== "number" ||
        ![r.alpha, r.beta, r.gamma].every(Number.isFinite)
      )
        return;
      if (!ready) {
        ready = true;
        set("");
      }
      const now = performance.now(),
        dt = now - last;
      last = now;
      if (
        document.hidden ||
        touch.current ||
        now < skip ||
        dt > 100 ||
        dt <= 0
      ) {
        vx = vy = 0;
        return;
      }
      // WebKit on iOS passes Core Motion x,y,z in alpha,beta,gamma order.
      const [x, y, z] = ios
        ? [r.alpha, r.beta, r.gamma]
        : [r.beta, r.gamma, r.alpha];
      const angle =
        ((screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI) /
        180;
      const c = Math.cos(angle),
        s = Math.sin(angle);
      const pitch = x * c + y * s;
      const g = e.accelerationIncludingGravity;
      // Blend screen-normal and upright yaw as the top edge tilts up.
      const tilt = Math.atan2(
        Math.abs((g?.y || 0) * c - (g?.x || 0) * s),
        Math.abs(g?.z || 0),
      );
      const yaw = z * Math.cos(tilt) + (y * c - x * s) * Math.sin(tilt);
      const filter = 1 - Math.exp(-dt / Math.max(1, smooth));
      const dead = (v: number) =>
        Math.sign(v) * Math.max(0, Math.abs(v) - 0.85);
      vx += filter * (dead(-yaw) - vx);
      vy += filter * (dead(-pitch) - vy);
      dx += (vx * gain * dt) / 1000;
      dy += (vy * gain * dt) / 1000;
      if (!frame) frame = requestAnimationFrame(flush);
    }
    reset();
    const timeout = setTimeout(() => {
      if (!ready)
        set("No motion data. Check Safari permissions or use Touchpad.");
    }, 3200);
    window.addEventListener("devicemotion", sample);
    window.addEventListener("resize", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      window.removeEventListener("devicemotion", sample);
      window.removeEventListener("resize", reset);
      document.removeEventListener("visibilitychange", reset);
      touch.current = null;
    };
  }, [active, gain, smooth, send]);
  return (
    <button
      className="motion"
      aria-label="Motion pointer"
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        touch.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          time: performance.now(),
          drag: false,
        };
        hold(true);
      }}
      onPointerMove={(e) => {
        const t = touch.current;
        if (!t || t.id !== e.pointerId) return;
        const delta = e.clientY - t.y;
        if (Math.abs(delta) >= 12) {
          t.drag = true;
          t.y = e.clientY;
          send("scroll", 0, -Math.sign(delta));
        }
        if (Math.abs(e.clientX - t.x) > 12) t.drag = true;
      }}
      onPointerUp={(e) => {
        const t = touch.current;
        if (!t || t.id !== e.pointerId) return;
        if (!t.drag && performance.now() - t.time < 300) send("click");
        touch.current = null;
        hold(false);
      }}
      onLostPointerCapture={() => {
        touch.current = null;
        hold(false);
      }}
      onClick={(e) => {
        if (!e.detail) send("click");
      }}
    >
      {held ? <Pause size={42} /> : <Crosshair size={48} />}
      <strong>{held ? "Paused" : status || "Tap to click"}</strong>
      {!status && (
        <span>
          {held ? "Release to resume" : "Hold to pause · Swipe to scroll"}
        </span>
      )}
    </button>
  );
}

export async function requestMotion() {
  const api = window.DeviceMotionEvent as Sensor | undefined;
  if (!api) throw Error("Motion unavailable on this device");
  if (api.requestPermission && (await api.requestPermission()) !== "granted")
    throw Error("Motion blocked. Allow motion access in Safari.");
}
