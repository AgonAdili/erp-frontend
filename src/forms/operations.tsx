/** Offer requests and work orders as the reference app fills them in: the place picked on a map (GPS and the
 * location text), the request's timeline as an exact date, a date range or a text; a work order's BOQ item from
 * its project with planned / realised / remaining quantity; a vehicle or a person already booked that day. */
import { formatNumber, todayISO } from "@/lib/format";
import { tr } from "@/i18n";

import { blank, changedAny, idOf, n, type FormBehaviour, type FormContext, type Hint, type Values } from "./behaviour";
import { MapPicker } from "./MapPicker";
import { Figures } from "./panels";

function mapPanel(lat: string, lng: string, text: string) {
  return (v: Values, ctx: FormContext) => (
    <MapPicker lat={v[lat]} lng={v[lng]} onPick={(la, lo, place) =>
      ctx.set?.({ [lat]: la.toFixed(6), [lng]: lo.toFixed(6), ...(place && blank(v[text]) ? { [text]: place } : {}) })} />
  );
}

const offerRequest: FormBehaviour = {
  sections: [
    { title: tr("Барање"), fields: ["request_date", "source", "client", "work_category", "priority", "received_by", "assigned_to", "legal_entity"] },
    { title: tr("Опис"), fields: ["description"] },
    { title: tr("Локација"), fields: ["location_text", "location_text_al", "gps_latitude", "gps_longitude"] },
    { title: tr("Рок"), fields: ["requested_deadline", "requested_end_date", "timeline_text"],
      note: tr("Точен датум, период (од – до) или опис со зборови; едното го брише другото.") },
    { title: tr("Интерно"), fields: ["internal_notes"] },
  ],
  // the timeline is one of: a date, a date range, a text (reference tlMode)
  derive: (v, changed) => {
    if (changed.includes("timeline_text") && !blank(v.timeline_text)) return { requested_deadline: null, requested_end_date: null };
    if (changedAny(changed, "requested_deadline", "requested_end_date") && (v.requested_deadline || v.requested_end_date)) return { timeline_text: "" };
    return undefined;
  },
  hints: (v) => (v.requested_deadline && v.requested_end_date && String(v.requested_end_date) < String(v.requested_deadline)
    ? { requested_end_date: { tone: "danger", block: true, text: tr("Крајот е пред почетокот.") } } : {}),
  labels: { requested_deadline: tr("Датум / почеток"), requested_end_date: tr("Крај (за период)") },
  panels: [{ after: tr("Локација"), render: mapPanel("gps_latitude", "gps_longitude", "location_text") }],
};

interface BoqProgress { items: { id: number; row_type: string; number: string; title: string; unit: string; quantity: string | null; realised: string; remaining: string | null }[] }

const workOrder: FormBehaviour = {
  lookups: [{
    name: "progress",
    url: (v) => (idOf(v.project) ? "/workorders/work-orders/boq-progress/" : null),
    query: (v) => ({ project: idOf(v.project) }),
  }],
  derive: (v, changed, ctx) => {
    if (changed.includes("project")) return { boq_item: null };
    if (changed.includes("boq_item")) {
      const item = (ctx.data.progress as BoqProgress | undefined)?.items.find((i) => i.id === idOf(v.boq_item));
      if (item?.unit && blank(v.unit)) return { unit: item.unit };
    }
    return undefined;
  },
  filters: (name, v) => (name === "boq_item" && idOf(v.project) ? { boq__project: idOf(v.project)!, row_type: "ITEM" } : undefined),
  panels: [
    {
      render: (v, ctx) => {
        const item = (ctx.data.progress as BoqProgress | undefined)?.items.find((i) => i.id === idOf(v.boq_item));
        if (!item) return null;
        const left = item.remaining === null ? null : n(item.remaining);
        return (
          <Figures items={[
            [`${item.number} ${tr("предмер")}`, `${formatNumber(item.quantity)} ${item.unit}`],
            [tr("Реализирано"), `${formatNumber(item.realised)} ${item.unit}`],
            [tr("Преостанато"), left === null ? "—" : `${formatNumber(left)} ${item.unit}`, left !== null && left < 0 ? "danger" : undefined],
          ]} />
        );
      },
    },
    { render: mapPanel("gps_lat", "gps_lng", "location_description") },
  ],
};

interface Conflict { conflict: boolean; work_orders: { id: number; wo_number: string; status: string }[] }

/** A resource line of a work order: vehicle or person by type, and a warning when already booked that day. */
const workOrderResource: FormBehaviour = {
  lookups: [
    { name: "order", url: (v) => (idOf(v.work_order) ? `/workorders/work-orders/${idOf(v.work_order)}/` : null) },
    {
      name: "conflict",
      url: (v, ctx) => ((idOf(v.vehicle) || idOf(v.employee)) && (ctx.data.order as Values | undefined)?.work_date
        ? "/workorders/work-orders/check-conflict/" : null),
      query: (v, ctx) => ({ work_date: String((ctx.data.order as Values).work_date), vehicle: idOf(v.vehicle),
        employee: idOf(v.employee), exclude: idOf(v.work_order) }),
    },
  ],
  derive: (v, changed) => {
    if (!changed.includes("resource_type")) return undefined;
    return v.resource_type === "VEHICLE" ? { employee: null } : { vehicle: null };
  },
  hidden: (name, v) => (name === "vehicle" && v.resource_type === "WORKER") || (name === "employee" && v.resource_type === "VEHICLE"),
  hints: (v, ctx): Record<string, Hint | undefined> => {
    const c = ctx.data.conflict as Conflict | undefined;
    if (!c?.conflict) return {};
    const text = tr("Веќе е распореден тој ден во: {0}", c.work_orders.map((w) => w.wo_number).join(", ") || tr("друг налог"));
    return { [v.resource_type === "WORKER" ? "employee" : "vehicle"]: { tone: "warning", text } };
  },
};

