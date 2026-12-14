/** Fleet forms as the reference app fills them in: vehicle meters and norms from the vehicle, km / hours worked,
 * fuel total and expected consumption, km or hours by vehicle category, odometer checks, line totals with VAT,
 * travel-order capacity, open-order and document checks, fine due date. */
import { addDays, formatWhole, todayISO } from "@/lib/format";
import { tr } from "@/i18n";

import { blank, changedAny, dec, idOf, n, type FormBehaviour, type FormContext, type Hint, type Values } from "./behaviour";
import { TotalsPanel } from "./panels";

interface Metrics {
  odometer_km: number;
  hours_meter: number;
  category: string;
  avg_consumption_per_100km: number;
  avg_consumption_per_hr: number;
}

const VAT = 0.18;
const metricsOf = (ctx: FormContext) => ctx.data.metrics as Metrics | undefined;
const isEquipment = (ctx: FormContext) => metricsOf(ctx)?.category === "EQUIPMENT";
const metricsLookup = {
  name: "metrics",
  url: (v: Values) => (idOf(v.vehicle) ? `/assets/vehicles/${idOf(v.vehicle)}/metrics/` : null),
};
const ROAD_VEHICLES = { category__in: "TRUCK,TRAILER,VAN,CAR" };

// ---------- daily report ----------

const ACTIVE_ONLY = new Set([
  "driver", "project", "km_start", "km_end", "km_worked", "hours_start", "hours_end", "hours_worked", "fuel_liters",
  "price_per_liter", "fuel_vendor", "total_fuel_price_mkd", "paytoll_mkd", "additional_expenses_mkd",
  "calculated_consumption", "consumption_by_hours", "defects", "has_incident", "incident_cost_estimate_mkd",
  "report_photo", "status",
]);
// the expected consumption sits beside what it is worked out from: km worked, or hours worked for machinery
const KM = new Set(["km_start", "km_end", "km_worked", "calculated_consumption"]);
const HOURS = new Set(["hours_start", "hours_end", "hours_worked", "consumption_by_hours"]);

/** Expected fuel by the vehicle's norm: equipment hours × L/h, other vehicles km / 100 × L/100 km. */
function consumption(v: Values, m?: Metrics): string {
  if (!m) return dec(n(v.calculated_consumption));
  return dec(m.category === "EQUIPMENT"
    ? n(v.hours_worked) * n(m.avg_consumption_per_hr)
    : (n(v.km_worked) / 100) * n(m.avg_consumption_per_100km));
}

function reportDerive(v: Values, changed: string[], ctx: FormContext) {
  const out: Values = {};
  // a stored report without meters (imported) keeps its km / hours worked
  if ((changed.length === 0 && n(v.km_end) > 0) || changedAny(changed, "km_start", "km_end")) out.km_worked = Math.max(0, n(v.km_end) - n(v.km_start));
  if (changed.length === 0 || changedAny(changed, "hours_start", "hours_end")) {
    if (!(n(v.hours_start) === 0 && n(v.hours_end) === 0 && n(v.hours_worked) > 0)) {
      out.hours_worked = dec(Math.max(0, n(v.hours_end) - n(v.hours_start)));
    }
  }
  if (changedAny(changed, "fuel_liters", "price_per_liter")) out.total_fuel_price_mkd = dec(n(v.fuel_liters) * n(v.price_per_liter));
  out.calculated_consumption = consumption({ ...v, ...out }, metricsOf(ctx));
  return out;
}

function reportHints(v: Values, ctx: FormContext): Record<string, Hint | undefined> {
  const m = metricsOf(ctx);
  const out: Record<string, Hint | undefined> = {};
  if (ctx.creating && m && n(v.km_start) < m.odometer_km && m.category !== "EQUIPMENT") {
    out.km_start = { tone: "danger", text: tr("Помало од моменталната километража на возилото ({0} km).", formatWhole(m.odometer_km)) };
  }
  if (n(v.km_end) && n(v.km_start) && n(v.km_end) < n(v.km_start)) {
    out.km_end = { tone: "danger", text: tr("Крајната километража е помала од почетната.") };
  }
  if (m && !out.km_start && ctx.creating && m.category !== "EQUIPMENT") {
    out.km_start = { tone: "info", text: tr("Километража на возилото: {0} km", formatWhole(m.odometer_km)) };
  }
  return out;
}

