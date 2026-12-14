/** Master-data forms as the reference app fills them in: a partner's primary role among its roles and categories
 * only of the families its roles unlock; a user in three parts (account, access and roles, privileges: v1 user_form)
 * with the password repeated correctly; a role with its permissions picked in a matrix; a project placed on a map. */
import { tr } from "@/i18n";

import { idOf, type FormBehaviour, type FormContext, type Values } from "./behaviour";
import { MapPicker } from "./MapPicker";
import { RoleGrantedField, UserPrivilegesField } from "./privileges";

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

/** The interface languages (each in its own language). */
const LANGUAGES = [{ value: "mk", label: "Македонски" }, { value: "en", label: "English" }, { value: "sq", label: "Shqip" }];
const OVERRIDES = new Set(["override_granted", "override_denied"]);

const user: FormBehaviour = {
  sections: [
    { title: tr("Корисничка сметка"), fields: ["username", "first_name", "last_name", "email", "language", "is_active", "password1", "password2"] },
    { title: tr("Пристап и улоги"), fields: ["tier", "roles", "department", "employee", "see_all_departments"],
      note: tr("Улогите даваат пакети дозволи; компаниите и нивото на доверливост се доделуваат на страницата на корисникот, во „Пристап до правни лица“.") },
    { title: tr("Улоги во одобрувањата"), fields: ["procurement_role", "daily_work_role"],
      note: tr("Кој одобрува барања за набавка и работни налози; ги доделува само администратор.") },
    { title: tr("Привилегии"), fields: ["override_granted", "override_denied"],
      note: tr("Дозволи на овој корисник надвор од улогите: штиклирајте за да дадете, одштиклирајте за да одземете.") },
  ],
  widths: {
    username: "w-4", first_name: "w-4", last_name: "w-4", email: "w-6", language: "w-3", is_active: "w-3",
    password1: "w-6", password2: "w-6", tier: "w-4", roles: "w-8", department: "w-6", employee: "w-6",
    see_all_departments: "w-12", procurement_role: "w-6", daily_work_role: "w-6",
  },
  hidden: (name) => OVERRIDES.has(name),
  choices: (name) => (name === "language" ? LANGUAGES : undefined),
  hints: (v) => ({
    password2: v.password2 && v.password1 !== v.password2
      ? { tone: "danger", block: true, text: tr("Лозинките не се совпаѓаат.") }
      : v.password2 ? { tone: "info", text: tr("Лозинките се совпаѓаат.") } : undefined,
    tier: v.tier === "ADMIN" ? { tone: "warning", text: tr("Администраторот ги гледа и менува сите модули и компании.") } : undefined,
  }),
  panels: [{
    after: tr("Привилегии"),
    render: (v, ctx) => <UserPrivilegesField values={v} onChange={(patch) => ctx.set?.(patch)} />,
  }],
};

const role: FormBehaviour = {
  sections: [
    { title: tr("Улога"), fields: ["name", "description"] },
    { title: tr("Дозволи"), fields: ["granted"],
      note: tr("Додавањето, измената и бришењето ги вклучуваат и прегледот; без преглед делот не е достапен.") },
  ],
  widths: { name: "w-4", description: "w-8" },
  hidden: (name) => name === "granted",
  panels: [{
    after: tr("Дозволи"),
    render: (v, ctx) => <RoleGrantedField value={v.granted} onChange={(granted) => ctx.set?.({ granted })} />,
  }],
};

const project: FormBehaviour = {
  // by topic, every row full: the project; who takes part (partner beside the name as written); the contract and its
  // money; the dates and the annex; the signed documents; the place with its map
  sections: [
    { title: tr("Проект"), fields: ["name", "project_code", "status", "role", "cost_center", "cost_center_code", "legal_entity"] },
    { title: tr("Учесници"), fields: ["customer", "investor", "main_contractor_partner", "main_contractor", "supervisor_partner",
      "supervisor_name", "supervisor_company"] },
    { title: tr("Договор"), fields: ["contract_number", "contract_signed_date", "contract_value", "client_contract_number",
      "client_contract_date", "bank", "retention_type", "retention_percentage"] },
    { title: tr("Рокови и анекс"), fields: ["start_date", "contract_deadline", "finish_date", "annex_value", "annex_deadline"] },
    { title: tr("Документи"), fields: ["contract", "annex_contract"] },
    { title: tr("Локација"), fields: ["location", "gps_lat", "gps_lng"] },
  ],
  widths: {
    name: "w-6", project_code: "w-3", status: "w-3", role: "w-4", cost_center: "w-4", cost_center_code: "w-4",
    customer: "w-6", investor: "w-6", main_contractor_partner: "w-6", main_contractor: "w-6",
    supervisor_partner: "w-4", supervisor_name: "w-4", supervisor_company: "w-4",
    contract_number: "w-4", contract_signed_date: "w-4", contract_value: "w-4",
    client_contract_number: "w-4", client_contract_date: "w-4", bank: "w-4", retention_type: "w-6", retention_percentage: "w-6",
    start_date: "w-4", contract_deadline: "w-4", finish_date: "w-4", annex_value: "w-6", annex_deadline: "w-6",
    contract: "w-6", annex_contract: "w-6", location: "w-6", gps_lat: "w-3", gps_lng: "w-3",
  },
  detailBySections: true,
  // the company shows on the record's page (the form hides it with one company): the second row takes four
  detailWidths: { role: "w-3", cost_center: "w-3", cost_center_code: "w-3", legal_entity: "w-3" },
  panels: [{
    after: tr("Локација"),
    render: (v, ctx) => (
      <MapPicker lat={v.gps_lat} lng={v.gps_lng} onPick={(la, lo, place) =>
        ctx.set?.({ gps_lat: la.toFixed(6), gps_lng: lo.toFixed(6), ...(place && !v.location ? { location: place } : {}) })} />
    ),
  }],
};

/** An item (ident) in halves like the employee: its name beside its code, its kind beside its category, the active
 * switch across; the units of measure in one row (the unit, the second unit and how many of it make one); the
 * warehouse beside the reorder level; the accounting codes in pairs (the PANTHEON tax bracket beside the VAT code), the
 * PANTHEON account beside the sales price, the last purchase price after them. */
const item: FormBehaviour = {
  sections: [
    { title: tr("Артикл"), fields: ["name", "code", "item_type", "category", "is_active"] },
    { title: tr("Единица мерка"), fields: ["unit", "unit2", "unit2_factor"] },
    { title: tr("Залиха"), fields: ["warehouse", "reorder_level"] },
    { title: tr("Сметководство"), fields: ["item_group", "classification", "tax_bracket", "vat_code", "depreciation_group",
      "gl_account_code", "sales_price", "legacy_buy_price"] },
  ],
  widths: { is_active: "w-12", unit: "w-4", unit2: "w-4", unit2_factor: "w-4" },
};

/** A warehouse in halves like the employee: its name beside its code, where it is beside the project it serves, the
 * active switch across. */
const warehouse: FormBehaviour = {
  sections: [{ title: tr("Магацин"), fields: ["name", "code", "location", "project", "is_active", "legal_entity"] }],
  widths: { is_active: "w-12" },
  // the dialog's title already says "warehouse"
  labels: { name: tr("Назив") },
};

export const MASTER_FORMS: Record<string, FormBehaviour> = {
  "catalog.warehouses": warehouse,
  "inventory.items": item,
  "partners.partners": partner,
  "accounts.users": user,
  "accounts.roles": role,
  "master_data.projects": project,
};
