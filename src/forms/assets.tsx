/** Fixed-asset forms. The asset card in the order it is filled in: what it is, how it was bought, how it is
 * depreciated (the group brings its class and rate; the yearly amount is shown as you type), where it is and who has
 * it, and the accounts only when they differ from the group's. The code is given by the server when left empty.
 * A transfer says only where the asset goes; a disposal asks for the buyer and price only for a sale and shows the
 * gain or loss; a stocktake is named, dated and scoped. */
import { formatMoney, todayISO } from "@/lib/format";
import { tr } from "@/i18n";

import { blank, idOf, n, type FormBehaviour, type Values } from "./behaviour";

interface Group { id: number; annual_rate: string; asset_class: number | null; is_header: boolean }
interface AssetBrief { net_book_value: string; acquisition_cost: string; accumulated_depreciation: string; asset_code: string }

const LEGACY = new Set(["location", "responsible_person", "asset_category", "source_document", "source_line"]);

function annual(v: Values, group?: Group): number {
  const base = Math.max(0, n(v.acquisition_cost) - n(v.residual_value));
  if (v.depreciation_method === "GROUP_RATE") return group ? (base * n(group.annual_rate)) / 100 : 0;
  if (v.depreciation_method === "STRAIGHT_LINE") return n(v.useful_life_months) ? (base / n(v.useful_life_months)) * 12 : 0;
  return 0;
}

const fixedAsset: FormBehaviour = {
  sections: [
    { title: tr("Средство"), fields: ["asset_name", "asset_code", "asset_class", "serial_number", "manufacturer", "year_of_production", "registration_number", "vehicle", "quantity", "legal_entity"] },
    { title: tr("Набавка"), fields: ["acquisition_date", "supplier", "purchase_invoice", "acquisition_cost", "currency"] },
    { title: tr("Амортизација"), fields: ["depreciation_group", "depreciation_method", "useful_life_months", "activation_date", "depreciation_start_date", "residual_value", "annual_preview"] },
    { title: tr("Каде е и кај кого"), fields: ["asset_location", "custodian", "department", "project", "cost_center"] },
    { title: tr("Конта (ако се разликуваат од групата)"), fields: ["depreciation_expense_account", "accumulated_depreciation_account"] },
    { title: tr("Белешки"), fields: ["notes"] },
  ],
  widths: {
    asset_name: "w-8", asset_code: "w-4", asset_class: "w-6", serial_number: "w-6", manufacturer: "w-6", year_of_production: "w-3",
    registration_number: "w-3", vehicle: "w-6", quantity: "w-3", acquisition_date: "w-4", supplier: "w-8", purchase_invoice: "w-4",
    acquisition_cost: "w-4", currency: "w-4", depreciation_group: "w-8", depreciation_method: "w-4", useful_life_months: "w-4",
    activation_date: "w-4", depreciation_start_date: "w-4", residual_value: "w-4", annual_preview: "w-4", asset_location: "w-6",
    custodian: "w-6", department: "w-4", project: "w-4", cost_center: "w-4", depreciation_expense_account: "w-6",
    accumulated_depreciation_account: "w-6", notes: "w-12",
  },
  defaults: () => ({ depreciation_method: "GROUP_RATE", acquisition_date: todayISO(), currency: "MKD", quantity: "1.000" }),
  lookups: [{ name: "group", url: (v) => (idOf(v.depreciation_group) ? `/assets/depreciation-groups/${idOf(v.depreciation_group)}/` : null) }],
  derive: (v, changed, ctx) => {
    const out: Values = {};
    const group = ctx.data.group as Group | undefined;
    // the group brings its class
    if (group && changed.includes("depreciation_group") && group.asset_class && !idOf(v.asset_class)) out.asset_class = group.asset_class;
    // in use from the day it was bought, depreciated from the day it is in use (both can be changed)
    if (changed.includes("acquisition_date") && ctx.creating && !ctx.touched.has("activation_date")) out.activation_date = v.acquisition_date;
    if ((changed.includes("activation_date") || changed.includes("acquisition_date")) && ctx.creating && !ctx.touched.has("depreciation_start_date")) {
      out.depreciation_start_date = out.activation_date ?? v.activation_date ?? v.acquisition_date;
    }
    return out;
  },
  virtual: [{
    name: "annual_preview", label: tr("Амортизација годишно"), suffix: "MKD", placeholder: "—",
    compute: (v, ctx) => { const a = annual(v, ctx.data.group as Group | undefined); return a ? a.toFixed(2) : ""; },
    help: tr("Пресметано од основата и стапката; сметката е при пресметката на амортизација."),
  }],
  hidden: (name, v, ctx) => {
    if (LEGACY.has(name)) return !(ctx.row && ctx.row[name]);
    if (name === "useful_life_months") return v.depreciation_method !== "STRAIGHT_LINE";
    return false;
  },
  required: (name, v) => name === "asset_name" || name === "acquisition_cost"
    || (name === "depreciation_group" && v.depreciation_method === "GROUP_RATE")
    || (name === "useful_life_months" && v.depreciation_method === "STRAIGHT_LINE"),
  filters: (name, v) => {
    if (name === "depreciation_group") return { is_header: "false", is_active: "true", ...(idOf(v.asset_class) ? { asset_class: idOf(v.asset_class)! } : {}) };
    if (name === "asset_class" || name === "asset_location") return { is_active: "true" };
    return undefined;
  },
  placeholders: (name) => (name === "asset_code" ? tr("автоматски (OS-26-00001)") : undefined),
  help: {
    asset_code: tr("Оставете празно за следниот број. Бар-кодот за етикетата се доделува сам."),
    depreciation_group: tr("Групата од номенклатурата ја носи годишната стапка."),
    residual_value: tr("Вредност што останува по целосната амортизација; обично 0."),
  },
  hints: (v, ctx) => {
    const group = ctx.data.group as Group | undefined;
    return {
      depreciation_group: v.depreciation_method === "GROUP_RATE" && !idOf(v.depreciation_group) ? { tone: "info", text: tr("Без група средството нема да се амортизира.") }
        : group && n(group.annual_rate) ? { tone: "info", text: tr("Годишна стапка: {0} %", group.annual_rate) } : undefined,
      acquisition_cost: !blank(v.acquisition_cost) || !ctx.creating ? undefined : { tone: "info", text: tr("Потребна за активирање на средството.") },
    };
  },
  submitLabel: (ctx) => (ctx.creating ? tr("Внеси средство") : tr("Зачувај")),
  detailBySections: false,
};

