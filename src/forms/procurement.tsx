/** Procurement forms as the reference app fills them in: a material request by cost type (project fields or a
 * department), the project's location and BOQ positions with their budget, the remaining budget of the chosen
 * position, BOQ items of the project on the lines, emergency justification; quotation and invoice lines with
 * totals with and without VAT; an invoice started from its purchase order (supplier, project, amounts, terms) with
 * VAT worked out from the amount. */
import { tr } from "@/i18n";

import { blank, dec, idOf, n, type FormBehaviour, type FormContext, type Values } from "./behaviour";
import { Figures, mkd } from "./panels";

interface BudgetRow { id: number; label: string; type: string; unit: string; planned: string; used: string; remaining: string }
interface Budget { location: string; rows: BudgetRow[] }

const budgetOf = (ctx: FormContext) => ctx.data.budget as Budget | undefined;
const chosenPosition = (v: Values, ctx: FormContext) => budgetOf(ctx)?.rows.find((r) => r.label === v.boq_position);
const PROJECT_ONLY = new Set(["project", "location", "boq_position", "budget_position"]);

function BudgetStrip({ row }: { row?: BudgetRow }) {
  if (!row || !n(row.planned)) return null;
  return (
    <Figures items={[
      [tr("Планирано"), mkd(n(row.planned))],
      [tr("Искористено (ситуации)"), mkd(n(row.used))],
      [tr("Преостанато"), mkd(n(row.remaining)), n(row.remaining) < 0 ? "danger" : "success"],
    ]} />
  );
}

const materialRequest: FormBehaviour = {
  sections: [
    { title: tr("Барање"), fields: ["request_type", "priority", "request_date", "needed_by_date", "legal_entity"] },
    { title: tr("Трошок"), fields: ["cost_type", "project", "location", "department", "cost_center", "warehouse"] },
    { title: tr("Буџет"), fields: ["boq_position", "budget_position", "cost_code"] },
    { title: tr("Испорака"), fields: ["delivery_location", "suggested_supplier", "currency"] },
    { title: tr("Итност"), fields: ["is_emergency", "emergency_justification"] },
    { title: tr("Образложение"), fields: ["reason"] },
  ],
  lookups: [{
    name: "budget",
    url: (v) => (idOf(v.project) ? `/projects/projects/${idOf(v.project)}/boq-budget/` : null),
    // a project picked in this form brings its location (and the delivery place when still empty)
    apply: (data, v, ctx) => {
      if (!ctx.touched.has("project")) return undefined;
      const b = data as Budget;
      return { location: b.location || "", ...(blank(v.delivery_location) ? { delivery_location: b.location || "" } : {}) };
    },
  }],
  derive: (v, changed, ctx) => {
    const out: Values = {};
    if (changed.includes("project")) Object.assign(out, { boq_position: "", budget_position: "" });
    if (changed.includes("cost_type") && v.cost_type !== "PROJECT") Object.assign(out, { project: null, boq_position: "", budget_position: "" });
    if (changed.includes("cost_type") && v.cost_type !== "DEPARTMENT") out.department = null;
    if (changed.includes("boq_position")) {
      const row = chosenPosition(v, ctx);
      // the remaining budget of the position becomes the request's budget (reference showBudget)
      if (row && n(row.planned)) out.budget_position = dec(n(row.remaining));
    }
    return out;
  },
  choices: (name, _v, ctx) => (name === "boq_position" && budgetOf(ctx)
    ? budgetOf(ctx)!.rows.map((r) => ({ value: r.label, label: `${r.type === "SECTION" ? "▶ " : "   "}${r.label.length > 65 ? `${r.label.slice(0, 63)}…` : r.label}` }))
    : undefined),
  hidden: (name, v) => {
    if (PROJECT_ONLY.has(name)) return v.cost_type !== "PROJECT";
    if (name === "department") return v.cost_type !== "DEPARTMENT";
    if (name === "emergency_justification") return !v.is_emergency;
    return false;
  },
  required: (name, v) => (name === "emergency_justification" && Boolean(v.is_emergency))
    || (name === "project" && v.cost_type === "PROJECT") || (name === "department" && v.cost_type === "DEPARTMENT"),
  filters: (name, v) => (name === "items.boq_item" && idOf(v.project) ? { boq__project: idOf(v.project)!, row_type: "ITEM" } : undefined),
  rows: {
    items: (row, changed) => (changed === "quantity_requested" || changed === "estimated_unit_price"
      ? { estimated_total_price: dec(n(row.quantity_requested) * n(row.estimated_unit_price)) } : undefined),
  },
  show: ["estimated_total_price"],
  panels: [
    { after: tr("Буџет"), render: (v, ctx) => (v.cost_type === "PROJECT" ? <BudgetStrip row={chosenPosition(v, ctx)} /> : null) },
    {
      after: "items",
      render: (v) => {
        const rows = Array.isArray(v.items) ? (v.items as Values[]) : [];
        const total = rows.reduce((s, r) => s + n(r.quantity_requested) * n(r.estimated_unit_price), 0);
        return total ? <Figures cols={1} items={[[tr("Проценета вредност"), <strong key="t">{mkd(total)}</strong>]]} /> : null;
      },
    },
  ],
};

