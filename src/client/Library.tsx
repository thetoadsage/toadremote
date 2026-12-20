import { useState } from "react";
import { Cable, Check, ChevronRight, Search, Star } from "lucide-react";
export type Item = {
  connected?: boolean;
  id: string;
  title: string;
  app?: string;
  icon?: string;
};
type Props = {
  apps: Item[];
  inputs: Item[];
  current: string;
  favorites: string[];
  onFavorite: (id: string) => void;
  pins: string[];
  slot?: number;
  onChoose: (cmd: string, id: string) => void;
};
function Badge({ item }: { item: Item }) {
  return (
    <span className="badge" aria-hidden="true">
      {item.title[0]}
      {item.icon && (
        <img
          loading="lazy"
          alt=""
          width="30"
          src={item.icon}
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
export function Library({
  apps,
  inputs,
  current,
  favorites,
  onFavorite,
  pins,
  slot,
  onChoose,
}: Props) {
  const [query, search] = useState("");
  const picking = slot !== undefined;
  const term = query.trim().toLowerCase();
  const matches = (i: Item) => i.title.toLowerCase().includes(term);
  const filtered = apps.filter(matches);
  const sources = inputs.filter(
    (i) =>
      matches(i) ||
      i.id
        .toLowerCase()
        .replaceAll("_", " ")
        .includes(term.replaceAll("_", " ")),
  );
  function row(i: Item, cmd: "input" | "launch") {
    const source = cmd === "input",
      key = cmd + ":" + i.id;
    const selected = picking
      ? pins[slot] === key
      : source
        ? !!i.app && current === i.app
        : current === i.id;
    const used = picking && !selected && pins.includes(key);
    const favorite = favorites.includes(i.id);
    const port = i.id.replace(/^HDMI_/, "HDMI ");
    return (
      <section key={key}>
        <button
          disabled={used}
          aria-current={selected || undefined}
          onClick={() => onChoose(cmd, i.id)}
        >
          {source ? <Cable /> : <Badge item={i} />}
          <div>
            {source && i.title === i.id ? port : i.title}
            {source && (
              <div className="detail">
                {i.title !== i.id && port}
                {i.connected != null && (
                  <>
                    {i.title !== i.id && " · "}
                    <em className={i.connected ? "linked" : ""}>
                      {i.connected ? "Connected" : "Disconnected"}
                    </em>
                  </>
                )}
              </div>
            )}
            {used && (
              <div className="detail">Shortcut {pins.indexOf(key) + 1}</div>
            )}
          </div>
          {selected && <Check className="selected" />}
        </button>
        {!source && !picking && (
          <button
            className="trailing"
            aria-label={"Favorite " + i.title}
            aria-pressed={favorite}
            onClick={() => onFavorite(i.id)}
          >
            <Star fill={favorite ? "currentColor" : "none"} />
          </button>
        )}
      </section>
    );
  }
  function group(name: string, list: Item[], cmd: "input" | "launch") {
    if (!list.length) return null;
    return (
      <div className="collection">
        {name && <h3>{name}</h3>}
        <div className="preferences">{list.map((i) => row(i, cmd))}</div>
      </div>
    );
  }
  return (
    <>
      {apps.length > 0 && (
        <label className="filter">
          <Search size={19} />
          <input
            type="search"
            aria-label={picking ? "Search apps and inputs" : "Search apps"}
            placeholder={picking ? "Search apps and inputs" : "Search apps"}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      {group(picking ? "Inputs" : "", sources, "input")}
      {group(
        "Favorites",
        filtered.filter((i) => favorites.includes(i.id)),
        "launch",
      )}
      {group(
        picking || favorites.length ? "Apps" : "",
        filtered.filter((i) => !favorites.includes(i.id)),
        "launch",
      )}
      {!filtered.length && !sources.length && (
        <div className="tvinfo" role="status">
          No matches. Try another name.
        </div>
      )}
    </>
  );
}
export function Slots({
  pins,
  apps,
  inputs,
  onEdit,
}: {
  pins: string[];
  apps: Item[];
  inputs: Item[];
  onEdit: (slot: number) => void;
}) {
  return (
    <div className="preferences">
      {[0, 1, 2, 3].map((n) => {
        const item =
          inputs.find((i) => "input:" + i.id === pins[n]) ||
          apps.find((i) => "launch:" + i.id === pins[n]);
        return (
          <button key={n} onClick={() => onEdit(n)}>
            <span className="badge" aria-label={"Shortcut " + (n + 1)}>
              {n + 1}
            </span>
            <div>
              {item?.title || (pins[n] ? "Unavailable" : "Not assigned")}
            </div>
            <ChevronRight className="next" />
          </button>
        );
      })}
    </div>
  );
}