const dailyReport: FormBehaviour = {
  // in halves like the employee: date and vehicle, driver and project, the "active" switch beside the status; the
  // meters two by two; fuel as it is read (supplier and litres, price and total) then the other costs; the defects
  // across, the incident switch beside its estimate, the photo across
  sections: [
    { title: tr("Основни податоци"), fields: ["date", "vehicle", "driver", "project", "is_active", "status", "legal_entity"] },
    { title: tr("Километража"), fields: ["km_start", "km_end", "km_worked", "calculated_consumption"] },
    { title: tr("Моточасови"), fields: ["hours_start", "hours_end", "hours_worked", "consumption_by_hours"] },
    { title: tr("Гориво и трошоци"), fields: ["fuel_vendor", "fuel_liters", "price_per_liter", "total_fuel_price_mkd",
      "paytoll_mkd", "additional_expenses_mkd"] },
    { title: tr("Дефекти и инциденти"), fields: ["defects", "has_incident", "incident_cost_estimate_mkd", "report_photo"] },
  ],
  // a switch whose neighbour is hidden (the status of an idle vehicle, the estimate without an incident) takes the row
  widths: (v) => ({
    date: "w-6", vehicle: "w-6", driver: "w-6", project: "w-6", status: "w-6", is_active: v.is_active ? "w-6" : "w-12",
    has_incident: v.has_incident && v.is_active ? "w-6" : "w-12", incident_cost_estimate_mkd: "w-6", defects: "w-12",
    report_photo: "w-12",
  }),
  defaults: () => ({ is_active: true, date: todayISO() }),
  lookups: [{
    ...metricsLookup,
    apply: (data, v, ctx) => {
      const m = data as Metrics;
      const out: Values = {};
      if (ctx.creating && blank(v.km_start)) out.km_start = m.odometer_km;
      if (m.category === "EQUIPMENT" && blank(v.hours_start)) out.hours_start = dec(m.hours_meter, 1);
      return out;
    },
  }],
  derive: reportDerive,
  show: ["calculated_consumption"],
  // the same value in the machinery hours section (the field itself is in the km section)
  virtual: [{ name: "consumption_by_hours", label: tr("Пресметана потрошувачка"), type: "decimal",
    compute: (v) => n(v.calculated_consumption), help: tr("Работни часови × потрошувачка на час") }],
  hidden: (name, v, ctx) => {
    if (!v.is_active && ACTIVE_ONLY.has(name)) return true;
    if (name === "incident_cost_estimate_mkd") return !v.has_incident;
    if (isEquipment(ctx)) return KM.has(name);
    return HOURS.has(name);
  },
  disabled: (name, _v, ctx) => name === "km_worked" || name === "hours_worked" || (name === "km_start" && !ctx.creating),
  hints: reportHints,
  filters: (name) => (name === "fuel_vendor" ? { vendor_category: "FUEL" } : undefined),
  labels: { is_active: tr("Активно возило") },
  help: { is_active: tr("Исклучете ако возилото не работело тој ден.") },
};

// ---------- travel order ----------

// the recap as it is read: km and fuel two by two, the three amounts in a row; the transports made, each across
const RECAP_FIGURES = ["total_km", "fuel_total_liters_with_stock", "fuel_estimated_remaining_liters",
  "fuel_avg_consumption_per_100km", "fuel_total_cost_mkd", "other_cash_costs_mkd", "per_diem_total_mkd"];
const RECAP_TRANSPORTS = ["goods_transports_summary", "performed_transports", "other_transport_for_business"];
const ORDER_RECAP = [...RECAP_FIGURES, ...RECAP_TRANSPORTS];
// the second side: start (A) beside end (B) for date, time and place, then the cargo beside the km
const ORDER_PAGE2 = ["transport_start_date", "transport_end_date", "transport_start_time", "transport_end_time",
  "start_location", "end_location", "cargo_total", "second_page_km", "work_time_by_destinations", "notes_second_page"];

interface Compliance { ok: boolean; driver_issues: { message: string }[]; vehicle_issues: { message: string }[] }
interface OpenOrders { results: { id: number; display_number?: string; order_number?: string; _label?: string }[] }

