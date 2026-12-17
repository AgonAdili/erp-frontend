/** Actions that are filled in as a whole form of another resource (reference app: separate pages for them).
 * Keyed "<resource key>:<action name>"; `ActionButton` uses them instead of its generic input dialog. */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";

import { api, ApiError, API_BASE, newIdempotencyKey } from "@/api/client";
import type { ActionMeta, Page, ResourceMeta, Row } from "@/api/types";
import { DateInput } from "@/components/inputs";
import { Alert, Button, ErrorState, Modal, Field, SkeletonPanel, Switch, useToast } from "@/components/ui";
import { useTrackTask } from "@/components/tasks";
import { travelOrderReportDefaults } from "@/forms/fleet";
import { idOf } from "@/forms/behaviour";
import { formatMoney, formatNumber, num, todayISO } from "@/lib/format";
import { MONTHS, t } from "@/i18n/mk";
import { useMeta } from "@/meta/hooks";
import { tr } from "@/i18n";

import { ResourceForm } from "./ResourceForm";
import { FxRevaluation, OpeningBalanceImport, TemplateCalculate, YearEnd } from "./periodEnd";

export interface ActionFormProps {
  meta: ResourceMeta;
  action: ActionMeta;
  row?: Row;
  onDone?: (result: unknown) => void;
  size?: "sm" | "md";
  domId?: string;
  variant?: "primary" | "default";
}

/** Closing a travel order = its daily report, started from the order (reference TravelOrderDailyReportForm). */
function CompleteTravelOrder({ meta, action, row, onDone, size, domId, variant }: ActionFormProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={domId} size={size} variant={variant} onClick={() => setOpen(true)}>{action.label}</Button>
      {open && row ? (
        <Modal size="lg" title={action.label} onClose={() => setOpen(false)}>
          <CompleteTravelOrderForm meta={meta} row={row} onClose={() => setOpen(false)} onDone={onDone} />
        </Modal>
      ) : null}
    </>
  );
}

function CompleteTravelOrderForm({ meta, row, onClose, onDone }: { meta: ResourceMeta; row: Row; onClose: () => void; onDone?: (r: unknown) => void }) {
  const reportMeta = useMeta(`${API_BASE}/fleet/daily-reports/`);
  const vehicle = idOf(row.vehicle);
  const metrics = useQuery({
    queryKey: ["vehicle-metrics", vehicle],
    queryFn: () => api.get<{ odometer_km: number }>(`/assets/vehicles/${vehicle}/metrics/`),
    enabled: Boolean(vehicle),
  });
  const toast = useToast();
  if (reportMeta.isLoading || metrics.isLoading) return <SkeletonPanel />;
  if (reportMeta.error || !reportMeta.data) return <ErrorState error={reportMeta.error} />;
  return (
    <>
      <p className="small muted" style={{ marginBottom: 12 }}>
        {tr("Возилото и возачот се од патниот налог. Почетната километража е моменталната на возилото, крајната е вкупно поминатите километри од налогот. Ако за возилото веќе постои извештај за истиот ден, тој се дополнува.")}
      </p>
      <ResourceForm meta={reportMeta.data} compact locked={["vehicle", "driver"]}
        defaults={travelOrderReportDefaults(row, metrics.data?.odometer_km)}
        submitLabel={tr("Затвори го патниот налог")}
        submitTo={(data) => api.post<Row>(`${meta.endpoint}${row.id}/complete/`, data,
          { version: (row.version as number | undefined) ?? null, idempotencyKey: newIdempotencyKey() })}
        onSaved={(saved) => { toast(`${tr("Патниот налог е затворен")}: ${t.done.toLowerCase()}`, "success"); onClose(); onDone?.(saved); }}
        onCancel={onClose} />
    </>
  );
}

interface EmployeeOption { id: number; full_name?: string; _label?: string; department?: number | null; department_label?: string }

/** Payroll for many employees: a checklist of active employees by department with select all / none / a whole
 * department (reference payroll_generate_bulk), then the background job. */