/** A stock document (receipt, issue, transfer …) in halves like the employee: its type beside its date, the partner's
 * number beside the project; who the other side is (a partner, or a name typed in); the warehouses from and to; the
 * VAT date beside the due date, the currency beside its rate; the notes. Its lines are added on the record page. */
const stockDocument: FormBehaviour = {
  sections: [
    { title: tr("Документ"), fields: ["document_type", "document_date", "external_number", "project", "legal_entity"] },
    { title: tr("Друга страна"), fields: ["partner", "counterparty_label"] },
    { title: tr("Магацин"), fields: ["warehouse_from", "warehouse_to"] },
    { title: tr("Плаќање и валута"), fields: ["vat_date", "due_date", "currency", "exchange_rate"] },
    { title: tr("Белешки"), fields: ["notes"] },
  ],
  // the section already says "other side"
  labels: { counterparty_label: tr("Назив (без партнер)") },
  defaults: () => ({ document_date: todayISO() }),
};

/** A stock movement typed in by hand, in halves like the employee: when beside what kind, the item beside its
 * warehouse, the quantity beside the unit cost; then what it belongs to: the project beside the reference, the note
 * across. */
const stockMovement: FormBehaviour = {
  sections: [
    { title: tr("Движење"), fields: ["moved_on", "movement_type", "item", "warehouse", "quantity", "unit_cost", "legal_entity"] },
    { title: tr("Поврзано со"), fields: ["project", "reference", "note"] },
  ],
  widths: { note: "w-12" },
  // the server's own default, shown
  defaults: () => ({ moved_on: todayISO() }),
};

/** Which accounts a document type posts to, in halves like the employee: the document type beside the item group it
 * applies to; the value account beside the partner's account; the notes across. */
const documentTypeAccount: FormBehaviour = {
  sections: [
    { title: tr("Документ"), fields: ["document_type", "item_group", "legal_entity"] },
    { title: tr("Конта"), fields: ["value_account", "counterparty_account", "notes"] },
  ],
  widths: { notes: "w-12" },
  // the server's help points to a planning note; people get the rule itself
  help: { item_group: tr("Празно = важи за сите групи на артикли.") },
};

/** A document line, in halves like the employee: the document beside the line's number, the item beside the
 * "no item" switch (its reason shown only when it is on), the description across; quantity, unit and second-unit
 * quantity in one row, price, discount and VAT code in another; the project beside the line it came from, the notes
 * across. */
const documentLine: FormBehaviour = {
  sections: [
    { title: tr("Ставка"), fields: ["document", "line_number", "item", "is_uncatalogued", "uncatalogued_reason", "description"] },
    { title: tr("Количина и цена"), fields: ["quantity", "unit", "quantity_unit2", "unit_price", "discount_percent", "vat_code"] },
    { title: tr("Поврзано со"), fields: ["project", "source_line", "notes"] },
  ],
  widths: { uncatalogued_reason: "w-12", description: "w-12", notes: "w-12", quantity: "w-4", unit: "w-4", quantity_unit2: "w-4",
    unit_price: "w-4", discount_percent: "w-4", vat_code: "w-4" },
  // the reason is asked only for a line without an item
  hidden: (name, v) => name === "uncatalogued_reason" && !v.is_uncatalogued,
};

/** A document type, in halves like the employee, each switch beside the setting it goes with: code beside name,
 * prefix beside active, the notes across; the stock direction beside "moves stock", the posting direction beside
 * "is posted"; partner and project required; the payable beside the receivable it creates, "creates fixed assets"
 * beside the depreciation group they get (shown only then: it is used for nothing else). */
const documentType: FormBehaviour = {
  sections: [
    { title: tr("Тип на документ"), fields: ["code", "name", "number_prefix", "is_active", "notes"] },
    { title: tr("Залиха и книжење"), fields: ["direction", "affects_stock", "gl_direction", "affects_gl"] },
    { title: tr("Задолжително на документот"), fields: ["requires_partner", "requires_project"] },
    { title: tr("Што создава"), fields: ["creates_payable", "creates_receivable", "capitalizes_assets", "default_depreciation_group"] },
  ],
  widths: (v) => ({ notes: "w-12", capitalizes_assets: v.capitalizes_assets ? "w-6" : "w-12" }),
  hidden: (name, v) => name === "default_depreciation_group" && !v.capitalizes_assets,
};

export const OPERATIONS_FORMS: Record<string, FormBehaviour> = {
  "inventory.document_lines": documentLine,
  "inventory.document_types": documentType,
  "inventory.document_type_accounts": documentTypeAccount,
  "inventory.documents": stockDocument,
  "inventory.movements": stockMovement,
  "offers.requests": offerRequest,
  "work_orders.list": workOrder,
  "workorders.resources": workOrderResource,
};