function openOrderHint(data: unknown, ctx: FormContext, what: string): Hint | undefined {
  const others = ((data as OpenOrders | undefined)?.results ?? []).filter((o) => o.id !== ctx.row?.id);
  if (!others.length) return undefined;
  const o = others[0];
  return { tone: "danger", text: tr("За {0} веќе постои незавршен патен налог (бр. {1}). Претходниот патен налог мора прво да се затвори пред да се издаде нов.",
    what, o.display_number ?? o.order_number ?? o.id) };
}

const travelOrder: FormBehaviour = {
  // in halves like the employee: date and starting place, route and project; the carrier's name and seat; driver
  // beside vehicle, the kind of transport beside the vehicle's capacity (both given), the crew across; on a saved
  // order the recap and the second side
  sections: [
    { title: tr("Патен налог"), fields: ["issue_date", "place_issued", "route", "project", "legal_entity"] },
    { title: tr("Превозник"), fields: ["company_name", "company_address"] },
    { title: tr("Возач и возило"), fields: ["driver", "vehicle", "transport_type", "vehicle_loading_capacity_kg", "crew_members"] },
    { title: tr("Рекапитулација"), fields: RECAP_FIGURES },
    { title: tr("Остварени превози"), fields: RECAP_TRANSPORTS },
    { title: tr("Втора страна"), fields: ORDER_PAGE2 },
  ],
  widths: {
    issue_date: "w-6", place_issued: "w-6", route: "w-6", project: "w-6", company_name: "w-6", company_address: "w-6",
    driver: "w-6", vehicle: "w-6", transport_type: "w-6", vehicle_loading_capacity_kg: "w-6", crew_members: "w-12",
    total_km: "w-6", fuel_total_liters_with_stock: "w-6", fuel_estimated_remaining_liters: "w-6",
    fuel_avg_consumption_per_100km: "w-6", fuel_total_cost_mkd: "w-4", other_cash_costs_mkd: "w-4", per_diem_total_mkd: "w-4",
    goods_transports_summary: "w-12", performed_transports: "w-12", other_transport_for_business: "w-12",
    transport_start_date: "w-6", transport_end_date: "w-6", transport_start_time: "w-6", transport_end_time: "w-6",
    start_location: "w-6", end_location: "w-6", cargo_total: "w-6", second_page_km: "w-6",
    work_time_by_destinations: "w-12", notes_second_page: "w-12",
  },
  // labels that would wrap beside a one-line neighbour (and push its input out of line) said shorter in the form
  labels: {
    fuel_estimated_remaining_liters: tr("Проценета залиха на гориво по завршување на превоз"),
    fuel_total_cost_mkd: tr("Вкупен трошок за гориво (денари)"),
    other_cash_costs_mkd: tr("Други трошоци во готово (денари)"),
    per_diem_total_mkd: tr("Пресметани дневници (денари)"),
    // the printed form's capitals would repeat the section's title
    performed_transports: tr("Сите остварени превози"),
  },
  defaults: () => ({ issue_date: todayISO() }),
  show: ["vehicle_loading_capacity_kg", "transport_type"],
  lookups: [
    {
      name: "vehicle",
      url: (v) => (idOf(v.vehicle) ? `/assets/vehicles/${idOf(v.vehicle)}/` : null),
      apply: (data) => ({ vehicle_loading_capacity_kg: (data as { loading_capacity_kg?: number }).loading_capacity_kg ?? null }),
    },
    {
      name: "driver",
      url: (v, ctx) => (!ctx.creating && idOf(v.driver) ? `/fleet/drivers/${idOf(v.driver)}/` : null),
      // the recap's per diem starts from the driver's daily salary
      apply: (data, v) => (blank(v.per_diem_total_mkd) && (data as { daily_salary_mkd?: string }).daily_salary_mkd
        ? { per_diem_total_mkd: (data as { daily_salary_mkd: string }).daily_salary_mkd } : undefined),
    },
    {
      name: "compliance",
      url: (v) => (idOf(v.driver) || idOf(v.vehicle) ? "/fleet/travel-orders/compliance/" : null),
      query: (v) => ({ driver: idOf(v.driver), vehicle: idOf(v.vehicle), date: (v.issue_date as string) || undefined }),
    },
    {
      name: "vehicleOpen",
      url: (v) => (idOf(v.vehicle) ? "/fleet/travel-orders/" : null),
      query: (v) => ({ vehicle: idOf(v.vehicle), status: "IN_PROGRESS", page_size: 2 }),
    },
    {
      name: "driverOpen",
      url: (v) => (idOf(v.driver) ? "/fleet/travel-orders/" : null),
      query: (v) => ({ driver: idOf(v.driver), status: "IN_PROGRESS", page_size: 2 }),
    },
  ],
  hidden: (name, _v, ctx) => ctx.creating && (ORDER_RECAP.includes(name) || ORDER_PAGE2.includes(name)),
  filters: (name) => (name === "vehicle" ? ROAD_VEHICLES : undefined),
  hints: (_v, ctx) => {
    const c = ctx.data.compliance as Compliance | undefined;
    const issues = (list?: { message: string }[]): Hint | undefined => (list?.length
      ? { tone: "warning", text: list.map((i) => i.message).join(" ") } : undefined);
    return {
      vehicle: openOrderHint(ctx.data.vehicleOpen, ctx, tr("возилото")) ?? issues(c?.vehicle_issues),
      driver: openOrderHint(ctx.data.driverOpen, ctx, tr("возачот")) ?? issues(c?.driver_issues),
    };
  },
  help: {
    vehicle: tr("За работни машини не се издава патен налог; за нив се пополнува само дневен извештај."),
    total_km: tr("Вкупно поминати километри (состојба на километражата на крајот)."),
  },
};