function GeneratePayrolls({ meta, action, size, domId, variant }: ActionFormProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={domId} size={size} variant={variant} onClick={() => setOpen(true)}>{action.label}</Button>
      {open ? (
        <Modal size="lg" title={action.label} onClose={() => setOpen(false)}>
          <GeneratePayrollsForm meta={meta} onClose={() => setOpen(false)} />
        </Modal>
      ) : null}
    </>
  );
}

function GeneratePayrollsForm({ meta, onClose }: { meta: ResourceMeta; onClose: () => void }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const track = useTrackTask();
  const q = useQuery({
    queryKey: ["payroll-generate-employees"],
    queryFn: () => api.get<Page<EmployeeOption>>("/people/employees/", { status: "ACTIVE", page_size: 500, ordering: "surname" }),
  });
  const employees = q.data?.results ?? [];
  const groups = new Map<string, EmployeeOption[]>();
  for (const e of employees) {
    const k = e.department_label || tr("Без одделение");
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const toggle = (ids: number[], on: boolean) => setPicked((s) => {
    const n = new Set(s);
    ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
    return n;
  });
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post<{ task_id: string }>(`${meta.endpoint}generate/`, { year, month, employees: [...picked] },
        { idempotencyKey: newIdempotencyKey() });
      track(res.task_id, tr("Генерирање плати"));
      toast(tr("Платите се генерираат во позадина"), "success");
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (q.isLoading) return <SkeletonPanel />;
  if (q.error) return <ErrorState error={q.error} />;
  return (
    <div className="stack">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="row">
        <Field label={t.year} htmlFor="gp-year"><input id="gp-year" className="form-control num" type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 110 }} /></Field>
        <Field label={t.month} htmlFor="gp-month">
          <select id="gp-month" className="form-control" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </Field>
      </div>
      <div className="row-tight">
        <Button size="sm" onClick={() => toggle(employees.map((e) => e.id), true)}>{tr("Избери ги сите")}</Button>
        <Button size="sm" onClick={() => setPicked(new Set())}>{tr("Откажи го изборот")}</Button>
        <span className="small muted">{tr("{0} од {1} избрани", picked.size, employees.length)}</span>
      </div>
      {[...groups.entries()].map(([dept, list]) => (
        <section key={dept} className="form-section">
          <h3 className="section-title">
            {dept}
            <Button size="sm" variant="ghost" onClick={() => toggle(list.map((e) => e.id), !list.every((e) => picked.has(e.id)))}>
              {list.every((e) => picked.has(e.id)) ? tr("Откажи го одделението") : tr("Избери го одделението")}
            </Button>
          </h3>
          <div className="form-grid">
            {list.map((e) => (
              <label key={e.id} className="ea-check w-6">
                <input type="checkbox" checked={picked.has(e.id)} onChange={(ev) => toggle([e.id], ev.target.checked)} />
                {e.full_name || e._label}
              </label>
            ))}
          </div>
        </section>
      ))}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose}>{t.cancel}</Button>
        <Button variant="primary" busy={busy} disabled={!picked.size} onClick={() => void submit()}>
          {tr("Генерирај {0} плати", picked.size)}
        </Button>
      </div>
    </div>
  );
}

interface ReceivedLine { po_item: number; description: string; ordered: string; received: string }
interface ReceiptLine { po_item: number; quantity_received: string; quantity_accepted: string; condition: string; notes: string; accepted_touched?: boolean }

const ITEM_CONDITIONS: [string, string][] = [["GOOD", tr("Исправно")], ["DAMAGED", tr("Оштетено")], ["WRONG", tr("Погрешна ставка")]];
const RECEIPT_CONDITIONS: [string, string][] = [["GOOD", tr("Исправно")], ["DAMAGED", tr("Оштетено")], ["PARTIAL", tr("Делумно")], ["WRONG_MATERIAL", tr("Погрешен материјал")]];

/** A delivery against the order (reference GRN form): every order line with ordered and already received, what
 * came now and what is accepted (follows the received quantity until changed), condition and notes. */
function ReceiveGoods({ meta, action, row, onDone, size, domId, variant }: ActionFormProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={domId} size={size} variant={variant} onClick={() => setOpen(true)}>{action.label}</Button>
      {open && row ? (
        <Modal size="lg" title={`${action.label}: ${String(row.po_number ?? "")}`} onClose={() => setOpen(false)}>
          <ReceiveGoodsForm meta={meta} row={row} onClose={() => setOpen(false)} onDone={onDone} />
        </Modal>
      ) : null}
    </>
  );
}

