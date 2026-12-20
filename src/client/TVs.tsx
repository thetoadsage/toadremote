import { useEffect, useState } from "react";
import { Check, Pencil, Plus, Tv, Trash2 } from "lucide-react";
type TV = { id: string; name: string; ip: string; mac: string; status: string };
type Address = Pick<TV, "ip" | "mac">;
export function TVs({
  devices,
  id,
  found,
  refresh,
  manage,
}: {
  devices: TV[];
  id: string;
  found: Address[];
  refresh: () => void;
  manage: (...args: unknown[]) => void;
}) {
  const [form, set] = useState<Partial<TV> | null>(null);
  const [confirm, ask] = useState<"remove" | "refresh" | null>(null);
  useEffect(() => {
    manage("discover");
    const timer = setInterval(() => manage("discover"), 5000);
    return () => clearInterval(timer);
  }, [manage]);
  const nearby = found.filter((a) => !devices.some((d) => a.ip === d.ip));
  if (form)
    return (
      <form
        className="tvform"
        onSubmit={(e) => {
          e.preventDefault();
          if (!confirm) manage(form.id ? "edit" : "add", form);
        }}
      >
        {confirm === "refresh" ? (
          <>
            <strong>Refresh pairing for {form.name}?</strong>
            <p>
              Approve the request on your TV to renew all remote permissions.
              Controls will pause for everyone using this TV. Your saved
              settings will stay in place.
            </p>
            <button type="button" className="save" onClick={refresh}>
              Refresh pairing
            </button>
          </>
        ) : confirm ? (
          <>
            <strong>Remove {form.name}?</strong>
            <p>This forgets the pairing for everyone using ToadRemote.</p>
            <button
              className="power"
              type="button"
              onClick={() => manage("remove", form.id)}
            >
              Remove TV
            </button>
          </>
        ) : (
          <>
            <label>
              TV name
              <input
                required
                autoFocus
                maxLength={36}
                placeholder="Living room"
                value={form.name || ""}
                onChange={(e) => set({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              IP address
              <input
                required
                disabled={!!form.id}
                placeholder="192.168.1.20"
                value={form.ip || ""}
                onChange={(e) => set({ ...form, ip: e.target.value.trim() })}
              />
            </label>
            <label>
              MAC address · optional for Wake-on-LAN
              <input
                autoCorrect="off"
                placeholder="00:11:22:33:44:55"
                value={form.mac || ""}
                onChange={(e) => set({ ...form, mac: e.target.value })}
              />
            </label>
            <button className="save">
              {form.id ? "Save changes" : "Add TV"}
            </button>
            {form.id === id &&
              devices.some((d) => d.id === id && d.status === "Connected") && (
                <button type="button" onClick={() => ask("refresh")}>
                  Refresh pairing
                </button>
              )}
            {form.id && (
              <button
                type="button"
                className="power"
                onClick={() => ask("remove")}
              >
                <Trash2 size={18} />
                Remove TV
              </button>
            )}
          </>
        )}
        <button
          type="button"
          onClick={() => {
            if (confirm) ask(null);
            else set(null);
          }}
        >
          Cancel
        </button>
      </form>
    );
  return (
    <>
      {!!devices.length && (
        <div className="preferences">
          {devices.map((d) => (
            <section key={d.id} className="tvrow">
              <button
                aria-current={d.id === id || undefined}
                onClick={() => manage("select", d.id)}
              >
                <Tv />
                <div>
                  {d.name}
                  <small className={d.status === "Connected" ? "on" : ""}>
                    {d.status} · {d.ip}
                  </small>
                </div>
                {d.id === id && <Check color="#a5ffcd" />}
              </button>
              <button
                className="trailing"
                aria-label={"Edit " + d.name}
                onClick={() => set(d)}
              >
                <Pencil size={18} />
              </button>
            </section>
          ))}
        </div>
      )}
      {nearby.length > 0 && <h3>Nearby</h3>}
      <div className="preferences">
        {nearby.map((d) => (
          <button key={d.ip} onClick={() => set(d)}>
            <Plus />
            LG TV · {d.ip}
          </button>
        ))}
        <button onClick={() => set({})}>
          <Plus />
          Add TV manually
        </button>
      </div>
    </>
  );
}
