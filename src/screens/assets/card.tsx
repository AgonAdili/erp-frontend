/** An asset's card. At the top, what people open it for: its value (and how far it is depreciated), where it is
 * and who has it, and its sticker. Then what can be done with it next: activate a draft, move it, print its
 * label, dispose of it. Below, tabs: its data by topic, its value over time (the ledger and the depreciation plan),
 * where it has been and what each count found, documents, activity. `/:id/edit` opens the card with its form. */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ApiError } from "@/api/client";
import type { FieldMeta, ResourceMeta, Row } from "@/api/types";
import { usePrefs } from "@/app/prefs";
import { useSession } from "@/auth/session";
import { Meter } from "@/components/dashboard";
import { AlertTriangle, Copy, Pencil, Trash2 } from "@/components/icons";
import {
  Alert, Badge, Button, EmptyState, ErrorState, LinkButton, Menu, PageHeader, Panel, Skeleton, SkeletonPanel, statusTone, Tabs,
  useConfirm, useToast, type MenuEntry,
} from "@/components/ui";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { useDocumentTitle } from "@/layout/Page";
import { displayValue, formatDate, formatMoney, formatNumber, num, todayISO } from "@/lib/format";
import { routeFor, useDelete, useMeta, useRecord } from "@/meta/hooks";

import { ActionButton, actionApplies } from "../actions";
import { ChildTable } from "../extensions";
import { Activity, Attachments } from "../ResourceDetail";
import { ResourceFormDialog } from "../ResourceForm";
import { safeFrom } from "../ResourceScreen";
import { Barcode, CLOSED, CountIcon, DisposeIcon, MoveIcon, PinIcon, TagIcon } from "./common";
import { LabelsDialog } from "./labels";

interface Schedule {
  history: { year: number; amount: string }[];
  plan: { year: number; months: number; amount: string; accumulated: string; net_book_value: string }[];
  annual: string; monthly: string; blocking_reason: string | null; ends: number | null;
}
interface Timeline {
  transfers: { id: number; date: string; reference: string; status: string; status_display: string; reason: string;
    from_location: string; to_location: string; from_custodian: string; to_custodian: string; from_department: string;
    to_department: string; from_project: string; to_project: string }[];
  counts: { stocktake: number; code: string; name: string; date: string; status: string; found: string; found_display: string;
    actual_location: string; note: string; scanned: boolean }[];
  disposals: { id: number; date: string; kind: string; kind_display: string; status: string; status_display: string;
    proceeds: string; gain_loss: string; reason: string }[];
  draft_transfer: number | null;
  draft_disposal: number | null;
}
interface LedgerRow { id: number; entry_date: string; entry_type: string; entry_type_label?: string; amount: string; cost_after: string;
  accumulated_after: string; net_book_value_after: string; journal_entry: number | null; journal_entry_label?: string; description: string }

type Tab = "data" | "value" | "moves" | "docs" | "maint" | "activity" | "files";

const FOUND_TONE: Record<string, string> = { PRESENT: "go", WRONG_LOCATION: "caution", DAMAGED: "caution", MISSING: "stop", NOT_COUNTED: "neutral" };

// ── data by topic ────────────────────────────────────────────────────────────

const GROUPS: { title: string; fields: string[] }[] = [
  { title: tr("Набавка"), fields: ["acquisition_date", "supplier", "purchase_invoice", "acquisition_cost", "currency", "activation_date", "source_document"] },
  { title: tr("Амортизација"), fields: ["asset_class", "depreciation_group", "depreciation_method", "useful_life_months", "depreciation_start_date", "residual_value"] },
  { title: tr("Идентификација"), fields: ["serial_number", "manufacturer", "year_of_production", "registration_number", "vehicle", "quantity", "asset_category"] },
  { title: tr("Сметководство"), fields: ["cost_center", "depreciation_expense_account", "accumulated_depreciation_account"] },
];

function Value({ meta, row, name }: { meta: ResourceMeta; row: Row; name: string }) {
  const f = meta.fields.find((x) => x.name === name);
  if (!f) return null;
  const text = displayValue(row, name, f.type, f.decimal_places);
  if (!text) return <span className="muted-cell">{t.none}</span>;
  if (f.type === "fk" && f.related?.endpoint && row[name]) return <Link to={`${routeFor(f.related.endpoint)}/${String(row[name])}`}>{text}</Link>;
  return <span className={f.type === "decimal" ? "num" : undefined}>{text}</span>;
}