// ---------- maintenance and tyres ----------

function lineTotal(qty: string, price: string, total: string) {
  return (row: Values, changed: string) => (changed === qty || changed === price
    ? { [total]: dec(n(row[qty]) * n(row[price])) } : undefined);
}

function partsTotal(rows: unknown, total: string): number {
  return (Array.isArray(rows) ? rows as Values[] : []).reduce((s, r) => s + n(r[total]), 0);
}

function odometerCheck(field: "odometer_km" | "last_service_km", text: (val: number, odo: number) => string) {
  return (v: Values, ctx: FormContext): Record<string, Hint | undefined> => {
    const m = metricsOf(ctx);
    if (!m || m.category === "EQUIPMENT" || v[field] === null || v[field] === "" || v[field] === undefined) return {};
    const relevant = ctx.creating || ctx.touched.has(field) || ctx.touched.has("vehicle");
    const val = n(v[field]);
    const bad = field === "odometer_km" ? val < m.odometer_km : val > m.odometer_km;
    return relevant && bad ? { [field]: { tone: "danger", block: true, text: text(val, m.odometer_km) } } : {};
  };
}

const maintenance: FormBehaviour = {
  // in halves like the employee: date and status, the vehicle beside its meter reading, the kind of service beside the
  // project it is charged to; the supplier beside its invoice number, payment status beside the amount, the photo
  // across; the notes; the lines and their totals
  sections: [
    { title: tr("Основни податоци"), fields: ["date", "status", "vehicle", "odometer_km", "hours_meter", "service_type", "project",
      "legal_entity"] },
    { title: tr("Фактура и плаќање"), fields: ["vendor", "invoice_number", "payment_status", "amount_paid_mkd", "invoice_photo"] },
    { title: tr("Белешки"), fields: ["notes"] },
  ],
  defaults: () => ({ date: todayISO() }),
  lookups: [{
    ...metricsLookup,
    apply: (data, v) => {
      const m = data as Metrics;
      return m.category === "EQUIPMENT"
        ? (blank(v.hours_meter) ? { hours_meter: dec(m.hours_meter, 1) } : undefined)
        : (blank(v.odometer_km) ? { odometer_km: m.odometer_km } : undefined);
    },
  }],
  rows: { items: lineTotal("quantity", "unit_price_mkd", "line_total_mkd") },
  show: ["line_total_mkd"],
  // one meter beside the vehicle: km until the vehicle is known to be machinery (as the vehicle form), then hours; the
  // other keeps its value (a hidden field is still sent as it is)
  hidden: (name, _v, ctx) => (name === "odometer_km" && isEquipment(ctx)) || (name === "hours_meter" && !isEquipment(ctx)),
  hints: odometerCheck("odometer_km", (val, odo) => tr("Километражата ({0}) не може да биде помала од моменталната километража на возилото ({1}).", val, odo)),
  filters: (name) => (name === "vendor" ? { vendor_category: "SERVICE" } : undefined),
  panels: [{ after: "items", render: (v) => <TotalsPanel parts={partsTotal(v.items, "line_total_mkd")} vat={VAT} /> }],
};

