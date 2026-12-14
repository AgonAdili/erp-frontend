/** The permission matrix's rules, apart from its screen: a role holds a set of codes; a user holds the codes of their
 * roles, plus extra ones, minus removed ones (the server's effective codes: roles ∪ granted − denied). Ticking a box
 * means "has this permission"; the smallest change to the extra / removed lists that gives it is recorded. Adding,
 * editing or deleting a resource's records needs its list (view comes along); taking the view away takes the rest. */

export interface RegistryAction { action: string; code: string; label: string }
export interface RegistryResource { resource: string; label: string; actions: RegistryAction[] }
export interface RegistryModule { module: string; label: string; resources: RegistryResource[] }
export interface Registry { actions: { action: string; label: string }[]; modules: RegistryModule[] }

/** Extra (granted) and removed (denied) codes of a user; for a role, `granted` is the role and `denied` stays empty. */
export interface Override { granted: string[]; denied: string[] }

export type CellState = "role" | "added" | "removed" | "off";

/** The department scope has its own switch on the user's form (see_all_departments). */
export const DEPARTMENT_SCOPE = "scope.all_departments.view";

const sorted = (s: Set<string>) => [...s].sort();

export function effective(base: ReadonlySet<string>, o: Override): Set<string> {
  const out = new Set(base);
  o.granted.forEach((c) => out.add(c));
  o.denied.forEach((c) => out.delete(c));
  return out;
}

export function codesOf(res: RegistryResource): string[] {
  return res.actions.map((a) => a.code);
}

function viewCode(res: RegistryResource): string | undefined {
  return res.actions.find((a) => a.action === "view")?.code;
}

/** Turn codes on or off with the least change to the override. */
export function setCodes(base: ReadonlySet<string>, o: Override, codes: string[], on: boolean): Override {
  const granted = new Set(o.granted);
  const denied = new Set(o.denied);
  for (const c of codes) {
    if (on) {
      denied.delete(c);
      if (!base.has(c)) granted.add(c);
    } else {
      granted.delete(c);
      if (base.has(c)) denied.add(c);
    }
  }
  return { granted: sorted(granted), denied: sorted(denied) };
}

/** One box ticked or cleared, with the view rule. */
export function toggle(base: ReadonlySet<string>, o: Override, res: RegistryResource, action: string, on: boolean): Override {
  const code = res.actions.find((a) => a.action === action)?.code;
  if (!code) return o;
  const view = viewCode(res);
  if (on) return setCodes(base, o, view && view !== code ? [code, view] : [code], true);
  return setCodes(base, o, action === "view" ? codesOf(res) : [code], false);
}

export type Level = "none" | "view" | "full";

/** A module (or any set of resources) at once: nothing, only its lists, or everything. */
export function setLevel(base: ReadonlySet<string>, o: Override, resources: RegistryResource[], level: Level,
  exclude: ReadonlySet<string> = new Set()): Override {
  const keep = (c: string) => !exclude.has(c);
  const all = resources.flatMap(codesOf).filter(keep);
  if (level === "none") return setCodes(base, o, all, false);
  if (level === "full") return setCodes(base, o, all, true);
  const views = resources.map(viewCode).filter((c): c is string => Boolean(c) && keep(c!));
  const rest = all.filter((c) => !views.includes(c));
  return setCodes(base, setCodes(base, o, rest, false), views, true);
}

/** What is sent: extra codes the roles do not give already, removals of codes the roles do give. */
export function prune(base: ReadonlySet<string>, o: Override): Override {
  return {
    granted: o.granted.filter((c) => !base.has(c)).sort(),
    denied: o.denied.filter((c) => base.has(c)).sort(),
  };
}

export function cellState(base: ReadonlySet<string>, o: Override, code: string): CellState {
  if (o.denied.includes(code)) return base.has(code) ? "removed" : "off";
  if (base.has(code)) return "role";
  return o.granted.includes(code) ? "added" : "off";
}

/** The codes of the chosen roles. */
export function roleCodes(roles: { id: number; granted?: string[] }[], chosen: number[]): Set<string> {
  const ids = new Set(chosen);
  const out = new Set<string>();
  roles.filter((r) => ids.has(r.id)).forEach((r) => (r.granted ?? []).forEach((c) => out.add(c)));
  return out;
}

/** Resources whose label, or whose module's label, contains the search text (case and accents as typed). */
export function filterRegistry(modules: RegistryModule[], search: string): RegistryModule[] {
  const q = search.trim().toLocaleLowerCase();
  if (!q) return modules;
  return modules
    .map((m) => (m.label.toLocaleLowerCase().includes(q) ? m
      : { ...m, resources: m.resources.filter((r) => r.label.toLocaleLowerCase().includes(q) || r.resource.includes(q)) }))
    .filter((m) => m.resources.length > 0);
}
