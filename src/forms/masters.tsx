/** Master-data forms as the reference app fills them in: a partner's primary role among its roles and categories
 * only of the families its roles unlock; a user's password repeated correctly and a note on the administrator tier;
 * a project placed on a map. */
import { tr } from "@/i18n";

import { idOf, type FormBehaviour, type FormContext, type Values } from "./behaviour";
import { MapPicker } from "./MapPicker";

interface Rules { categories: Record<string, { id: number; code: string }[]>; role_families: Record<string, string[]> }
interface Roles { results: { id: number; code: string }[] }

const ids = (v: unknown): number[] => (Array.isArray(v) ? v.map(idOf).filter((x): x is number => x !== null) : []);

/** Families the chosen roles unlock (partners.constants.ROLE_UNLOCKS_FAMILY). */
function families(v: Values, ctx: FormContext): string[] | undefined {
  const rules = ctx.data.rules as Rules | undefined;
  const roles = ctx.data.roles as Roles | undefined;
  if (!rules || !roles) return undefined;
  const codes = new Set(roles.results.filter((r) => ids(v.roles).includes(r.id)).map((r) => r.code));
  return Object.entries(rules.role_families).filter(([, unlockers]) => unlockers.some((c) => codes.has(c))).map(([f]) => f);
}

const partner: FormBehaviour = {
  lookups: [
    { name: "rules", url: () => "/partners/partners/category-rules/" },
    { name: "roles", url: () => "/partners/business-roles/", query: () => ({ page_size: 200 }) },
  ],
  derive: (v, changed, ctx) => {
    if (!changed.includes("roles")) return undefined;
    const chosen = ids(v.roles);
    const out: Values = {};
    // the primary role is one of the roles (the only one when there is one)
    if (chosen.length === 1) out.primary_role = chosen[0];
    else if (idOf(v.primary_role) !== null && !chosen.includes(idOf(v.primary_role)!)) out.primary_role = null;
    // categories of families no role unlocks any more are dropped
    const fams = families(v, ctx);
    const rules = ctx.data.rules as Rules | undefined;
    if (fams && rules) {
      const allowed = new Set(fams.flatMap((f) => (rules.categories[f] ?? []).map((c) => c.id)));
      const kept = ids(v.categories).filter((c) => allowed.has(c));
      if (kept.length !== ids(v.categories).length) out.categories = kept;
    }
    return out;
  },
  filters: (name, v, ctx) => {
    if (name !== "categories") return undefined;
    const fams = families(v, ctx);
    return fams?.length ? { family__in: fams.join(",") } : undefined;
  },
  // no role unlocks a category family yet: nothing to choose (reference "no-fam" note)
  disabled: (name, v, ctx) => name === "categories" && families(v, ctx)?.length === 0,
  hints: (v) => {
    const p = idOf(v.primary_role);
    return p !== null && !ids(v.roles).includes(p)
      ? { primary_role: { tone: "danger", block: true, text: tr("Примарната улога мора да биде една од избраните улоги.") } } : {};
  },
  help: { categories: tr("Се нудат категориите на семејствата што ги отклучуваат избраните улоги.") },
};

const user: FormBehaviour = {
  hints: (v) => ({
    password2: v.password2 && v.password1 !== v.password2
      ? { tone: "danger", block: true, text: tr("Лозинките не се совпаѓаат.") }
      : v.password2 ? { tone: "info", text: tr("Лозинките се совпаѓаат.") } : undefined,
    tier: v.tier === "ADMIN" ? { tone: "warning", text: tr("Администраторот ги гледа и менува сите модули и компании.") } : undefined,
  }),
};

const project: FormBehaviour = {
  panels: [{
    render: (v, ctx) => (
      <MapPicker lat={v.gps_lat} lng={v.gps_lng} onPick={(la, lo, place) =>
        ctx.set?.({ gps_lat: la.toFixed(6), gps_lng: lo.toFixed(6), ...(place && !v.location ? { location: place } : {}) })} />
    ),
  }],
};

export const MASTER_FORMS: Record<string, FormBehaviour> = {
  "partners.partners": partner,
  "accounts.users": user,
  "master_data.projects": project,
};
