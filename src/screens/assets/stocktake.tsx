/** The stocktake (попис): one screen for the whole count.
 *
 * At the top, how far the count is. While it is open, the scanner: say where you are (pick the location, or scan
 * the sticker on its door), then scan the assets' stickers, with a handheld scanner, the camera or by typing the
 * number. Each scan answers at once, with a colour and a sound: found, found somewhere else, damaged, not on the
 * list, already counted, disposed of, unknown. The last scans can be undone. Below, the count sheet with a filter per
 * finding, where an asset is also marked by hand. Closing says what will happen (the uncounted become missing,
 * assets found elsewhere move there); afterwards the missing ones get draft disposals with one click, and the
 * signed count sheet prints as a PDF. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ApiError, openInNewTab } from "@/api/client";
import type { ResourceMeta, Row } from "@/api/types";
import { RelatedSelect } from "@/components/inputs";
import { FileText, MoreHorizontal, Pencil, Search, Trash2 } from "@/components/icons";
import {
  Alert, Badge, Button, EmptyState, ErrorState, IconButton, Menu, Modal, PageHeader, Panel, Segmented, Skeleton, SkeletonPanel,
  statusTone, Switch, useConfirm, useToast, type MenuEntry,
} from "@/components/ui";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { useDocumentTitle } from "@/layout/Page";
import { displayValue, formatDate, formatMoney, formatNumber } from "@/lib/format";
import { routeFor, useDelete, useRecord } from "@/meta/hooks";

import { ActionButton, actionApplies } from "../actions";
import { ResourceFormDialog } from "../ResourceForm";
import { ResourceList } from "../ResourceList";
import { CountIcon, PinIcon, TagIcon, UndoIcon } from "./common";
import { LabelsDialog } from "./labels";
import { CameraView, ScanField, ScanIcon, signal, SoundOff, SoundOn, useWedgeScanner, type Feedback } from "./scanner";

interface Summary {
  lines: number; counted: number; not_counted: number; present: number; missing: number; wrong_location: number; damaged: number;
  unexpected: number; scanned: number; pct: number; missing_value: string;
}
interface SheetLine {
  id: number; asset: number; asset_code: string; asset_name: string; barcode: string; expected_location: number | null;
  expected_location_label: string; expected_custodian_label: string; found: string; found_display: string;
  actual_location: number | null; actual_location_label: string; book_value: string; condition_note: string;
  is_unexpected: boolean; scanned: boolean; counted_at: string | null; counted_by: string;
}
interface ScanResult {
  result: "location" | "present" | "moved" | "damaged" | "duplicate" | "closed" | "unknown";
  code: string; unexpected?: boolean;
  location?: { id: number; code: string; name: string; label: string };
  asset?: { id: number; asset_code: string; asset_name: string; status_display: string; location: string; custodian: string; disposal_date: string | null };
  line?: { id: number; found: string; found_display: string; expected_location_label: string; actual_location_label: string };
  progress?: Summary;
}
interface Scan { at: number; res: ScanResult; undone?: boolean }

const OPEN = ["DRAFT", "COUNTING"];
const FOUND_TONE: Record<string, string> = { PRESENT: "go", WRONG_LOCATION: "caution", DAMAGED: "caution", MISSING: "stop", NOT_COUNTED: "neutral" };
const LOCATIONS = { endpoint: "/api/v1/assets/locations/", resource: "accounting.asset_setup" };

function feedbackOf(r: ScanResult): Feedback {
  if (r.result === "present") return r.unexpected ? "warn" : "ok";
  if (r.result === "location") return "info";
  if (r.result === "moved" || r.result === "damaged" || r.result === "duplicate") return "warn";
  return "error";
}

function headline(r: ScanResult): { title: string; text: string } {
  const a = r.asset;
  switch (r.result) {
    case "location": return { title: tr("Сега пописувате: {0}", r.location?.label ?? ""), text: tr("Скенирајте ги средствата во оваа локација.") };
    case "present": return r.unexpected
      ? { title: tr("Пронајдено — не беше на листата"), text: tr("Додадено во пописот. Евидентирана локација: {0}", a?.location || t.none) }
      : { title: tr("Пронајдено"), text: a?.custodian ? tr("Задолжено лице: {0}", a.custodian) : "" };
    case "moved": return { title: tr("Пронајдено на друга локација"), text: tr("Евидентирано во „{0}“; пронајдено во „{1}“. При затворање ќе се премести.", r.line?.expected_location_label || t.none, r.line?.actual_location_label ?? "") };
    case "damaged": return { title: tr("Евидентирано како оштетено"), text: tr("Опишете ја штетата во листата подолу.") };
    case "duplicate": return { title: tr("Веќе попишано"), text: tr("Ова средство е веќе попишано ({0}).", r.line?.found_display?.toLowerCase() ?? "") };
    case "closed": return { title: tr("Средството е отуѓено"), text: tr("{0} на {1}; не треба да е тука. Известете го сметководството.", a?.status_display ?? "", formatDate(a?.disposal_date)) };
    default: return { title: tr("Непознат бар-код"), text: tr("„{0}“ не е етикета на средство од оваа фирма.", r.code) };
  }
}

// ── the scanner panel ────────────────────────────────────────────────────────

function Scanner({ stocktake, onScanned }: { stocktake: Row; onScanned: (r: ScanResult) => void }) {
  const toast = useToast();
  // where the counter is stays through a refresh of the page (per count, for this browser tab)
  const whereKey = `eacore.fa.where.${stocktake.id}`;
  const [where, setWhereState] = useState<{ id: number; label: string } | null>(() => {
    try {
      const saved = window.sessionStorage.getItem(whereKey);
      if (saved) return JSON.parse(saved) as { id: number; label: string };
    } catch { /* ignore */ }
    return stocktake.location ? { id: Number(stocktake.location), label: String(stocktake.location_label ?? "") } : null;
  });
  const whereRef = useRef(where);
  const setWhere = (w: { id: number; label: string } | null) => {
    whereRef.current = w;
    setWhereState(w);
    try { if (w) window.sessionStorage.setItem(whereKey, JSON.stringify(w)); else window.sessionStorage.removeItem(whereKey); } catch { /* ignore */ }
  };
  const [damaged, setDamagedState] = useState(false);
  const damagedRef = useRef(false);
  const setDamaged = (v: boolean) => { damagedRef.current = v; setDamagedState(v); };
  const [sound, setSound] = useState(() => window.localStorage.getItem("eacore.fa.sound") !== "0");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<ScanResult | null>(null);
  const [flash, setFlash] = useState<Feedback | null>(null);
  const [full, setFull] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const scan = (code: string) => {
    // scans are sent one after another, in the order they were read
    queue.current = queue.current.then(async () => {
      setBusy(true);
      try {
        const res = await api.post<ScanResult>(`/assets/stocktakes/${stocktake.id}/scan/`, { code, location: whereRef.current?.id ?? null, damaged: damagedRef.current });
        if (res.result === "location" && res.location) setWhere({ id: res.location.id, label: res.location.label });
        if (res.result === "damaged") setDamaged(false);
        const fb = feedbackOf(res);
        signal(fb, sound);
        setLast(res);
        setFlash(fb);
        window.setTimeout(() => setFlash(null), 700);
        onScanned(res);
      } catch (err) {
        signal("error", sound);
        toast(err instanceof ApiError ? err.message : String(err), "danger");
      } finally {
        setBusy(false);
      }
    });
  };
  useWedgeScanner(scan);
  const h = last ? headline(last) : null;
  const fb = last ? feedbackOf(last) : null;
  return (
    <section className={`ea-panel fa-scanner${full ? " is-full" : ""}`} aria-label={tr("Скенирање")}>
      <div className="fa-scanner-head">
        <h2 className="ea-panel-title row-tight"><ScanIcon aria-hidden className="fa-ic" />{tr("Скенирање")}</h2>
        <span className="spacer" />
        <IconButton label={sound ? tr("Исклучи звук") : tr("Вклучи звук")} icon={sound ? SoundOn : SoundOff}
          onClick={() => { setSound(!sound); window.localStorage.setItem("eacore.fa.sound", sound ? "0" : "1"); }} />
        <Button size="sm" onClick={() => setFull(!full)}>{full ? tr("Затвори цел екран") : tr("Цел екран")}</Button>
      </div>
      <div className="fa-scanner-grid">
        <div className="stack-sm">
          <div className="fa-where-pick">
            <label className="form-label" htmlFor="fa-where"><PinIcon aria-hidden className="fa-ic" /> {tr("Каде пописувате")}</label>
            <RelatedSelect id="fa-where" related={LOCATIONS} value={where?.id ?? null} initialLabel={where?.label}
              placeholder={tr("Изберете или скенирајте ја етикетата на вратата")}
              onChange={(v, r) => setWhere(v ? { id: v, label: String(r?._label ?? "") } : null)} />
          </div>
          <ScanField onCode={scan} busy={busy} autoFocus={!full} />
          <Switch id="fa-damaged" checked={damaged} onChange={setDamaged} label={tr("Следното средство е оштетено")} />
          <CameraView onCode={scan} flash={flash} />
        </div>
        <div className={`fa-result${fb ? ` is-${fb}` : ""}`} aria-live="assertive">
          {last && h ? (
            <>
              <span className="fa-result-tag">{h.title}</span>
              {last.asset ? (
                <>
                  <div className="fa-result-name">{last.asset.asset_name}</div>
                  <div className="mono small">{last.asset.asset_code}</div>
                </>
              ) : null}
              {h.text ? <p className="small">{h.text}</p> : null}
            </>
          ) : (
            <div className="fa-result-idle">
              <ScanIcon aria-hidden />
              <p>{tr("Скенирајте етикета.")}</p>
              <p className="small muted">{tr("Рачниот скенер работи веднаш, без кликање во полето. Скенирајте ја прво етикетата на вратата за да се знае каде сте.")}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ── closing ──────────────────────────────────────────────────────────────────

function CloseDialog({ stocktake, summary, onClose, onDone }: { stocktake: Row; summary: Summary; onClose: () => void; onDone: () => void }) {
  const [markMissing, setMarkMissing] = useState(true);
  const [apply, setApply] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ relocated: number }>(`/assets/stocktakes/${stocktake.id}/close/`, { mark_missing: markMissing, apply_locations: apply });
      toast(tr("Пописот е затворен."), "success", { description: res.relocated ? tr("Преместени средства: {0}", res.relocated) : undefined });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={tr("Заврши го пописот")} onClose={onClose}
      description={tr("Попишани {0} од {1} средства.", formatNumber(summary.counted, 0), formatNumber(summary.lines, 0))}
      footer={<><Button onClick={onClose}>{t.cancel}</Button><Button variant="primary" busy={busy} onClick={() => void go()}>{tr("Затвори попис")}</Button></>}>
      <div className="stack">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {summary.not_counted ? (
          <div className="stack-sm">
            <Alert tone="warning">{tr("{0} средства не се попишани.", formatNumber(summary.not_counted, 0))}</Alert>
            <Switch id="fa-mm" checked={markMissing} onChange={setMarkMissing} label={tr("Означи ги како недостасуваат")} />
          </div>
        ) : <Alert tone="info">{tr("Сите средства од листата се попишани.")}</Alert>}
        {summary.wrong_location || summary.damaged ? (
          <Switch id="fa-ap" checked={apply} onChange={setApply}
            label={tr("Средствата пронајдени на друга локација ({0}) премести ги таму во регистарот", formatNumber(summary.wrong_location + summary.damaged, 0))} />
        ) : null}
        <p className="small muted">{tr("Затворен попис не може да се менува. Недостасувачките средства потоа се отпишуваат со отуѓување (кражба / загуба), кое го книжи сметководството.")}</p>
      </div>
    </Modal>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────

const FILTERS: { key: string; label: string; test: (l: SheetLine) => boolean; count: (s: Summary) => number }[] = [
  { key: "todo", label: tr("Непописани"), test: (l) => l.found === "NOT_COUNTED", count: (s) => s.not_counted },
  { key: "all", label: tr("Сите"), test: () => true, count: (s) => s.lines },
  { key: "present", label: tr("Пронајдени"), test: (l) => l.found === "PRESENT", count: (s) => s.present },
  { key: "moved", label: tr("На друга локација"), test: (l) => l.found === "WRONG_LOCATION", count: (s) => s.wrong_location },
  { key: "damaged", label: tr("Оштетени"), test: (l) => l.found === "DAMAGED", count: (s) => s.damaged },
  { key: "missing", label: tr("Недостасуваат"), test: (l) => l.found === "MISSING", count: (s) => s.missing },
  { key: "extra", label: tr("Надвор од листата"), test: (l) => l.is_unexpected, count: (s) => s.unexpected },
];

export function StocktakePage({ meta, id, edit = false }: { meta: ResourceMeta; id: string; edit?: boolean }) {
  const record = useRecord(meta.endpoint, id);
  const st = record.data;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const remove = useDelete(meta.endpoint);
  const sheet = useQuery({ queryKey: ["fa-sheet", id], queryFn: () => api.get<{ lines: SheetLine[]; summary: Summary }>(`${meta.endpoint}${id}/sheet/`) });
  const [filter, setFilter] = useState("todo");
  const [q, setQ] = useState("");
  const [scans, setScans] = useState<Scan[]>([]);
  const [closing, setClosing] = useState(false);
  const [editing, setEditing] = useState(edit);
  const [labels, setLabels] = useState(false);
  const [damaging, setDamaging] = useState<{ line: SheetLine; note: string } | null>(null);
  const refetchTimer = useRef<number | null>(null);
  useDocumentTitle(st ? `${String(st.name)} — ${meta.title}` : meta.title);
  useEffect(() => () => { if (refetchTimer.current) window.clearTimeout(refetchTimer.current); }, []);
  // a closed count has nothing left to count: its sheet opens on what is missing (or on everything)
  const closedNow = st ? !OPEN.includes(String(st.status)) : false;
  const missingNow = sheet.data?.summary.missing ?? 0;
  useEffect(() => {
    if (closedNow && sheet.data) setFilter((f) => (f === "todo" ? (missingNow ? "missing" : "all") : f));
  }, [closedNow, missingNow, sheet.data]);

  const lines = sheet.data?.lines ?? [];
  const summary = sheet.data?.summary;
  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.key === filter) ?? FILTERS[1];
    const needle = q.trim().toLowerCase();
    return lines.filter((l) => f.test(l) && (!needle || `${l.asset_code} ${l.asset_name} ${l.barcode} ${l.expected_location_label}`.toLowerCase().includes(needle)));
  }, [lines, filter, q]);

  if (record.isLoading) return <div className="stack"><Skeleton width="40%" height={28} /><SkeletonPanel height={200} /></div>;
  if (record.error || !st) return <ErrorState error={record.error} onRetry={() => void record.refetch()} />;

  const open = OPEN.includes(String(st.status));
  const canEdit = meta.permissions.edit;
  const route = routeFor(meta.endpoint);
  const refresh = () => { for (const k of ["record", "list", "fa-sheet", "fa-dashboard"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const later = () => {
    if (refetchTimer.current) window.clearTimeout(refetchTimer.current);
    refetchTimer.current = window.setTimeout(() => { void sheet.refetch(); if (st.status === "DRAFT") void record.refetch(); }, 900);
  };

  const onScanned = (res: ScanResult) => {
    if (res.result === "location") return;
    setScans((s) => [{ at: Date.now(), res }, ...s].slice(0, 30));
    if (res.progress) {
      qc.setQueryData<{ lines: SheetLine[]; summary: Summary }>(["fa-sheet", id], (old) => {
        if (!old) return old;
        const line = res.line;
        const next = line ? old.lines.map((l) => (l.id === line.id ? { ...l, found: line.found, found_display: line.found_display,
          actual_location_label: line.actual_location_label, scanned: true, counted_at: new Date().toISOString() } : l)) : old.lines;
        return { lines: next, summary: res.progress! };
      });
    }
    later();
  };

  const undo = async (scan: Scan) => {
    if (!scan.res.line) return;
    try {
      await api.post(`${meta.endpoint}${id}/uncount/`, { line: scan.res.line.id });
      setScans((s) => s.map((x) => (x === scan ? { ...x, undone: true } : x)));
      void sheet.refetch();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    }
  };

  const mark = async (l: SheetLine, found: string, extra: Record<string, unknown> = {}) => {
    try {
      if (found === "NOT_COUNTED") await api.post(`${meta.endpoint}${id}/uncount/`, { line: l.id });
      else await api.patch(`/assets/stocktake-lines/${l.id}/`, { found, ...extra });
      void sheet.refetch();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    }
  };

  const onDelete = async () => {
    if (!(await confirm({ title: tr("Да се избрише „{0}“?", String(st.name)), text: t.confirmDelete, confirmLabel: t.deleteRecord, danger: true }))) return;
    try { await remove.mutateAsync({ id: st.id, version: st.version }); navigate(route); }
    catch (err) { toast(err instanceof ApiError ? err.message : String(err), "danger"); }
  };
  const acts = meta.actions.filter((a) => a.detail && actionApplies(a, st));
  const extra = acts.filter((a) => ["generate", "mark_missing"].includes(a.name));
  const disposalsAct = acts.find((a) => a.name === "missing_disposals");
  const menu: MenuEntry[] = [
    ...extra.map((a) => ({ label: a.label, onSelect: () => document.getElementById(`st-${a.name}`)?.click() })),
    { label: tr("Етикети за вратите на локациите"), icon: TagIcon, onSelect: () => setLabels(true) },
    ...(meta.permissions.delete ? [{ label: t.deleteRecord, icon: Trash2, danger: true, separatorBefore: true, onSelect: () => void onDelete() }] : []),
  ];
  const scope = [st.location_label, st.department_label, st.project_label].filter(Boolean).join(" · ") || tr("сите средства");

  return (
    <div className="stack">
      {dialog}
      <PageHeader back={{ to: route, label: tr("Пописи") }} title={String(st.name)}
        status={<Badge tone={statusTone(String(st.status))}>{displayValue(st, "status", "choice")}</Badge>}
        subtitle={<span className="fa-sub"><span className="mono">{String(st.code ?? "")}</span><span>{formatDate(st.count_date)}</span><span>{scope}</span>
          {st.commission ? <span>{tr("Комисија")}: {String(st.commission)}</span> : null}</span>}
        actions={<>
          <Button icon={FileText} onClick={() => openInNewTab(`${meta.endpoint}${id}/report/`)}>{tr("Пописна листа")}</Button>
          {canEdit && open ? <Button icon={Pencil} onClick={() => setEditing(true)}>{t.edit}</Button> : null}
          <Menu label={t.moreActions} items={menu} />
          {open && canEdit && summary ? <Button variant="primary" icon={CountIcon} onClick={() => setClosing(true)}>{tr("Заврши попис")}</Button> : null}
          {disposalsAct && summary?.missing ? <ActionButton meta={meta} action={disposalsAct} row={st} size="md" variant="primary"
            onDone={(r) => { const n = (r as { created?: number })?.created ?? 0; toast(n ? tr("Подготвени отуѓувања: {0}", n) : tr("Сите недостасувачки средства веќе имаат отуѓување."), "success"); if (n) navigate("/assets/disposals?status=DRAFT"); }} /> : null}
          <div style={{ display: "none" }}>{extra.map((a) => <ActionButton key={a.name} meta={meta} action={a} row={st} domId={`st-${a.name}`} onDone={refresh} />)}</div>
        </>} />

      {summary ? (
        <section className="ea-panel fa-progress" aria-label={tr("Напредок")}>
          <div className="fa-progress-top">
            <div><span className="fa-big num">{formatNumber(summary.counted, 0)}</span><span className="muted"> / {formatNumber(summary.lines, 0)} {tr("попишани")}</span></div>
            <strong className="num">{formatNumber(summary.pct, 0)} %</strong>
          </div>
          <div className="fa-bar" role="progressbar" aria-valuenow={summary.pct} aria-valuemin={0} aria-valuemax={100}>
            <span className="is-go" style={{ width: `${summary.lines ? (summary.present / summary.lines) * 100 : 0}%` }} />
            <span className="is-caution" style={{ width: `${summary.lines ? ((summary.wrong_location + summary.damaged) / summary.lines) * 100 : 0}%` }} />
            <span className="is-stop" style={{ width: `${summary.lines ? (summary.missing / summary.lines) * 100 : 0}%` }} />
          </div>
          <div className="fa-counts">
            {FILTERS.filter((f) => f.key !== "all").map((f) => (
              <button key={f.key} type="button" className={`fa-count${filter === f.key ? " is-on" : ""}`} onClick={() => setFilter(f.key)}>
                <strong className="num">{formatNumber(f.count(summary), 0)}</strong><span className="small">{f.label}</span>
              </button>
            ))}
            {Number(summary.missing_value) > 0 ? <div className="fa-count is-static"><strong className="num">{formatMoney(summary.missing_value)}</strong><span className="small">{tr("вредност на недостасувачките")}</span></div> : null}
          </div>
        </section>
      ) : <SkeletonPanel height={110} />}

      {open && canEdit ? (
        <div className="fa-scan-area">
          <Scanner stocktake={st} onScanned={onScanned} />
          <Panel title={tr("Последни скенирања")} flush>
            {!scans.length ? <EmptyState compact icon={ScanIcon} title={tr("Сè уште ништо не е скенирано во оваа сесија")} /> : (
              <ul className="fa-recent">
                {scans.map((s) => {
                  const h = headline(s.res);
                  return (
                    <li key={s.at} className={`is-${feedbackOf(s.res)}${s.undone ? " is-undone" : ""}`}>
                      <span className="fa-dot" aria-hidden />
                      <div className="fa-recent-t">
                        <strong>{s.res.asset ? `${s.res.asset.asset_code} · ${s.res.asset.asset_name}` : s.res.code}</strong>
                        <span className="xs muted">{s.undone ? tr("поништено") : h.title} · {new Date(s.at).toLocaleTimeString("mk-MK", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</span>
                      </div>
                      {s.res.line && !s.undone && ["present", "moved", "damaged"].includes(s.res.result)
                        ? <IconButton label={tr("Поништи")} icon={UndoIcon} size="sm" onClick={() => void undo(s)} /> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      ) : null}

      {!open && st.status === "CLOSED" && summary?.missing ? (
        <Alert tone="warning" title={tr("{0} средства недостасуваат", formatNumber(summary.missing, 0))}>
          {tr("Книговодствена вредност {0} MKD. Подгответе отуѓувања (кражба / загуба) за да се отпишат од регистарот.", formatMoney(summary.missing_value))}
        </Alert>
      ) : null}

      <Panel title={tr("Пописна листа")} sub={tr("{0} ставки", formatNumber(shown.length, 0))} flush
        actions={<div className="fa-sheet-tools">
          <div className="input-group input-group-sm fa-search"><Search aria-hidden /><input className="form-control" type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={tr("Шифра, назив, бар-код…")} aria-label={tr("Пребарај во листата")} /></div>
          <Segmented label={tr("Наод")} value={filter} onChange={setFilter} options={FILTERS.slice(0, 2).map((f) => ({ value: f.key, label: f.label }))} />
        </div>}>
        {sheet.isLoading ? <Skeleton height={160} /> : sheet.error ? <ErrorState error={sheet.error} compact /> : !shown.length ? (
          <EmptyState compact title={filter === "todo" && lines.length ? tr("Сите средства се попишани") : tr("Нема ставки")} />
        ) : (
          <div className="table-responsive table-wrap" style={{ maxHeight: 560 }}>
            <table className="table ea-table compact">
              <thead><tr><th>{tr("Шифра")}</th><th>{tr("Средство")}</th><th>{tr("Евидентирана локација")}</th><th>{tr("Наод")}</th>
                <th>{tr("Пронајдено на")}</th><th className="num">{tr("Вредност")}</th><th>{tr("Попишал")}</th>{open && canEdit ? <th /> : null}</tr></thead>
              <tbody>{shown.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap mono"><Link to={`/assets/fixed-assets/${l.asset}`}>{l.asset_code}</Link></td>
                  <td>{l.asset_name}{l.is_unexpected ? <> <Badge tone="info" plain>{tr("надвор од листата")}</Badge></> : null}
                    {l.condition_note ? <div className="xs muted">{l.condition_note}</div> : null}</td>
                  <td className="small">{l.expected_location_label || <span className="muted-cell">—</span>}</td>
                  <td><Badge tone={FOUND_TONE[l.found] ?? "neutral"}>{l.found_display}</Badge>{l.scanned ? <ScanIcon aria-label={tr("скенирано")} className="fa-ic muted" /> : null}</td>
                  <td className="small">{l.actual_location_label || <span className="muted-cell">—</span>}</td>
                  <td className="num">{formatMoney(l.book_value)}</td>
                  <td className="xs muted nowrap">{l.counted_at ? `${l.counted_by || ""} ${formatDate(l.counted_at)}` : ""}</td>
                  {open && canEdit ? (
                    <td className="right">
                      <Menu label={tr("Означи")} trigger={<IconButton label={tr("Означи рачно")} icon={MoreHorizontal} size="sm" />} items={[
                        { label: tr("Пронајдено"), onSelect: () => void mark(l, "PRESENT") },
                        { label: tr("Недостасува"), onSelect: () => void mark(l, "MISSING") },
                        { label: tr("Оштетено…"), onSelect: () => setDamaging({ line: l, note: l.condition_note }) },
                        ...(l.found !== "NOT_COUNTED" ? [{ label: tr("Поништи попишување"), separatorBefore: true, onSelect: () => void mark(l, "NOT_COUNTED") }] : []),
                      ]} />
                    </td>
                  ) : null}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Panel>

      {closing && summary ? <CloseDialog stocktake={st} summary={summary} onClose={() => setClosing(false)} onDone={() => { setClosing(false); refresh(); }} /> : null}
      {editing ? <ResourceFormDialog meta={meta} row={st} title={`${t.edit}: ${String(st.name)}`} onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); refresh(); }} /> : null}
      {labels ? <LabelsDialog target={{ kind: "locations" }} onClose={() => setLabels(false)} /> : null}
      {damaging ? (
        <Modal size="sm" title={tr("Оштетено: {0}", damaging.line.asset_name)} onClose={() => setDamaging(null)}
          footer={<><Button onClick={() => setDamaging(null)}>{t.cancel}</Button>
            <Button variant="primary" onClick={() => { void mark(damaging.line, "DAMAGED", { condition_note: damaging.note }); setDamaging(null); }}>{tr("Зачувај")}</Button></>}>
          <label className="form-label" htmlFor="fa-damage">{tr("Опис на штетата")}</label>
          <textarea id="fa-damage" className="form-control" value={damaging.note} maxLength={255}
            onChange={(e) => setDamaging({ ...damaging, note: e.target.value })} />
        </Modal>
      ) : null}
    </div>
  );
}

// ── the list of counts ───────────────────────────────────────────────────────

/** The counts; a new one is named, scoped and opened straight on its scanning screen (its sheet is filled). */
export function StocktakeList({ meta }: { meta: ResourceMeta }) {
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [labels, setLabels] = useState(false);
  const year = new Date().getFullYear();
  return (
    <>
      <ResourceList meta={meta} onAdd={() => setAdding(true)}
        extraActions={<Button icon={TagIcon} onClick={() => setLabels(true)}>{tr("Етикети за локации")}</Button>} />
      {adding ? (
        <ResourceFormDialog meta={meta} title={tr("Нов попис")} submitLabel={tr("Почни попис")}
          defaults={{ name: tr("Годишен попис {0}", year), count_date: `${year}-12-31` }}
          onClose={() => setAdding(false)} onSaved={(row) => { setAdding(false); navigate(`${routeFor(meta.endpoint)}/${row.id}`); }} />
      ) : null}
      {labels ? <LabelsDialog target={{ kind: "locations" }} onClose={() => setLabels(false)} /> : null}
    </>
  );
}
