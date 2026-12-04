/** Finance forms as the reference app fills them in: a cashbook row shows the field of its party type only
 * (client / supplier → partner, employee, bank, project, other → name), the expense type for outflows only, and the
 * total of the payment splits against the amount. */
import { formatMoney } from "@/lib/format";
import { tr } from "@/i18n";

import { dec, n, type FormBehaviour, type Values } from "./behaviour";
import { Figures, mkd } from "./panels";

const PARTY_FIELD: Record<string, string> = {
  client: "partner", vendor: "partner", employee: "employee", bank: "bank", project: "project", other: "entity_name",
};
const PARTY_FIELDS = ["partner", "employee", "bank", "project", "entity_name"];

const splitsTotal = (v: Values) => (Array.isArray(v.payment_splits) ? (v.payment_splits as Values[]) : [])
  .reduce((s, r) => s + n(r.amount), 0);

const cashbook: FormBehaviour = {
  sections: [
    { title: tr("Промет"), fields: ["date", "transaction_type", "amount", "payment_type", "expense_type", "is_real", "legal_entity"] },
    { title: tr("Страна"), fields: ["entity_type", ...PARTY_FIELDS] },
    { title: tr("Документ"), fields: ["invoice_number", "description", "attachment", "notes"] },
  ],
  derive: (v, changed) => {
    const out: Values = {};
    // the other party fields are cleared when the party type changes
    if (changed.includes("entity_type")) {
      const keep = PARTY_FIELD[String(v.entity_type)];
      for (const f of PARTY_FIELDS) if (f !== keep) out[f] = f === "entity_name" ? "" : null;
    }
    if (changed.includes("transaction_type") && v.transaction_type !== "outgoing") out.expense_type = null;
    // with splits and no amount yet, the amount is their total
    if (changed.includes("payment_splits") && splitsTotal(v) > 0 && !n(v.amount)) out.amount = dec(splitsTotal(v));
    return out;
  },
  hidden: (name, v) => {
    if (PARTY_FIELDS.includes(name)) return PARTY_FIELD[String(v.entity_type)] !== name;
    if (name === "expense_type") return v.transaction_type !== "outgoing";
    return false;
  },
  hints: (v) => {
    const total = splitsTotal(v);
    return total > 0 && Math.abs(total - n(v.amount)) > 0.005
      ? { amount: { tone: "warning", text: tr("Збирот на поделбата ({0}) не е еднаков на износот.", formatMoney(total)) } } : {};
  },
  panels: [{ after: "payment_splits", render: (v) => (splitsTotal(v) ? <Figures cols={1} items={[[tr("Вкупно по начини на плаќање"), mkd(splitsTotal(v))]]} /> : null) }],
};

export const FINANCE_FORMS: Record<string, FormBehaviour> = {
  "finance.cashbook": cashbook,
};
