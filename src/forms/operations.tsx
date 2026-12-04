/** Offer requests and work orders as the reference app fills them in: the place picked on a map (GPS and the
 * location text), the request's timeline as an exact date, a date range or a text; a work order's BOQ item from
 * its project with planned / realised / remaining quantity; a vehicle or a person already booked that day. */
import { formatNumber } from "@/lib/format";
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

export const OPERATIONS_FORMS: Record<string, FormBehaviour> = {
  "offers.requests": offerRequest,
  "work_orders.list": workOrder,
  "workorders.resources": workOrderResource,
};