// ---------- quotation and invoice lines ----------

function vatLine(qty: string, price: string, rate: string, net: string, gross: string, vat?: string) {
  return (row: Values, changed: string) => {
    if (![qty, price, rate].includes(changed)) return undefined;
    const ex = n(row[qty]) * n(row[price]);
    const tax = ex * n(row[rate]) / 100;
    return { [net]: dec(ex), [gross]: dec(ex + tax), ...(vat ? { [vat]: dec(tax) } : {}) };
  };
}

function linesTotals(rows: unknown, qty: string, price: string, rate: string) {
  let ex = 0, inc = 0;
  for (const r of Array.isArray(rows) ? (rows as Values[]) : []) {
    const e = n(r[qty]) * n(r[price]);
    ex += e;
    inc += e * (1 + n(r[rate]) / 100);
  }
  return { ex, vat: inc - ex, inc };
}

function TotalsVat({ ex, vat, inc }: { ex: number; vat: number; inc: number }) {
  return <Figures items={[[tr("Без ДДВ"), mkd(ex)], [tr("ДДВ"), mkd(vat)], [tr("Со ДДВ"), <strong key="i">{mkd(inc)}</strong>]]} />;
}

const quotation: FormBehaviour = {
  rows: { items: vatLine("quantity", "unit_price", "vat_rate", "total_without_vat", "total_with_vat") },
  show: ["total_without_vat", "total_with_vat"],
  panels: [{ after: "items", render: (v) => <TotalsVat {...linesTotals(v.items, "quantity", "unit_price", "vat_rate")} /> }],
};

interface PurchaseOrder {
  supplier: number; project: number | null; currency: string; payment_terms: string;
  total_value_without_vat: string; vat_amount: string;
}

const VAT_RATE = "__vat_rate";

const invoice: FormBehaviour = {
  lookups: [{
    name: "order",
    url: (v) => (idOf(v.purchase_order) ? `/procurement/purchase-orders/${idOf(v.purchase_order)}/` : null),
    // fields pre-filled from the purchase order (reference invoice form)
    apply: (data, v, ctx) => {
      if (!ctx.touched.has("purchase_order")) return undefined;
      const po = data as PurchaseOrder;
      return {
        supplier: po.supplier, ...(po.project ? { project: po.project } : {}), currency: po.currency || v.currency,
        ...(blank(v.payment_terms) && po.payment_terms ? { payment_terms: po.payment_terms } : {}),
        ...(blank(v.net_amount) ? { net_amount: po.total_value_without_vat, vat_amount: po.vat_amount } : {}),
      };
    },
  }],
  derive: (v, changed) => {
    const lines = Array.isArray(v.lines) ? (v.lines as Values[]) : [];
    if (lines.length) {
      const t = linesTotals(lines, "quantity", "unit_price", "vat_rate");
      return { net_amount: dec(t.ex), vat_amount: dec(t.vat), gross_amount: dec(t.inc) };
    }
    const out: Values = {};
    // VAT follows the amount at 18 % or at the rate the person last entered (reference recalcFromAmtEx)
    if (changed.includes("vat_amount") && n(v.net_amount) > 0) out[VAT_RATE] = n(v.vat_amount) / n(v.net_amount);
    if (changed.includes("net_amount")) {
      const rate = v[VAT_RATE] === undefined ? 0.18 : n(v[VAT_RATE]);
      out.vat_amount = dec(Math.round(n(v.net_amount) * rate * 100) / 100);
    }
    const net = n(v.net_amount), tax = n(out.vat_amount ?? v.vat_amount);
    out.gross_amount = dec(net + tax);
    return out;
  },
  show: ["gross_amount", "net_amount", "vat_amount"],
  disabled: (name, v) => (name === "net_amount" || name === "vat_amount") && Array.isArray(v.lines) && (v.lines as unknown[]).length > 0,
  rows: { lines: vatLine("quantity", "unit_price", "vat_rate", "net_amount", "gross_amount", "vat_amount") },
};

export const PROCUREMENT_FORMS: Record<string, FormBehaviour> = {
  "procurement.requests": materialRequest,
  "procurement.quotations": quotation,
  "procurement.invoices": invoice,
  "payables.invoices": invoice,
};