function DataTab({ meta, row }: { meta: ResourceMeta; row: Row }) {
  const has = (f: FieldMeta | undefined) => f && (f.type === "boolean" || displayValue(row, f.name, f.type));
  return (
    <div className="fa-data">
      {GROUPS.map((g) => {
        const fields = g.fields
          .filter((n) => !(n === "useful_life_months" && row.depreciation_method === "GROUP_RATE"))
          .map((n) => meta.fields.find((f) => f.name === n)).filter((f) => has(f)) as FieldMeta[];
        if (!fields.length) return null;
        return (
          <Panel key={g.title} title={g.title}>
            <dl className="fact-list">
              {fields.map((f) => <div key={f.name}><dt>{f.label}</dt><dd><Value meta={meta} row={row} name={f.name} /></dd></div>)}
            </dl>
          </Panel>
        );
      })}
      {row.notes ? <Panel title={tr("Белешки")}><p className="pre small" style={{ margin: 0 }}>{String(row.notes)}</p></Panel> : null}
    </div>
  );
}

// ── value: plan and ledger ───────────────────────────────────────────────────

function ValueTab({ meta, row }: { meta: ResourceMeta; row: Row }) {
  const schedule = useQuery({ queryKey: ["fa-schedule", row.id, row.version], queryFn: () => api.get<Schedule>(`${meta.endpoint}${row.id}/schedule/`) });
  const ledger = useQuery({ queryKey: ["fa-ledger", row.id, row.version], queryFn: () => api.get<LedgerRow[]>(`${meta.endpoint}${row.id}/ledger/`) });
  const typeLabel = useMeta("/api/v1/assets/ledger/").data?.fields.find((f) => f.name === "entry_type")?.choices ?? [];
  const s = schedule.data;
  const year = new Date().getFullYear();
  return (
    <div className="stack">
      <Panel title={tr("План на амортизација")} sub={s?.ends ? tr("целосно амортизирано во {0}", s.ends) : undefined} flush>
        {schedule.isLoading ? <Skeleton height={120} /> : !s ? null : (
          <>
            {s.blocking_reason && !CLOSED.includes(String(row.status)) ? <div style={{ padding: "0 16px 12px" }}><Alert tone="warning">{s.blocking_reason}</Alert></div> : null}
            {!s.history.length && !s.plan.length ? <EmptyState compact title={tr("Нема амортизација")} /> : (
              <div className="table-responsive table-wrap">
                <table className="table ea-table compact">
                  <thead><tr><th>{tr("Година")}</th><th>{tr("Вид")}</th><th className="num">{tr("Амортизација")}</th><th className="num">{tr("Сегашна вредност на крајот")}</th></tr></thead>
                  <tbody>
                    {s.history.map((h) => (
                      <tr key={`h${h.year}`}><td className="num">{h.year}</td><td><Badge tone="go" plain>{tr("книжено")}</Badge></td><td className="num">{formatMoney(h.amount)}</td><td /></tr>
                    ))}
                    {s.plan.map((p) => (
                      <tr key={`p${p.year}`} className={p.year === year ? "active-row" : undefined}>
                        <td className="num">{p.year}</td>
                        <td><span className="small muted">{p.months < 12 ? tr("план, {0} месеци", p.months) : tr("план")}</span></td>
                        <td className="num">{formatMoney(p.amount)}</td><td className="num">{formatMoney(p.net_book_value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Panel>
      <Panel title={tr("Картица на средството")} sub={tr("Секое движење на вредноста")} flush>
        {ledger.isLoading ? <Skeleton height={100} /> : !ledger.data?.length ? <EmptyState compact title={tr("Сè уште нема движења на вредноста")} /> : (
          <div className="table-responsive table-wrap">
            <table className="table ea-table compact">
              <thead><tr><th>{tr("Датум")}</th><th>{tr("Вид")}</th><th className="num">{tr("Износ")}</th><th className="num">{tr("Набавна")}</th>
                <th className="num">{tr("Исправка")}</th><th className="num">{tr("Сегашна")}</th><th>{tr("Налог")}</th></tr></thead>
              <tbody>{ledger.data.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap">{formatDate(l.entry_date)}</td>
                  <td>{typeLabel.find((c) => c.value === l.entry_type)?.label ?? l.entry_type}{l.description ? <div className="xs muted">{l.description}</div> : null}</td>
                  <td className="num">{formatMoney(l.amount)}</td><td className="num">{formatMoney(l.cost_after)}</td>
                  <td className="num">{formatMoney(l.accumulated_after)}</td><td className="num">{formatMoney(l.net_book_value_after)}</td>
                  <td>{l.journal_entry ? <Link to={`/accounting/journal-entries/${l.journal_entry}`}>{l.journal_entry_label ?? `#${l.journal_entry}`}</Link> : <span className="muted-cell">—</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

// ── movements and counts ─────────────────────────────────────────────────────

function change(from: string, to: string) {
  if (!to || from === to) return null;
  return <>{from ? <span className="muted">{from} → </span> : null}<strong>{to}</strong></>;
}

function MovesTab({ timeline }: { timeline?: Timeline }) {
  if (!timeline) return <SkeletonPanel height={160} />;
  type Item = { date: string; key: string; node: ReactNode };
  const items: Item[] = [
    ...timeline.transfers.map((tr_) => ({ date: tr_.date, key: `t${tr_.id}`, node: (
      <>
        <span className="t-icon"><MoveIcon aria-hidden /></span>
        <div className="t-head"><Link to={`/assets/transfers/${tr_.id}`}><strong>{tr("Пренос")}{tr_.reference ? ` ${tr_.reference}` : ""}</strong></Link> · {formatDate(tr_.date)}
          {tr_.status !== "CONFIRMED" ? <> <Badge tone={statusTone(tr_.status)}>{tr_.status_display}</Badge></> : null}</div>
        <ul className="change-list">
          {change(tr_.from_location, tr_.to_location) ? <li><span className="muted">{tr("Локација")}:</span> {change(tr_.from_location, tr_.to_location)}</li> : null}
          {change(tr_.from_custodian, tr_.to_custodian) ? <li><span className="muted">{tr("Задолжено лице")}:</span> {change(tr_.from_custodian, tr_.to_custodian)}</li> : null}
          {change(tr_.from_department, tr_.to_department) ? <li><span className="muted">{tr("Оддел")}:</span> {change(tr_.from_department, tr_.to_department)}</li> : null}
          {change(tr_.from_project, tr_.to_project) ? <li><span className="muted">{tr("Проект")}:</span> {change(tr_.from_project, tr_.to_project)}</li> : null}
        </ul>
        {tr_.reason ? <div className="t-body small">{tr_.reason}</div> : null}
      </>
    ) })),
    ...timeline.counts.map((c) => ({ date: c.date, key: `c${c.stocktake}`, node: (
      <>
        <span className="t-icon"><CountIcon aria-hidden /></span>
        <div className="t-head"><Link to={`/assets/stocktakes/${c.stocktake}`}><strong>{tr("Попис")} {c.code}</strong></Link> · {formatDate(c.date)}{" "}
          <Badge tone={FOUND_TONE[c.found] ?? "neutral"}>{c.found_display}</Badge>{c.scanned ? <span className="xs muted"> · {tr("скенирано")}</span> : null}</div>
        {c.actual_location ? <div className="t-body small">{tr("Пронајдено на: {0}", c.actual_location)}</div> : null}
        {c.note ? <div className="t-body small">{c.note}</div> : null}
      </>
    ) })),
    ...timeline.disposals.map((d) => ({ date: d.date, key: `d${d.id}`, node: (
      <>
        <span className="t-icon"><DisposeIcon aria-hidden /></span>
        <div className="t-head"><Link to={`/assets/disposals/${d.id}`}><strong>{d.kind_display}</strong></Link> · {formatDate(d.date)}{" "}
          <Badge tone={statusTone(d.status)}>{d.status_display}</Badge></div>
        {d.reason ? <div className="t-body small">{d.reason}</div> : null}
      </>
    ) })),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!items.length) return <Panel><EmptyState compact icon={MoveIcon} title={tr("Средството не е преместувано ниту попишувано")} /></Panel>;
  return <Panel><ol className="timeline">{items.map((i) => <li key={i.key}>{i.node}</li>)}</ol></Panel>;
}

// ── the card ─────────────────────────────────────────────────────────────────

function Where({ label, children }: { label: string; children: ReactNode }) {
  return <div className="fa-where-row"><dt>{label}</dt><dd>{children}</dd></div>;
}

export function AssetCard({ meta, id, edit = false }: { meta: ResourceMeta; id: string; edit?: boolean }) {
  const record = useRecord(meta.endpoint, id);
  const row = record.data;
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useSession();
  const { pushRecent } = usePrefs();
  const { confirm, dialog } = useConfirm();
  const remove = useDelete(meta.endpoint);
  const [tab, setTab] = useState<Tab>("data");
  const [editing, setEditing] = useState(edit);
  const [open, setOpen] = useState<"move" | "dispose" | "label" | null>(null);
  const transfersMeta = useMeta("/api/v1/assets/transfers/");
  const disposalsMeta = useMeta("/api/v1/assets/disposals/");
  const timeline = useQuery({ queryKey: ["fa-timeline", id, row?.version], queryFn: () => api.get<Timeline>(`${meta.endpoint}${id}/timeline/`), enabled: Boolean(row) });
  const draftDisposal = useRecord(disposalsMeta.data?.endpoint, timeline.data?.draft_disposal ?? undefined);
  const route = routeFor(meta.endpoint);
  const title = row ? String(row.asset_name ?? row._label) : "";
  useDocumentTitle(title ? `${title} — ${meta.title}` : meta.title_singular);
  useEffect(() => { if (row) pushRecent({ route: `${route}/${row.id}`, title: `${row.asset_code} — ${title}`, kind: meta.title_singular }); }, [row?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (record.isLoading) return <div className="stack"><Skeleton width="40%" height={28} /><SkeletonPanel height={200} /></div>;
  if (record.error || !row) return <ErrorState error={record.error} onRetry={() => void record.refetch()} />;

  const status = String(row.status ?? "");
  const closed = CLOSED.includes(status);
  const refresh = () => { for (const k of ["record", "list", "fa-timeline", "fa-schedule", "fa-ledger", "fa-dashboard", "history"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const act = (name: string) => meta.actions.find((a) => a.name === name && a.allowed !== false && actionApplies(a, row));
  const activate = act("activate"), deactivate = act("deactivate");
  const canMove = !closed && status !== "DRAFT" && Boolean(transfersMeta.data?.permissions.add) && can("accounting.asset_transfers.edit");
  const canDispose = !closed && status !== "DRAFT" && Boolean(disposalsMeta.data?.permissions.add) && !timeline.data?.draft_disposal;
  const canLabel = meta.permissions.edit || can("accounting.asset_stocktake.edit");
  const cost = num(row.acquisition_cost), accum = num(row.accumulated_depreciation), nbv = num(row.net_book_value);
  const pct = num(row.pct_depreciated);
  const lastCount = timeline.data?.counts[0];

  const onDelete = async () => {
    const ok = await confirm({ title: tr("Да се избрише „{0}“?", title), text: t.confirmDelete, confirmLabel: t.deleteRecord, danger: true });
    if (!ok) return;
    try {
      await remove.mutateAsync({ id: row.id, version: row.version });
      toast(tr("Записот е избришан."), "success", { description: title });
      navigate(route);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    }
  };
  const menu: MenuEntry[] = [
    ...(canDispose ? [{ label: tr("Отуѓи (продажба, расход, отпис)…"), icon: DisposeIcon, onSelect: () => setOpen("dispose") }] : []),
    ...(deactivate ? [{ label: deactivate.label, onSelect: () => document.getElementById("fa-act-deactivate")?.click() }] : []),
    ...(activate && status === "INACTIVE" ? [{ label: activate.label, onSelect: () => document.getElementById("fa-act-activate")?.click() }] : []),
    ...(meta.permissions.add ? [{ label: t.duplicate, icon: Copy, to: `${route}/new?copy=${row.id}`, separatorBefore: true }] : []),
    ...(meta.permissions.delete ? [{ label: t.deleteRecord, icon: Trash2, danger: true, separatorBefore: true, onSelect: () => void onDelete() }] : []),
  ];
  const leaveEdit = () => { if (edit) navigate(safeFrom(search.get("from")) ?? `${route}/${row.id}`, { replace: true }); };

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "data", label: tr("Податоци") },
    { key: "value", label: tr("Вредност и амортизација") },
    { key: "moves", label: tr("Движење и попис"), count: timeline.data ? timeline.data.transfers.length + timeline.data.counts.length || undefined : undefined },
    { key: "docs", label: tr("Документи") },
    ...(row.vehicle ? [{ key: "maint" as Tab, label: tr("Одржување") }] : []),
    { key: "activity", label: t.activity },
    { key: "files", label: t.attachments },
  ];

  return (
    <div className="stack">
      {dialog}
      <PageHeader back={{ to: route, label: tr("Регистар на основни средства") }} title={title}
        status={<Badge tone={statusTone(status)}>{displayValue(row, "status", "choice")}</Badge>}
        subtitle={<span className="fa-sub"><span className="mono">{String(row.asset_code)}</span>
          {row.asset_class ? <span>{String(row.asset_class_label ?? "")}</span> : null}
          {row.serial_number ? <span>{tr("Сер. бр.")} {String(row.serial_number)}</span> : null}</span>}
        actions={<>
          {canLabel && !closed ? <Button icon={TagIcon} onClick={() => setOpen("label")}>{tr("Етикета")}</Button> : null}
          {meta.permissions.edit ? <Button icon={Pencil} onClick={() => setEditing(true)}>{t.edit}</Button> : null}
          {menu.length ? <Menu label={t.moreActions} items={menu} /> : null}
          {status === "DRAFT" && activate ? <ActionButton meta={meta} action={activate} row={row} onDone={refresh} size="md" variant="primary" />
            : canMove ? <Button variant="primary" icon={MoveIcon} onClick={() => setOpen("move")}>{tr("Премести")}</Button> : null}
          <div style={{ display: "none" }}>
            {activate ? <ActionButton meta={meta} action={activate} row={row} onDone={refresh} domId="fa-act-activate" /> : null}
            {deactivate ? <ActionButton meta={meta} action={deactivate} row={row} onDone={refresh} domId="fa-act-deactivate" /> : null}
          </div>
        </>} />

      {closed ? <Alert tone="info" title={tr("Средството е исклучено од употреба")}>
        {tr("{0} на {1}. Податоците остануваат за евиденција.", displayValue(row, "status", "choice"), formatDate(row.disposal_date))}</Alert> : null}
      {status === "DRAFT" ? <Alert tone="info" title={tr("Средството е во нацрт")}>
        {tr("Проверете ги набавната вредност и амортизационата група, потоа активирајте го: дури тогаш се амортизира и влегува во попис.")}</Alert> : null}
      {status === "ACTIVE" && row.blocking_reason ? (
        <Alert tone="warning" title={tr("Не се амортизира")} action={meta.permissions.edit ? <Button size="sm" onClick={() => setEditing(true)}>{tr("Дополни")}</Button> : undefined}>
          {String(row.blocking_reason)}</Alert>
      ) : null}
      {timeline.data?.draft_transfer ? <Alert tone="info">{tr("Има пренос во нацрт што чека потврда.")}{" "}
        <Link to={`/assets/transfers/${timeline.data.draft_transfer}`}>{tr("Отвори го преносот")}</Link></Alert> : null}
      {draftDisposal.data && disposalsMeta.data ? (
        <Alert tone="warning" title={tr("Отуѓување во нацрт")} action={<div className="row-tight">
          <LinkButton size="sm" to={`/assets/disposals/${draftDisposal.data.id}`}>{tr("Отвори")}</LinkButton>
          {disposalsMeta.data.actions.filter((a) => a.name === "post_disposal" && actionApplies(a, draftDisposal.data!)).map((a) => (
            <ActionButton key={a.name} meta={disposalsMeta.data!} action={a} row={draftDisposal.data!} onDone={refresh} />
          ))}
        </div>}>
          {tr("{0} од {1} — сè уште не е книжено; средството е во регистарот додека не се книжи.", String(draftDisposal.data.kind_label ?? displayValue(draftDisposal.data, "kind", "choice")), formatDate(draftDisposal.data.disposal_date))}
        </Alert>
      ) : null}

      <div className="fa-hero">
        <section className="ea-panel fa-value" aria-label={tr("Вредност")}>
          <span className="ea-eyebrow">{tr("Сегашна вредност")}</span>
          <div className="fa-big num">{formatMoney(nbv)} <span className="fa-unit">MKD</span></div>
          <Meter value={pct} max={100} label={tr("Амортизирано")} />
          <dl className="fact-list">
            <div><dt>{tr("Набавна вредност")}</dt><dd className="num">{formatMoney(cost)}</dd></div>
            <div><dt>{tr("Амортизирано")}</dt><dd className="num">{formatMoney(accum)} · {formatNumber(pct, 1)} %</dd></div>
            {!closed && num(row.annual_depreciation) > 0 ? <div><dt>{tr("Амортизација годишно")}</dt><dd className="num">{formatMoney(row.annual_depreciation)}</dd></div> : null}
            {num(row.annual_rate) > 0 ? <div><dt>{tr("Стапка")}</dt><dd className="num">{formatNumber(row.annual_rate, 2)} %</dd></div> : null}
          </dl>
        </section>
        <section className="ea-panel fa-where" aria-label={tr("Каде е")}>
          <div className="ea-panel-head"><div className="ea-panel-ht"><h2 className="ea-panel-title">{tr("Каде е и кај кого")}</h2></div>
            {canMove ? <div className="ea-panel-acts"><Button size="sm" icon={MoveIcon} onClick={() => setOpen("move")}>{tr("Премести")}</Button></div> : null}</div>
          <dl>
            <Where label={tr("Локација")}>{row.asset_location ? <span className="row-tight"><PinIcon aria-hidden className="fa-ic" /><Value meta={meta} row={row} name="asset_location" /></span> : <span className="tone-warning">{tr("нема локација")}</span>}</Where>
            <Where label={tr("Задолжено лице")}>{row.custodian ? <Value meta={meta} row={row} name="custodian" /> : <span className="muted-cell">{t.none}</span>}</Where>
            <Where label={tr("Оддел")}><Value meta={meta} row={row} name="department" /></Where>
            <Where label={tr("Проект")}><Value meta={meta} row={row} name="project" /></Where>
          </dl>
          {lastCount ? <p className="xs muted">{tr("Последен попис: {0}, {1}", formatDate(lastCount.date), lastCount.found_display.toLowerCase())}</p> : null}
        </section>
        <section className="ea-panel fa-label" aria-label={tr("Етикета")}>
          <div className="ea-panel-head"><div className="ea-panel-ht"><h2 className="ea-panel-title">{tr("Етикета")}</h2></div></div>
          <Barcode value={String(row.barcode ?? "")} />
          {row.label_printed_at ? <p className="xs muted">{tr("Печатена на {0}", formatDate(row.label_printed_at))}</p>
            : !closed ? <p className="xs tone-warning row-tight"><AlertTriangle aria-hidden className="fa-ic" />{tr("Етикетата не е печатена")}</p> : null}
          {canLabel && !closed ? <Button size="sm" icon={TagIcon} onClick={() => setOpen("label")}>{row.label_printed_at ? tr("Печати повторно") : tr("Печати етикета")}</Button> : null}
        </section>
      </div>

      <Tabs<Tab> value={tab} onChange={setTab} tabs={tabs} label={title} />
      {tab === "data" ? <DataTab meta={meta} row={row} /> : null}
      {tab === "value" ? <ValueTab meta={meta} row={row} /> : null}
      {tab === "moves" ? <MovesTab timeline={timeline.data} /> : null}
      {tab === "docs" ? <ChildTable spec={{ path: "assets/documents", fk: "asset", label: tr("Документи") }} parent={row} /> : null}
      {tab === "maint" ? <ChildTable spec={{ path: "assets/maintenance-links", fk: "asset", label: tr("Одржување") }} parent={row} /> : null}
      {tab === "activity" ? <Panel><Activity meta={meta} row={row} /></Panel> : null}
      {tab === "files" ? <Panel><Attachments meta={meta} row={row} canEdit={(meta.permissions.attach ?? meta.permissions.edit) || can("*")} /></Panel> : null}

      {editing ? (
        <ResourceFormDialog meta={meta} row={row} title={`${t.edit}: ${title}`}
          onClose={() => { setEditing(false); void record.refetch(); leaveEdit(); }}
          onSaved={() => { setEditing(false); refresh(); leaveEdit(); }} />
      ) : null}
      {open === "move" && transfersMeta.data ? (
        <ResourceFormDialog meta={transfersMeta.data} title={tr("Премести: {0}", title)} hideFields={["asset"]}
          defaults={{ asset: row.id, transfer_date: todayISO() }} submitLabel={tr("Премести")}
          onClose={() => setOpen(null)}
          onSaved={async (tr_) => {
            setOpen(null);
            try {
              await api.post(`/assets/transfers/${tr_.id}/confirm/`, {});
              toast(tr("Средството е преместено."), "success");
            } catch (err) {
              toast(err instanceof ApiError ? err.message : String(err), "danger");
            }
            refresh();
          }} />
      ) : null}
      {open === "dispose" && disposalsMeta.data ? (
        <ResourceFormDialog meta={disposalsMeta.data} title={tr("Отуѓи: {0}", title)} hideFields={["asset"]}
          defaults={{ asset: row.id, disposal_date: todayISO(), kind: "SCRAP" }} submitLabel={tr("Подготви отуѓување")}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); refresh(); toast(tr("Отуѓувањето е подготвено; книжете го кога ќе биде проверено."), "success"); }} />
      ) : null}
      {open === "label" ? <LabelsDialog target={{ kind: "assets", ids: [row.id] }} onClose={() => { setOpen(null); refresh(); }} /> : null}
    </div>
  );
}