const transfer: FormBehaviour = {
  sections: [
    { title: tr("Пренос"), fields: ["asset", "transfer_date", "reference", "legal_entity"] },
    { title: tr("Каде оди"), fields: ["to_location", "to_custodian", "to_department", "to_project"],
      note: tr("Пополнете само што се менува.") },
    { title: tr("Причина"), fields: ["reason"] },
  ],
  widths: { asset: "w-6", transfer_date: "w-3", reference: "w-3", to_location: "w-6", to_custodian: "w-6", to_department: "w-6", to_project: "w-6", reason: "w-12" },
  defaults: () => ({ transfer_date: todayISO() }),
  filters: (name) => (name === "to_location" ? { is_active: "true" } : name === "asset" ? { status: "ACTIVE" } : undefined),
  hints: (v) => (!idOf(v.to_location) && !idOf(v.to_custodian) && !idOf(v.to_department) && !idOf(v.to_project)
    ? { to_location: { tone: "info", text: tr("Изберете барем една промена.") } } : {}),
};

const disposal: FormBehaviour = {
  sections: [
    { title: tr("Отуѓување"), fields: ["asset", "kind", "disposal_date", "reference", "legal_entity"] },
    { title: tr("Продажба"), fields: ["buyer", "proceeds", "gain_preview"] },
    { title: tr("Образложение"), fields: ["reason"] },
  ],
  widths: { asset: "w-6", kind: "w-6", disposal_date: "w-6", reference: "w-6", buyer: "w-6", proceeds: "w-3", gain_preview: "w-3", reason: "w-12" },
  defaults: () => ({ disposal_date: todayISO(), kind: "SCRAP" }),
  lookups: [{ name: "asset", url: (v) => (idOf(v.asset) ? `/assets/fixed-assets/${idOf(v.asset)}/` : null) }],
  hidden: (name, v) => ["buyer", "proceeds", "gain_preview"].includes(name) && v.kind !== "SALE",
  required: (name, v) => name === "buyer" && v.kind === "SALE",
  filters: (name) => (name === "asset" ? { status__in: "ACTIVE,INACTIVE" } : undefined),
  virtual: [{
    name: "gain_preview", label: tr("Добивка / загуба"), suffix: "MKD", placeholder: "—",
    compute: (v, ctx) => { const a = ctx.data.asset as AssetBrief | undefined; return a ? (n(v.proceeds) - n(a.net_book_value)).toFixed(2) : ""; },
  }],
  hints: (_v, ctx) => {
    const a = ctx.data.asset as AssetBrief | undefined;
    return a ? { asset: { tone: "info", text: tr("Сегашна вредност: {0} MKD (набавна {1}, амортизирано {2})", formatMoney(a.net_book_value), formatMoney(a.acquisition_cost), formatMoney(a.accumulated_depreciation)) } } : {};
  },
  options: {
    kind: {
      SALE: { hint: tr("Продадено на купувач; се отвора побарување.") },
      SCRAP: { hint: tr("Расходувано, неупотребливо.") },
      WRITE_OFF: { hint: tr("Отпишано од евиденцијата.") },
      DONATION: { hint: tr("Подарено.") },
      LOSS: { hint: tr("Украдено или изгубено (на пр. недостасува на попис).") },
    },
  },
};

const stocktake: FormBehaviour = {
  sections: [
    { title: tr("Попис"), fields: ["name", "count_date", "commission", "legal_entity"] },
    { title: tr("Што се пописува"), fields: ["location", "department", "project"],
      note: tr("Оставете празно за попис на сите средства на фирмата. Листата се пополнува сама при креирање.") },
    { title: tr("Белешки"), fields: ["notes"] },
  ],
  widths: { name: "w-8", count_date: "w-4", commission: "w-12", location: "w-4", department: "w-4", project: "w-4", notes: "w-12" },
  filters: (name) => (name === "location" ? { is_active: "true" } : undefined),
  help: { commission: tr("Членовите на пописната комисија, одделени со запирка; се печатат на пописната листа за потпис.") },
};

const locationForm: FormBehaviour = {
  sections: [
    { title: tr("Локација"), fields: ["code", "name", "address", "legal_entity"] },
    { title: tr("Припаѓа на"), fields: ["department", "project", "is_active"] },
  ],
  widths: { code: "w-4", name: "w-8", address: "w-12", department: "w-6", project: "w-6", is_active: "w-6" },
};

export const ASSET_FORMS: Record<string, FormBehaviour> = {
  "accounting.fixed_assets": fixedAsset,
  "accounting.asset_transfers": transfer,
  "accounting.asset_disposals": disposal,
  "accounting.asset_stocktake": stocktake,
  "assets.locations": locationForm,
};