const wheels: FormBehaviour = {
  // in halves like the employee: date beside vehicle, driver beside project; the supplier beside its payment status
  // and cost (two short fields in one half), the invoice across; the notes; the items and their totals
  sections: [
    { title: tr("Основни податоци"), fields: ["date", "vehicle", "driver", "project", "legal_entity"] },
    { title: tr("Фактура и плаќање"), fields: ["vendor", "payment_status", "cost_mkd", "invoice"] },
    { title: tr("Белешки"), fields: ["notes"] },
  ],
  widths: { payment_status: "w-3", cost_mkd: "w-3", invoice: "w-12" },
  defaults: () => ({ date: todayISO() }),
  rows: { items: lineTotal("quantity", "unit_price_mkd", "total_price_mkd") },
  show: ["total_price_mkd"],
  derive: (v, changed) => {
    const rows = Array.isArray(v.items) ? v.items as Values[] : [];
    // the cost is the sum of the items (the server recomputes it the same way)
    return rows.length && (changed.includes("items") || changed.length === 0) ? { cost_mkd: dec(partsTotal(rows, "total_price_mkd")) } : undefined;
  },
  disabled: (name, v) => name === "cost_mkd" && Array.isArray(v.items) && (v.items as unknown[]).length > 0,
  filters: (name) => (name === "vendor" ? { vendor_category: "TIRES" } : undefined),
  panels: [{
    after: "items",
    render: (v) => <TotalsPanel parts={Array.isArray(v.items) && (v.items as unknown[]).length ? partsTotal(v.items, "total_price_mkd") : n(v.cost_mkd)} vat={VAT} />,
  }],
};

// ---------- service schedule, vehicle, fine, expense, documents ----------

const schedule: FormBehaviour = {
  // in halves like the employee: the vehicle beside the service's name, the active switch across; each interval beside
  // the reading at the last service (km for vehicles, hours for machinery), the last service's date beside how early
  // to warn
  sections: [
    { title: tr("Распоред"), fields: ["vehicle", "name", "active"] },
    { title: tr("Интервал и последен сервис"), fields: ["interval_km", "last_service_km", "interval_hours", "last_service_hours",
      "last_service_date", "due_soon_threshold"] },
  ],
  widths: { active: "w-12" },
  lookups: [{
    ...metricsLookup,
    apply: (data, v) => {
      const m = data as Metrics;
      const out: Values = {};
      if (m.category !== "EQUIPMENT" && blank(v.last_service_km)) out.last_service_km = m.odometer_km;
      if (m.category === "EQUIPMENT" && blank(v.last_service_hours)) out.last_service_hours = dec(m.hours_meter, 1);
      return out;
    },
  }],
  hidden: (name, _v, ctx) => {
    if (!metricsOf(ctx)) return false;
    if (isEquipment(ctx)) return name === "interval_km" || name === "last_service_km";
    return name === "interval_hours" || name === "last_service_hours";
  },
  hints: odometerCheck("last_service_km", (val, odo) => tr("Километражата од последниот сервис ({0}) не може да биде поголема од моменталната километража ({1}).", val, odo)),
};

/** What the vehicle's category measures: machinery runs on hours (meter and L/h), the others on km (odometer and
 * L/100 km), as the daily report and the service schedule count them. */
const KM_SIDE = new Set(["odometer_km", "avg_consumption_per_100km"]);
const HOURS_SIDE = new Set(["hours_meter", "avg_consumption_per_hr"]);

const vehicle: FormBehaviour = {
  // in halves like the employee: plates and category, make and model, year and colour, VIN and availability, the
  // photo across; the category's meter beside its consumption norm; capacity beside weight
  sections: [
    { title: tr("Возило"), fields: ["registration_plates", "category", "make", "model", "year", "color", "vin", "vehicle_status",
      "legal_entity", "photo"] },
    { title: tr("Мерачи и потрошувачка"), fields: ["odometer_km", "avg_consumption_per_100km", "hours_meter", "avg_consumption_per_hr"] },
    { title: tr("Носивост"), fields: ["loading_capacity_kg", "vehicle_weight_kg"] },
  ],
  widths: { photo: "w-12" },
  derive: (v, changed) => {
    if (!changed.includes("category")) return undefined;
    // the other norm is cleared, as the reference form does
    return v.category === "EQUIPMENT" ? { avg_consumption_per_100km: null } : { avg_consumption_per_hr: null };
  },
  // the other side's meter keeps its value (a hidden field is still sent as it is)
  hidden: (name, v) => (v.category === "EQUIPMENT" ? KM_SIDE.has(name) : HOURS_SIDE.has(name)),
  required: (name, v) => (v.category === "EQUIPMENT" ? name === "avg_consumption_per_hr" : name === "avg_consumption_per_100km"),
};