function nowLocal(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function ReceiveGoodsForm({ meta, row, onClose, onDone }: { meta: ResourceMeta; row: Row; onClose: () => void; onDone?: (r: unknown) => void }) {
  const q = useQuery({ queryKey: ["po-received", row.id], queryFn: () => api.get<ReceivedLine[]>(`${meta.endpoint}${row.id}/received/`) });
  const [head, setHead] = useState({ delivery_note_number: "", received_at: nowLocal(), delivery_location: String(row.delivery_address ?? ""),
    condition: "GOOD", quality_comment: "" });
  const [lines, setLines] = useState<ReceiptLine[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const list: ReceiptLine[] = lines ?? (q.data ?? []).map((l) => ({ po_item: l.po_item, quantity_received: "0", quantity_accepted: "0", condition: "GOOD", notes: "" }));
  const set = (i: number, patch: Partial<ReceiptLine>) => setLines(list.map((l, j) => {
    if (j !== i) return l;
    const next = { ...l, ...patch };
    if ("quantity_accepted" in patch) next.accepted_touched = true;
    else if ("quantity_received" in patch && !l.accepted_touched) next.quantity_accepted = next.quantity_received;
    return next;
  }));
  const remaining = (l: ReceivedLine) => Math.max(0, num(l.ordered) - num(l.received));
  const receiveAll = () => setLines(list.map((l, i) => {
    const left = remaining(q.data![i]);
    return { ...l, quantity_received: String(left), quantity_accepted: String(left), accepted_touched: false };
  }));
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post(`${meta.endpoint}${row.id}/receive/`, {
        ...head, received_at: head.received_at ? new Date(head.received_at).toISOString() : undefined,
        lines: list.filter((l) => num(l.quantity_received) > 0).map(({ accepted_touched: _t, ...l }) => l),
      }, { version: (row.version as number | undefined) ?? null, idempotencyKey: newIdempotencyKey() });
      toast(tr("Приемницата е внесена"), "success");
      onClose();
      onDone?.(res);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (q.isLoading) return <SkeletonPanel />;
  if (q.error) return <ErrorState error={q.error} />;
  const any = list.some((l) => num(l.quantity_received) > 0);
  return (
    <div className="stack">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="form-grid">
        <div className="w-6"><Field label={tr("Број на испратница")} htmlFor="gr-dn"><input id="gr-dn" className="form-control" value={head.delivery_note_number} onChange={(e) => setHead({ ...head, delivery_note_number: e.target.value })} /></Field></div>
        <div className="w-6"><Field label={tr("Примено на")} htmlFor="gr-at" required><DateInput id="gr-at" withTime value={head.received_at} onChange={(v) => setHead({ ...head, received_at: v ?? "" })} /></Field></div>
        <div className="w-6"><Field label={tr("Место на испорака")} htmlFor="gr-loc"><input id="gr-loc" className="form-control" value={head.delivery_location} onChange={(e) => setHead({ ...head, delivery_location: e.target.value })} /></Field></div>
        <div className="w-6"><Field label={tr("Општа состојба")} htmlFor="gr-cond">
          <select id="gr-cond" className="form-control" value={head.condition} onChange={(e) => setHead({ ...head, condition: e.target.value })}>
            {RECEIPT_CONDITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></Field></div>
        <div className="w-12"><Field label={tr("Коментар за квалитет")} htmlFor="gr-qc"><textarea id="gr-qc" className="form-control" value={head.quality_comment} onChange={(e) => setHead({ ...head, quality_comment: e.target.value })} /></Field></div>
      </div>
      <div className="row-tight"><Button size="sm" onClick={receiveAll}>{tr("Прими ги сите преостанати количини")}</Button></div>
      <div className="table-responsive table-wrap">
        <table className="table ea-table compact">
          <thead><tr><th>{tr("Ставка")}</th><th className="num">{tr("Нарачано")}</th><th className="num">{tr("Веќе примено")}</th>
            <th className="num">{tr("Примено сега")}</th><th className="num">{tr("Прифатено")}</th><th>{tr("Состојба")}</th><th>{tr("Белешка")}</th></tr></thead>
          <tbody>
            {(q.data ?? []).map((src, i) => (
              <tr key={src.po_item}>
                <td>{src.description}</td><td className="num">{formatNumber(src.ordered)}</td><td className="num">{formatNumber(src.received)}</td>
                <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} aria-label={`${src.description}: ${tr("примено")}`}
                  value={list[i].quantity_received} onChange={(e) => set(i, { quantity_received: e.target.value.replace(",", ".") })} />
                  {num(list[i].quantity_received) > remaining(src) ? <div className="xs tone-warning">{tr("повеќе од нарачаното")}</div> : null}</td>
                <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} aria-label={`${src.description}: ${tr("прифатено")}`}
                  value={list[i].quantity_accepted} onChange={(e) => set(i, { quantity_accepted: e.target.value.replace(",", ".") })} /></td>
                <td><select className="form-control sm" value={list[i].condition} aria-label={`${src.description}: ${tr("состојба")}`} onChange={(e) => set(i, { condition: e.target.value })}>
                  {ITEM_CONDITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
                <td><input className="form-control sm" value={list[i].notes} aria-label={`${src.description}: ${tr("белешка")}`} onChange={(e) => set(i, { notes: e.target.value })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose}>{t.cancel}</Button>
        <Button variant="primary" busy={busy} disabled={!any} onClick={() => void submit()}>{tr("Внеси приемница")}</Button>
      </div>
    </div>
  );
}

interface RfqSupplier { id: number; name: string; response_status: string }
interface RequestLine { id: number; line_number: number; material_name: string; quantity_requested: string; quantity_approved: string | null;
  unit: string; item: number | null }
interface QuoteLine { material_request_item: number; description: string; quantity: string; unit: string; unit_price: string; vat_rate: string; item: number | null }

/** A supplier's offer entered on its RFQ: only the invited suppliers to choose from (those who already answered
 * marked), the request's lines with their quantities to price (a line left without a price was not offered), the
 * terms, and the totals as they are typed. */
function RegisterQuotation({ meta, action, row, onDone, size, domId, variant }: ActionFormProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={domId} size={size} variant={variant} onClick={() => setOpen(true)}>{action.label}</Button>
      {open && row ? (
        <Modal size="lg" title={`${action.label}: ${String(row.rfq_number ?? "")}`} onClose={() => setOpen(false)}>
          <RegisterQuotationForm meta={meta} row={row} onClose={() => setOpen(false)} onDone={onDone} />
        </Modal>
      ) : null}
    </>
  );
}

function RegisterQuotationForm({ meta, row, onClose, onDone }: { meta: ResourceMeta; row: Row; onClose: () => void; onDone?: (r: unknown) => void }) {
  const rfq = useQuery({ queryKey: ["record", meta.endpoint, String(row.id)], queryFn: () => api.get<Row>(`${meta.endpoint}${row.id}/`) });
  const mrId = idOf(rfq.data?.material_request);
  const mr = useQuery({ queryKey: ["record", `${API_BASE}/procurement/requests/`, String(mrId)],
    queryFn: () => api.get<Row>(`/procurement/requests/${mrId}/`), enabled: Boolean(mrId) });
  const [head, setHead] = useState({ supplier: "", offer_date: todayISO(), valid_until: "", delivery_time: "", payment_terms: "",
    transport_included: false, warranty_notes: "" });
  const [lines, setLines] = useState<QuoteLine[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const suppliers = (rfq.data?.suppliers as RfqSupplier[] | undefined) ?? [];
  const list: QuoteLine[] = lines ?? ((mr.data?.items as RequestLine[] | undefined) ?? []).map((l) => ({
    material_request_item: l.id, description: l.material_name, quantity: String(l.quantity_approved ?? l.quantity_requested),
    unit: l.unit, unit_price: "", vat_rate: "18", item: l.item }));
  const set = (i: number, patch: Partial<QuoteLine>) => setLines(list.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const priced = list.filter((l) => num(l.unit_price) > 0 && num(l.quantity) > 0);
  const net = priced.reduce((t, l) => t + num(l.quantity) * num(l.unit_price), 0);
  const gross = priced.reduce((t, l) => t + num(l.quantity) * num(l.unit_price) * (1 + num(l.vat_rate) / 100), 0);
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post(`${meta.endpoint}${row.id}/register-quotation/`, {
        ...head, supplier: Number(head.supplier), valid_until: head.valid_until || null,
        items: priced.map(({ item, ...l }) => ({ ...l, ...(item ? { item } : {}) })),
      }, { idempotencyKey: newIdempotencyKey() });
      toast(tr("Понудата е внесена"), "success");
      onClose();
      onDone?.(res);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (rfq.isLoading || mr.isLoading) return <SkeletonPanel />;
  if (rfq.error || mr.error) return <ErrorState error={rfq.error ?? mr.error} />;
  if (!suppliers.length) return <Alert tone="warning">{tr("Во барањето за понуда нема поканети добавувачи.")}</Alert>;
  const text = (name: keyof typeof head, label: string, w = "w-6") => (
    <div className={w}><Field label={label} htmlFor={`rq-${name}`}>
      <input id={`rq-${name}`} className="form-control" value={String(head[name])} onChange={(e) => setHead({ ...head, [name]: e.target.value })} />
    </Field></div>
  );
  return (
    <div className="stack">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="form-grid">
        <div className="w-6"><Field label={tr("Добавувач")} htmlFor="rq-supplier" required help={tr("Само поканетите добавувачи")}>
          <select id="rq-supplier" className="form-control" value={head.supplier} onChange={(e) => setHead({ ...head, supplier: e.target.value })}>
            <option value="">{t.choose}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{s.response_status === "OFFER_RECEIVED" ? ` — ${tr("веќе има понуда")}` : ""}</option>
            ))}
          </select></Field></div>
        <div className="w-3"><Field label={tr("Датум на понуда")} htmlFor="rq-date" required>
          <DateInput id="rq-date" value={head.offer_date} onChange={(v) => setHead({ ...head, offer_date: v ?? "" })} /></Field></div>
        <div className="w-3"><Field label={tr("Важи до")} htmlFor="rq-valid">
          <DateInput id="rq-valid" value={head.valid_until} onChange={(v) => setHead({ ...head, valid_until: v ?? "" })} /></Field></div>
        {text("delivery_time", tr("Рок на испорака"), "w-4")}
        {text("payment_terms", tr("Услови за плаќање"), "w-4")}
        <div className="w-4 ea-field" style={{ justifyContent: "flex-end" }}>
          <Switch id="rq-transport" checked={head.transport_included} onChange={(v) => setHead({ ...head, transport_included: Boolean(v) })} label={tr("Превозот е вклучен")} />
        </div>
      </div>
      <p className="small muted">{tr("Внесете ја единечната цена за секоја понудена ставка; ставка без цена не е понудена.")}</p>
      <div className="table-responsive table-wrap">
        <table className="table ea-table compact">
          <thead><tr><th>{tr("Ставка")}</th><th className="num">{tr("Количина")}</th><th>{tr("Ед. мера")}</th>
            <th className="num">{tr("Ед. цена без ДДВ")}</th><th className="num">{tr("ДДВ %")}</th><th className="num">{tr("Вкупно со ДДВ")}</th></tr></thead>
          <tbody>
            {list.map((l, i) => (
              <tr key={l.material_request_item}>
                <td>{l.description}</td>
                <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} aria-label={`${l.description}: ${tr("количина")}`}
                  value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value.replace(",", ".") })} /></td>
                <td>{l.unit}</td>
                <td><input className="form-control sm num" inputMode="decimal" style={{ width: 110 }} aria-label={`${l.description}: ${tr("единечна цена")}`}
                  value={l.unit_price} onChange={(e) => set(i, { unit_price: e.target.value.replace(",", ".") })} /></td>
                <td><input className="form-control sm num" inputMode="decimal" style={{ width: 64 }} aria-label={`${l.description}: ${tr("ДДВ стапка")}`}
                  value={l.vat_rate} onChange={(e) => set(i, { vat_rate: e.target.value.replace(",", ".") })} /></td>
                <td className="num">{num(l.unit_price) > 0 ? formatMoney(num(l.quantity) * num(l.unit_price) * (1 + num(l.vat_rate) / 100)) : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th colSpan={5} className="num">{tr("Без ДДВ")}</th><td className="num">{formatMoney(net)}</td></tr>
            <tr><th colSpan={5} className="num">{tr("Вкупно со ДДВ")}</th><td className="num"><strong>{formatMoney(gross)}</strong></td></tr>
          </tfoot>
        </table>
      </div>
      <Field label={tr("Гаранција и белешки")} htmlFor="rq-warranty">
        <textarea id="rq-warranty" className="form-control" value={head.warranty_notes} onChange={(e) => setHead({ ...head, warranty_notes: e.target.value })} />
      </Field>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose}>{t.cancel}</Button>
        <Button variant="primary" busy={busy} disabled={!head.supplier || !head.offer_date || !priced.length} onClick={() => void submit()}>
          {tr("Внеси понуда")}
        </Button>
      </div>
    </div>
  );
}

interface ClassifyOption { value: string; label: string; reason_required: boolean }

/** Classifying an offer request (reference classify cards): only the next steps of its status, a reason
 * required for "not suitable" and "rejected internally". */
function ClassifyRequest({ meta, action, row, onDone, size, domId, variant }: ActionFormProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={domId} size={size} variant={variant} onClick={() => setOpen(true)}>{action.label}</Button>
      {open && row ? (
        <Modal title={action.label} onClose={() => setOpen(false)}>
          <ClassifyForm meta={meta} row={row} onClose={() => setOpen(false)} onDone={onDone} />
        </Modal>
      ) : null}
    </>
  );
}

function ClassifyForm({ meta, row, onClose, onDone }: { meta: ResourceMeta; row: Row; onClose: () => void; onDone?: (r: unknown) => void }) {
  const q = useQuery({ queryKey: ["classify-options", row.id, row.version],
    queryFn: () => api.get<{ options: ClassifyOption[] }>(`${meta.endpoint}${row.id}/classify-options/`) });
  const [status, setStatus] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const chosen = q.data?.options.find((o) => o.value === status);
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post(`${meta.endpoint}${row.id}/classify/`, { status, reason },
        { version: (row.version as number | undefined) ?? null, idempotencyKey: newIdempotencyKey() });
      toast(`${chosen?.label ?? ""}: ${t.done.toLowerCase()}`, "success");
      onClose();
      onDone?.(res);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (q.isLoading) return <SkeletonPanel />;
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data?.options.length) return <Alert tone="info">{tr("Барањето нема следни чекори.")}</Alert>;
  return (
    <div className="stack">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="stack-sm" role="radiogroup" aria-label={tr("Класификација")}>
        {q.data.options.map((o) => (
          <label key={o.value} className="ea-check">
            <input type="radio" name="classify" value={o.value} checked={status === o.value} onChange={() => setStatus(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
      <Field label={tr("Причина")} required={chosen?.reason_required} htmlFor="cl-reason"
        help={chosen?.reason_required ? undefined : tr("Незадолжително")}>
        <textarea id="cl-reason" className="form-control" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose}>{t.cancel}</Button>
        <Button variant="primary" busy={busy} disabled={!status || (chosen?.reason_required && !reason.trim())} onClick={() => void submit()}>
          {chosen ? chosen.label : tr("Изберете класификација")}
        </Button>
      </div>
    </div>
  );
}

export const ACTION_FORMS: Record<string, ComponentType<ActionFormProps>> = {
  "offers.requests:classify": ClassifyRequest,
  "procurement.purchase_orders:receive": ReceiveGoods,
  "procurement.rfq:register_quotation": RegisterQuotation,
  "fleet.travel_orders:complete": CompleteTravelOrder,
  "hr.payroll:generate": GeneratePayrolls,
  // Книжење phase 5
  "accounting.posting_templates:calculate": TemplateCalculate,
  "accounting.journal_entries:opening_balance": OpeningBalanceImport,
  "accounting.fiscal_years:year_end": YearEnd,
  // Книжење phase 6
  "accounting.journal_entries:fx_revaluation": FxRevaluation,
};
