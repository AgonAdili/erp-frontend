/** The permission picker (v1 accounts.widgets.GrantedPermissionsWidget): one row per part of the app, one box per right
 * (view / add / edit / delete), grouped by module, with "nothing / view only / everything" per module and a search.
 * For a role it edits the role's codes. For a user it shows the codes of the user's roles and edits what is added to
 * them or taken away from them, marking each box with where it comes from. Read-only, it lists what is held. */
import { useMemo, useState } from "react";

import { Check, ChevronDown, ChevronRight, Search } from "@/components/icons";
import { Button } from "@/components/ui";
import { tr } from "@/i18n";
import {
  cellState, effective, filterRegistry, setLevel, toggle,
  type CellState, type Level, type Override, type Registry, type RegistryModule,
} from "@/lib/permissions";

const NONE: ReadonlySet<string> = new Set();

function why(state: CellState, roles: string[] | undefined): string | undefined {
  if (state === "role") return roles?.length ? tr("Од улогата: {0}", roles.join(", ")) : tr("Од улогите");
  if (state === "added") return tr("Дополнително дадено на корисникот");
  if (state === "removed") return tr("Одземено од корисникот (улогата го дава)");
  return undefined;
}

export function PermissionMatrix({ registry, value, onChange, base = NONE, sources, exclude = NONE, readOnly, user }: {
  registry: Registry;
  /** A role: `granted` is the role. A user: the extra and the removed codes. */
  value: Override;
  onChange?: (next: Override) => void;
  /** A user's codes from their roles. */
  base?: ReadonlySet<string>;
  /** Code → names of the roles that give it (shown on the box). */
  sources?: Record<string, string[]>;
  /** Codes this matrix does not show (they have their own switch). */
  exclude?: ReadonlySet<string>;
  readOnly?: boolean;
  /** A user's matrix: boxes say where a right comes from. */
  user?: boolean;
}) {
  const [search, setSearch] = useState("");
  const held = useMemo(() => effective(base, value), [base, value]);
  const modules = useMemo<RegistryModule[]>(() => registry.modules
    .map((m) => ({ ...m, resources: m.resources
      .map((r) => ({ ...r, actions: r.actions.filter((a) => !exclude.has(a.code)) }))
      .filter((r) => r.actions.length > 0) }))
    .filter((m) => m.resources.length > 0), [registry, exclude]);
  const touched = (m: RegistryModule) => m.resources.some((r) => r.actions.some((a) => held.has(a.code) || value.denied.includes(a.code)));
  // read-only, only the modules with something held (or taken away) are listed
  const listed = readOnly ? modules.filter(touched) : modules;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(listed.filter(touched).map((m) => m.module)));
  const shown = filterRegistry(listed, search);
  const searching = search.trim() !== "";
  const count = (ms: RegistryModule[]) => ms.reduce((n, m) => n + m.resources.reduce((k, r) => k + r.actions.length, 0), 0);
  const countHeld = (ms: RegistryModule[]) =>
    ms.reduce((n, m) => n + m.resources.reduce((k, r) => k + r.actions.filter((a) => held.has(a.code)).length, 0), 0);
  const flip = (key: string) => setOpen((s) => {
    const next = new Set(s);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const level = (m: RegistryModule, l: Level) => onChange?.(setLevel(base, value, m.resources, l, exclude));
  const LEVELS: [Level, string][] = [["none", tr("Ништо")], ["view", tr("Само преглед")], ["full", tr("Сè")]];

  if (readOnly && listed.length === 0) {
    return <p className="muted pm-empty">{tr("Нема доделени дозволи.")}</p>;
  }
  return (
    <div className="pm">
      <div className="pm-toolbar">
        <label className="pm-search">
          <Search />
          <input className="form-control" type="search" value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={tr("Барај модул или дел од апликацијата…")} aria-label={tr("Барај модул или дел од апликацијата")} />
        </label>
        <Button size="sm" onClick={() => setOpen(new Set(listed.map((m) => m.module)))}>{tr("Отвори ги сите")}</Button>
        <Button size="sm" onClick={() => setOpen(new Set())}>{tr("Затвори ги сите")}</Button>
        <span className="spacer" />
        <span className="muted" aria-live="polite">{tr("{0} од {1} дозволи", countHeld(modules), count(modules))}</span>
      </div>
      {user ? (
        <p className="pm-legend muted">
          <span><span className="pm-swatch pm-role" aria-hidden />{tr("од улога")}</span>
          <span><span className="pm-swatch pm-added" aria-hidden>+</span>{tr("дополнително дадено")}</span>
          <span><span className="pm-swatch pm-removed" aria-hidden>−</span>{tr("одземено")}</span>
        </p>
      ) : null}
      {shown.length === 0 ? <p className="muted pm-empty">{tr("Ништо не одговара на пребарувањето.")}</p> : null}
      {shown.map((m) => {
        const isOpen = searching || open.has(m.module);
        const panel = `pm-${m.module}`;
        return (
          <section key={m.module} className="pm-module">
            <div className="pm-head">
              <button type="button" className="pm-toggle" aria-expanded={isOpen} aria-controls={panel} onClick={() => flip(m.module)}>
                {isOpen ? <ChevronDown /> : <ChevronRight />}
                <span className="pm-title">{m.label}</span>
                <span className="pm-count">{tr("{0} од {1}", countHeld([m]), count([m]))}</span>
              </button>
              {readOnly ? null : (
                <div className="pm-levels" role="group" aria-label={tr("Брзо за {0}", m.label)}>
                  {LEVELS.map(([l, text]) => <Button key={l} size="sm" variant="ghost" onClick={() => level(m, l)}>{text}</Button>)}
                </div>
              )}
            </div>
            {isOpen ? (
              <div className="table-wrap" id={panel}>
                <table className="table ea-table compact pm-table">
                  <thead>
                    <tr>
                      <th scope="col">{tr("Дел од апликацијата")}</th>
                      {registry.actions.map((a) => <th key={a.action} scope="col" className="pm-col">{a.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {m.resources.map((r) => (
                      <tr key={r.resource}>
                        <th scope="row" className="pm-res">{r.label}</th>
                        {registry.actions.map((col) => {
                          const a = r.actions.find((x) => x.action === col.action);
                          if (!a) return <td key={col.action} className="pm-cell pm-na"><span aria-hidden>·</span></td>;
                          const state = cellState(base, value, a.code);
                          const on = held.has(a.code);
                          const note = user ? why(state, sources?.[a.code]) : undefined;
                          const label = `${m.label} · ${r.label} · ${a.label}${note ? ` (${note})` : ""}`;
                          return (
                            <td key={col.action} className={`pm-cell pm-${state}`} title={note}>
                              {readOnly
                                ? (on ? <Check aria-label={label} /> : <span className="sr-only">{label}</span>)
                                : <input type="checkbox" checked={on} aria-label={label}
                                    onChange={(e) => onChange?.(toggle(base, value, r, a.action, e.target.checked))} />}
                              {user && state === "added" ? <span className="pm-mark" aria-hidden>+</span> : null}
                              {user && state === "removed" ? <span className="pm-mark" aria-hidden>−</span> : null}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