const fine: FormBehaviour = {
  // a new fine is due 8 days after today (reference FineForm)
  defaults: () => ({ date: todayISO(), due_date: addDays(todayISO(), 8) }),
};

const expense: FormBehaviour = {
  // in halves like the employee: who paid beside when, the kind beside the amount, the description and the receipt
  // across; then what it belongs to: the vehicle beside its travel order, the project across
  sections: [
    { title: tr("Трошок"), fields: ["driver", "date", "expense_type", "amount_mkd", "description", "receipt_photo", "legal_entity"] },
    { title: tr("Поврзано со"), fields: ["vehicle", "travel_order", "project"] },
  ],
  widths: { description: "w-12", receipt_photo: "w-12", project: "w-12" },
  defaults: () => ({ date: todayISO() }),
};

const documents: FormBehaviour = {
  // in halves like the employee: the vehicle beside the kind of document, its number beside its cost; who issued it
  // (a partner, or a name typed in); the validity in thirds (from, to, how many days ahead to warn); file and notes
  // across
  sections: [
    { title: tr("Документ"), fields: ["vehicle", "doc_type", "policy_number", "cost_mkd"] },
    { title: tr("Давател"), fields: ["provider_partner", "provider"] },
    { title: tr("Важење"), fields: ["start_date", "end_date", "due_soon_days"] },
    { title: tr("Датотека и белешки"), fields: ["file", "notes"] },
  ],
  widths: { start_date: "w-4", end_date: "w-4", due_soon_days: "w-4", file: "w-12", notes: "w-12" },
  // the section already says "provider": the two fields say which way it is given
  labels: { provider_partner: tr("Партнер"), provider: tr("Назив") },
  hints: (v) => (v.start_date && v.end_date && String(v.end_date) < String(v.start_date)
    ? { end_date: { tone: "danger", block: true, text: tr("Датумот на истек е пред датумот на почеток.") } } : {}),
};

/** A driver: their photo as a round picture (form and record page), as for an employee. */
const driver: FormBehaviour = {
  avatar: { field: "photo", name: (v) => String(v.name_surname ?? "") },
  // in halves like the employee: name beside birth date, phone beside e-mail; the HR profile across, the position
  // beside the daily wage; the licence's number beside its expiry, the scanned licence across
  sections: [
    { title: tr("Возач"), fields: ["name_surname", "date_of_birth", "phone_number", "email", "legal_entity"] },
    { title: tr("Работа"), fields: ["employee", "position", "daily_salary_mkd"] },
    { title: tr("Возачка дозвола"), fields: ["license_number", "license_expiry_date", "license_document"] },
  ],
  widths: { employee: "w-12", license_document: "w-12" },
};

export const FLEET_FORMS: Record<string, FormBehaviour> = {
  "fleet.drivers": driver,
  "fleet.reports": dailyReport,
  "fleet.travel_orders": travelOrder,
  "fleet.maintenance": maintenance,
  "fleet.wheels": wheels,
  "fleet.schedules": schedule,
  "fleet.vehicles": vehicle,
  "fleet.fines": fine,
  "fleet.expenses": expense,
  "fleet.documents": documents,
};

/** The daily report that closes a travel order (reference TravelOrderDailyReportForm): vehicle, driver and project
 * from the order, km start from the vehicle's odometer, km end from the order's total km, date from the trip. */
export function travelOrderReportDefaults(order: Values, odometer?: number): Values {
  const totalKm = n(order.total_km) || n(order.second_page_km);
  const start = odometer ?? 0;
  return {
    vehicle: idOf(order.vehicle), driver: idOf(order.driver), project: idOf(order.project), is_active: true,
    km_start: start, km_end: totalKm || null, km_worked: Math.max(0, totalKm - start),
    date: order.transport_end_date || order.transport_start_date || order.issue_date || todayISO(),
  };
}
