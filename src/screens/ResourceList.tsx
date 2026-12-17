/** Any resource's list, from its metadata: live search, the status overview (counts per status; a click filters),
 * filter popover with chips, sortable columns, column picker, saved views, paging with page size, keyboard row
 * navigation, quick view drawer, the row menu (open, edit, duplicate; delete is never in a row), export, bulk
 * actions. The page's ids are remembered so a record can offer previous / next. */
import React, { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Copy, Download, ExternalLink, Eye, FileSpreadsheet, Filter, MoreHorizontal,
  Pencil, Plus, Search, SearchX, Star, Trash2, X,
} from "@/components/icons";

import { api, ApiError, download, type Query } from "@/api/client";
import type { ColumnMeta, FilterMeta, ResourceMeta, Row } from "@/api/types";
import { useStored } from "@/app/prefs";
import { useCount } from "@/components/dashboard";
import { DateInput, RelatedSelect } from "@/components/inputs";
import { useTrackTask } from "@/components/tasks";
import {
  Badge, Button, Drawer, EmptyState, ErrorState, IconButton, Menu, Modal, PageHeader, Popover, SkeletonRows, statusTone,
  Tooltip, useConfirm, useToast, type MenuEntry,
} from "@/components/ui";
import { t } from "@/i18n/mk";
import { displayValue, formatDate, formatNumber, isNumericType } from "@/lib/format";
import { PHONE, TOUCH_LAYOUT, useMedia } from "@/lib/media";
import { routeFor, useInvalidateResource, useList } from "@/meta/hooks";

import { ActionButton, actionKind } from "./actions";
import { ResourceDetail } from "./ResourceDetail";
import { ResourceFormDialog } from "./ResourceForm";
import { FULL_PAGE_EDITORS } from "./editors";
import { tr } from "@/i18n";

const RESERVED = new Set(["page", "page_size", "search", "ordering", "from"]);
const PAGE_SIZES = [25, 50, 100];

export function isStatusColumn(name: string) {
  return name === "status" || name.endsWith("_status") || name === "state" || name === "stage";
}

/** How a text column of a list shows long values: by resource, then the default for any text column.
 * A number: widest it grows (px), longer values end in "…" and show whole on hover. "fit": the whole value on one
 * line. "wrap": the whole value, on more lines when needed. Dates, numbers, yes / no and status are always one line. */
type ColumnFit = number | "fit" | "wrap";
const COLUMN_WIDTHS: Record<string, Record<string, ColumnFit>> = {
  // the whole information is shown
  "fleet.travel_orders": { order_number: "fit", driver: "fit", vehicle: "fit", route: "wrap", project: "wrap" },
};
const TEXT_COLUMN_WIDTH = 280;
const ONE_LINE: ReadonlySet<string> = new Set(["integer", "decimal", "date", "datetime", "time", "boolean"]);

function columnFit(key: string, col: ColumnMeta): ColumnFit {
  if (ONE_LINE.has(col.type) || isStatusColumn(col.name)) return "fit";
  return COLUMN_WIDTHS[key]?.[col.name] ?? TEXT_COLUMN_WIDTH;
}

export function Cell({ row, col }: { row: Row; col: ColumnMeta }) {
  const text = displayValue(row, col.name, col.type);
  if (isStatusColumn(col.name) && text) return <Badge tone={statusTone(String(row[col.name] ?? ""))}>{text}</Badge>;
  if (col.type === "boolean") {
    const v = row[col.name];
    return v ? <Badge tone="success" plain>{t.yes}</Badge> : <span className="muted-cell">{t.no}</span>;
  }
  if (!text) return <span className="muted-cell">—</span>;
  if (col.type === "decimal" && String(row[col.name]).startsWith("-")) return <span className="neg">{text}</span>;
  return <>{text}</>;
}

/** The ids of the list page last shown, so a record can offer previous / next ("3 од 25 во „…“"). */
export function rememberListPage(key: string, ids: number[], title: string, search: string) {
  try { window.sessionStorage.setItem(`eacore.list.${key}`, JSON.stringify({ ids, title, search })); } catch { /* storage unavailable */ }
}

// ── filters ──────────────────────────────────────────────────────────────────

function FilterControl({ filter, params, set }: { filter: FilterMeta; params: URLSearchParams; set: (k: string, v: string) => void }) {
  const id = `f-${filter.name}`;
  if (filter.type === "date" && filter.lookups.includes("gte")) {
    return (
      <div className="ea-field">
        <label htmlFor={id}>{filter.label}</label>
        <div className="row-tight">
          <DateInput id={id} value={params.get(`${filter.name}__gte`)} onChange={(v) => set(`${filter.name}__gte`, v ?? "")}
            aria-label={`${filter.label}: ${t.from.toLowerCase()}`} />
          <span className="muted" aria-hidden>–</span>
          <DateInput value={params.get(`${filter.name}__lte`)} onChange={(v) => set(`${filter.name}__lte`, v ?? "")}
            aria-label={`${filter.label}: ${t.to.toLowerCase()}`} />
        </div>
      </div>
    );
  }
  let control: ReactNode;
  if (filter.choices?.length) {
    control = (
      <select id={id} className="form-control" value={params.get(filter.name) ?? ""} onChange={(e) => set(filter.name, e.target.value)}>
        <option value="">{t.all}</option>
        {filter.choices.map((c) => <option key={String(c.value)} value={String(c.value)}>{c.label}</option>)}
      </select>
    );
  } else if (filter.type === "boolean") {
    control = (
      <select id={id} className="form-control" value={params.get(filter.name) ?? ""} onChange={(e) => set(filter.name, e.target.value)}>
        <option value="">{t.all}</option>
        <option value="true">{t.yes}</option>
        <option value="false">{t.no}</option>
      </select>
    );
  } else if (filter.type === "fk" && filter.related?.endpoint) {
    const v = params.get(filter.name);
    control = <RelatedSelect id={id} related={filter.related} value={v ? Number(v) : null} placeholder={t.all}
      onChange={(next) => set(filter.name, next ? String(next) : "")} />;
  } else if (filter.type === "date") {
    control = <DateInput id={id} value={params.get(filter.name)} onChange={(v) => set(filter.name, v ?? "")} />;
  } else {
    control = <input id={id} className="form-control" value={params.get(filter.name) ?? ""} onChange={(e) => set(filter.name, e.target.value)} />;
  }
  return <div className="ea-field"><label htmlFor={id}>{filter.label}</label>{control}</div>;
}

function FkLabel({ endpoint, id }: { endpoint: string; id: string }) {
  const q = useQuery({
    queryKey: ["record", endpoint, id],
    queryFn: () => api.get<Row>(`${endpoint}${id}/`),
    staleTime: 60_000,
  });
  return <>{q.data ? String(q.data._label ?? q.data.name ?? `#${id}`) : `#${id}`}</>;
}

function chipFor(meta: ResourceMeta, key: string, value: string): { label: ReactNode; value: ReactNode } {
  // "my turn" in the procurement flow (a server filter, not a field)
  if (key === "awaiting_me") return { label: tr("Чека на мене"), value: t.yes };
  const base = key.replace(/__(gte|lte|exact|in|icontains)$/, "");
  const f = meta.filters.find((x) => x.name === base);
  const label = f?.label ?? base;
  if (key.endsWith("__gte")) return { label: tr("{0} од", label), value: formatDate(value) };
  if (key.endsWith("__lte")) return { label: tr("{0} до", label), value: formatDate(value) };
  if (f?.choices?.length) return { label, value: f.choices.find((c) => String(c.value) === value)?.label ?? value };
  if (f?.type === "boolean") return { label, value: value === "true" ? t.yes : t.no };
  if (f?.type === "fk" && f.related?.endpoint) return { label, value: <FkLabel endpoint={f.related.endpoint} id={value} /> };
  return { label, value };
}

/** The status-like filter whose counts lead the page. */
function statusFilter(meta: ResourceMeta): FilterMeta | undefined {
  return meta.filters.find((f) => isStatusColumn(f.name) && f.choices && f.choices.length >= 2 && f.choices.length <= 8);
}

/** Counts per status; a click filters the list (and a second click clears it). */
function StatusOverview({ meta, filter, base, value, onPick }: {
  meta: ResourceMeta; filter: FilterMeta; base: Query; value: string; onPick: (v: string) => void;
}) {
  return (
    <div className="status-overview" role="group" aria-label={filter.label}>
      {filter.choices!.map((c) => <StatusCount key={String(c.value)} meta={meta} filter={filter} choice={c} base={base}
        active={value === String(c.value)} onPick={onPick} />)}
    </div>
  );
}

function StatusCount({ meta, filter, choice, base, active, onPick }: {
  meta: ResourceMeta; filter: FilterMeta; choice: { value: string | number; label: string }; base: Query; active: boolean; onPick: (v: string) => void;
}) {
  const count = useCount(meta.endpoint, { ...base, [filter.name]: choice.value });
  return (
    <button type="button" aria-pressed={active} onClick={() => onPick(active ? "" : String(choice.value))}>
      <Badge tone={statusTone(String(choice.value))}>{choice.label}</Badge>
      <span className="so-n">{count.data === undefined ? "—" : formatNumber(count.data, 0)}</span>
    </button>
  );
}

// ── saved views ──────────────────────────────────────────────────────────────

interface SavedView { name: string; query: string }

/** Saved filter + search combinations: pick one, remove one, or name the current one (no browser prompt). */
function ViewsMenu({ meta, state, apply }: { meta: ResourceMeta; state: URLSearchParams; apply: (q: string) => void }) {
  const [views, setViews] = useStored<SavedView[]>(`views.${meta.key}`, []);
  const [name, setName] = useState("");
  const current = (() => { const s = new URLSearchParams(state); s.delete("page"); return s.toString(); })();
  const saveView = () => {
    const n = name.trim();
    if (!n || !current) return;
    setViews((list) => [...list.filter((v) => v.name !== n), { name: n, query: current }]);
    setName("");
  };
  return (
    <Popover align="end" trigger={<Button size="sm" icon={Star}>{views.length ? tr("Прикази ({0})", views.length) : tr("Прикази")}</Button>}>
      <div className="col-picker stack-sm">
        {views.length ? <span className="ea-eyebrow">{tr("Зачувани прикази")}</span> : null}
        {views.map((v) => (
          <div key={v.name} className="row-tight">
            <button type="button" className="link-button grow" aria-current={v.query === current ? "true" : undefined} onClick={() => apply(v.query)}>{v.name}</button>
            <IconButton size="sm" label={`${t.remove}: ${v.name}`} icon={Trash2} onClick={() => setViews((l) => l.filter((x) => x.name !== v.name))} />
          </div>
        ))}
        <div className="ea-field">
          <label htmlFor={`view-name-${meta.key}`}>{tr("Зачувај го овој приказ")}</label>
          <div className="row-tight">
            <input id={`view-name-${meta.key}`} className="form-control" placeholder={tr("на пр. Мои отворени")} value={name} disabled={!current}
              onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveView(); }} />
            <Button size="sm" disabled={!name.trim() || !current} onClick={saveView}>{t.save}</Button>
          </div>
          {!current ? <span className="help">{tr("Прво поставете филтер или пребарување.")}</span> : null}
        </div>
      </div>
    </Popover>
  );
}

// ── list ─────────────────────────────────────────────────────────────────────

export function ResourceList({ meta, baseQuery, embedded, headerExtra, extraActions, bulkExtra, above, onAdd }: {
  meta: ResourceMeta; baseQuery?: Query; embedded?: boolean; headerExtra?: ReactNode;
  /** A screen's own buttons in the page head, before Add (the register's Scan and Print labels). */
  extraActions?: ReactNode;
  /** A screen's own buttons for the selected rows (print their labels); rows become selectable for them. */
  bulkExtra?: (ids: number[], clear: () => void) => ReactNode;
  /** Shown between the head and the list (a screen's quick filters). */
  above?: ReactNode;
  /** Add opens this instead of the generic form dialog. */
  onAdd?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const [localParams, setLocalParams] = useState(() => new URLSearchParams());
  const state = embedded ? localParams : params;
  const setState = (next: URLSearchParams) => (embedded ? setLocalParams(next) : setParams(next, { replace: true }));
  const [selected, setSelected] = useState<number[]>([]);
  const [cursor, setCursor] = useState(-1);
  const [peek, setPeek] = useState<number | null>(null);
  const [hidden, setHidden] = useStored<string[]>(`cols.${meta.key}`, []);
  const [pageSize, setPageSize] = useStored<number>("pageSize", 25);
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const toast = useToast();
  const track = useTrackTask();
  const { confirm, dialog } = useConfirm();
  const invalidate = useInvalidateResource(meta.endpoint);
  const [creating, setCreating] = useState(false);
  // a new record is filled in a dialog over the list (as the employee is)
  const openNew = () => (onAdd ? onAdd() : FULL_PAGE_EDITORS.has(meta.key) ? navigate(`${route}/new`) : setCreating(true));
  const searchRef = useRef<HTMLInputElement>(null);
  const tableRef = useRef<HTMLElement>(null);
  // phones and tablets: a card per record instead of the wide table
  const touch = useMedia(TOUCH_LAYOUT);
  // phones: the filters open as a sheet over the list, not a popover under the button
  const phone = useMedia(PHONE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchText, setSearchText] = useState(state.get("search") ?? "");

  const query: Query = useMemo(() => {
    const q: Query = { ...baseQuery, page: state.get("page") ?? 1, page_size: embedded ? 10 : pageSize };
    state.forEach((v, k) => { if (v && k !== "from") q[k] = v; });
    return q;
  }, [state, baseQuery, pageSize, embedded]);
  const list = useList(meta.endpoint, query);

  // the page's ids, for previous / next on the record
  useEffect(() => {
    if (!embedded && list.data) rememberListPage(meta.key, list.data.results.map((r) => r.id), meta.title, location.search);
  }, [list.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(state);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "page") next.delete("page");
    setState(next);
  };

  // live search, debounced
  useEffect(() => {
    const current = state.get("search") ?? "";
    if (searchText.trim() === current) return;
    const h = window.setTimeout(() => set("search", searchText.trim()), 300);
    return () => window.clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText]);

  const ordering = state.get("ordering") ?? "";
  const sortBy = (col: ColumnMeta) => {
    if (!col.sortable) return;
    set("ordering", ordering === col.name ? `-${col.name}` : ordering === `-${col.name}` ? "" : col.name);
  };
  const activeKeys = [...state.keys()].filter((k) => !RESERVED.has(k) && state.get(k));
  const route = routeFor(meta.endpoint);
  const rows = list.data?.results ?? [];
  const allIds = rows.map((r) => r.id);
  const bulkAllowed = !embedded && (meta.permissions.delete || meta.bulk_actions.length > 0 || Boolean(bulkExtra));
  const sFilter = embedded ? undefined : statusFilter(meta);
  const here = `${location.pathname}${location.search}`;
  const columns = meta.columns.filter((c) => !hidden.includes(c.name));

  useEffect(() => { setCursor(-1); }, [list.data]);

  // keyboard: / search, j/k move, Enter open, n new
  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector("[role=dialog]")) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "j") { e.preventDefault(); setCursor((c) => Math.min(c + 1, rows.length - 1)); }
      else if (e.key === "k") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
      else if (e.key === "Enter" && cursor >= 0 && rows[cursor]) navigate(`${route}/${rows[cursor].id}`);
      else if (e.key === "n" && meta.permissions.add) { e.preventDefault(); openNew(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [embedded, rows, cursor, navigate, route, meta.permissions.add]);

  useEffect(() => {
    if (cursor >= 0) tableRef.current?.children[cursor]?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const runBulk = async (name: string, label: string) => {
    const ok = await confirm({
      title: name === "delete" ? tr("Да се избришат {0} записи?", selected.length) : tr("{0}: {1} записи?", label, selected.length),
      text: name === "delete" ? t.confirmDelete : tr("Акцијата „{0}“ ќе се примени на {1} записи.", label, selected.length),
      confirmLabel: name === "delete" ? `${t.delete} (${selected.length})` : label,
      danger: name === "delete",
    });
    if (!ok) return;
    try {
      const res = await api.post<{ count?: number; failed?: { id: number; error: string }[] }>(`${meta.endpoint}bulk/`, { action: name, ids: selected });
      toast(`${label}: ${res.count ?? selected.length}`, "success");
      if (res.failed?.length) toast(res.failed.map((f) => `#${f.id}: ${f.error}`).join("; "), "danger");
      setSelected([]);
      invalidate();
    } catch (err) {
      toast((err as Error).message, "danger");
    }
  };

  const exportAs = async (fmt: string) => {
    const q: Query = { ...query, file_format: fmt };
    delete q.page;
    delete q.page_size;
    try {
      const task = await download(`${meta.endpoint}export/`, q);
      if (task) track(task.task_id, `${t.export}: ${meta.title}`);
      else toast(tr("Извезено: {0}.", meta.title), "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    }
  };

  const prefetch = (id: number) => {
    void qc.prefetchQuery({ queryKey: ["record", meta.endpoint, String(id)], queryFn: () => api.get<Row>(`${meta.endpoint}${id}/`), staleTime: 30_000 });
  };

  const listActions = meta.actions.filter((a) => !a.detail && a.allowed && !a.methods?.includes("PUT"));
  const reports = listActions.filter((a) => actionKind(a) !== "action");
  const operations = listActions.filter((a) => actionKind(a) === "action");

  const filterCount = activeKeys.length;
  const sortable = columns.filter((c) => c.sortable);
  const toolbar = (
    <div className="list-bar">
      {meta.search ? (
        <div className="input-icon list-search">
          <Search aria-hidden />
          <input ref={searchRef} className="form-control" type="search" placeholder={embedded ? t.searchPlaceholder : `${t.searchPlaceholder}  ( / )`}
            aria-label={`${t.search}: ${meta.title}`} value={searchText} onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") set("search", searchText.trim()); if (e.key === "Escape") setSearchText(""); }} />
        </div>
      ) : null}
      {meta.filters.length && phone ? (
        <Button size="sm" icon={Filter} aria-label={`${t.filters}${filterCount ? `: ${filterCount}` : ""}`} onClick={() => setFiltersOpen(true)}>
          {t.filters}{filterCount ? <span className="count">{filterCount}</span> : null}
        </Button>
      ) : meta.filters.length ? (
        <Popover align="start" trigger={
          <Button size="sm" icon={Filter} aria-label={`${t.filters}${filterCount ? `: ${filterCount}` : ""}`}>
            {t.filters}{filterCount ? <span className="count">{filterCount}</span> : null}
          </Button>
        }>
          <div className="filter-panel">
            {meta.filters.map((f) => <FilterControl key={f.name} filter={f} params={state} set={set} />)}
          </div>
          <div className="filter-panel-foot">
            <Button size="sm" variant="ghost" disabled={!filterCount} onClick={() => { const n = new URLSearchParams(); if (state.get("search")) n.set("search", state.get("search")!); setState(n); }}>{t.clearFilters}</Button>
            <span className="small muted">{list.data ? `${formatNumber(list.data.count, 0)} ${t.rows}` : ""}</span>
          </div>
        </Popover>
      ) : null}
      {touch && sortable.length && (rows.length > 1 || Number(state.get("page") ?? 1) > 1 || ordering) ? (
        <select className="form-control rl-sort" aria-label={tr("Подреди")} value={ordering} onChange={(e) => set("ordering", e.target.value)}>
          <option value="">{tr("Стандардно подредување")}</option>
          {sortable.map((c) => [
            <option key={c.name} value={c.name}>{c.label} ↑</option>,
            <option key={`-${c.name}`} value={`-${c.name}`}>{c.label} ↓</option>,
          ])}
        </select>
      ) : null}
      <span className="spacer" />
      {list.isFetching && !list.isLoading ? <span className="spinner" style={{ color: "var(--ea-text-3)" }} aria-label={t.loading} /> : null}
      {!embedded ? <ViewsMenu meta={meta} state={state} apply={(q) => setState(new URLSearchParams(q))} /> : null}
      {meta.columns.length > 3 ? (
        <Popover align="end" trigger={<Button size="sm" icon={Columns3} aria-label={t.columns}>{embedded ? null : t.columns}</Button>}>
          <div className="col-picker">
            {meta.columns.map((c, i) => (
              <label key={c.name}>
                <input type="checkbox" checked={!hidden.includes(c.name)} disabled={i === 0}
                  onChange={(e) => setHidden((h) => (e.target.checked ? h.filter((x) => x !== c.name) : [...h, c.name]))} />
                {c.label}
              </label>
            ))}
            {hidden.length ? <div style={{ padding: 6 }}><Button size="sm" variant="ghost" onClick={() => setHidden([])}>{t.showAll}</Button></div> : null}
          </div>
        </Popover>
      ) : null}
      {embedded ? headerExtra : null}
    </div>
  );

  const chips = filterCount ? (
    <div className="filter-chips" aria-label={t.filters}>
      {activeKeys.map((k) => {
        const c = chipFor(meta, k, state.get(k) ?? "");
        return (
          <span key={k} className="chip">
            <span className="truncate"><span style={{ opacity: .75 }}>{c.label}:</span> {c.value}</span>
            <button type="button" aria-label={`${t.remove}: ${typeof c.label === "string" ? c.label : k}`} onClick={() => set(k, "")}><X aria-hidden /></button>
          </span>
        );
      })}
      <Button size="sm" variant="ghost" onClick={() => { const n = new URLSearchParams(); if (state.get("search")) n.set("search", state.get("search")!); setState(n); }}>{t.clearFilters}</Button>
    </div>
  ) : null;

  const filtered = filterCount > 0 || Boolean(state.get("search"));
  const page = list.data?.page ?? 1;
  const size = list.data?.page_size ?? pageSize;
  const count = list.data?.count ?? 0;

  // the row menu: open, edit, duplicate (delete is never in a row)
  const rowMenu = (row: Row): MenuEntry[] => [
    { label: t.open, icon: ExternalLink, to: `${route}/${row.id}` },
    ...(meta.permissions.edit ? [{ label: t.edit, icon: Pencil, to: `${route}/${row.id}/edit?from=${encodeURIComponent(here)}` }] : []),
    ...(meta.permissions.add && !embedded ? [{ label: t.duplicate, icon: Copy, to: `${route}/new?copy=${row.id}` }] : []),
  ];

  // phones and tablets: the record's name (its link) and status on top, the other columns as label / value pairs,
  // the row menu at the end; selection by a 44px checkbox when bulk actions apply
  const statusCol = columns.slice(1).find((c) => isStatusColumn(c.name));
  const cardFields = columns.slice(1).filter((c) => c !== statusCol).slice(0, 8);
  const cards = (
    <ul className="rl-cards" ref={tableRef as React.RefObject<HTMLUListElement>} aria-label={meta.title}>
      {rows.map((row, ri) => {
        const name = String(row._label ?? row.id);
        return (
          <li key={row.id} className={`rl-card${selected.includes(row.id) ? " is-selected" : ""}${ri === cursor ? " active-row" : ""}`}
            onClick={(e) => { if ((e.target as HTMLElement).closest("a,button,input,label,[role=menu]")) return; navigate(`${route}/${row.id}`); }}>
            {bulkAllowed ? (
              <label className="rl-check">
                <input type="checkbox" aria-label={tr("Избери {0}", name)} checked={selected.includes(row.id)}
                  onChange={(e) => setSelected((s) => e.target.checked ? [...s, row.id] : s.filter((x) => x !== row.id))} />
              </label>
            ) : null}
            <div className="rl-main">
              <div className="rl-head">
                {columns[0] ? <Link to={`${route}/${row.id}`} className="rl-title"><Cell row={row} col={columns[0]} /></Link> : null}
                {statusCol ? <span className="rl-status"><Cell row={row} col={statusCol} /></span> : null}
              </div>
              {cardFields.length ? (
                <dl className="rl-fields">
                  {cardFields.map((c) => (
                    <div key={c.name} className={isNumericType(c.type) ? "is-num" : undefined}>
                      <dt>{c.label}</dt><dd><Cell row={row} col={c} /></dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
            <Menu label={`${t.moreActions}: ${name}`} items={[{ label: t.peek, icon: Eye, onSelect: () => setPeek(row.id) }, ...rowMenu(row)]}
              trigger={<IconButton tip={false} label={`${t.moreActions}: ${name}`} icon={MoreHorizontal} className="rl-menu" />} />
          </li>
        );
      })}
    </ul>
  );

  const table = list.isLoading ? <SkeletonRows rows={embedded ? 3 : 8} cols={Math.min(columns.length, 6)} />
    : list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
    : rows.length === 0 ? (
      filtered ? (
        <EmptyState icon={SearchX} title={t.noResultsFiltered}
          action={<Button size="sm" onClick={() => { setSearchText(""); setState(new URLSearchParams()); }}>{t.clearFilters}</Button>} />
      ) : (
        <EmptyState compact={embedded} title={`${meta.title}: ${t.noResults.toLowerCase()}`}
          action={meta.permissions.add && !embedded ? <Button variant="primary" icon={Plus} onClick={() => openNew()}>{t.add}</Button> : undefined}>
          {meta.permissions.add && !embedded ? tr("Креирајте го првиот запис.") : undefined}
        </EmptyState>
      )
    ) : touch ? cards : (
      <div className="table-responsive table-wrap" style={{ maxHeight: embedded ? 440 : "calc(100vh - 290px)" }}>
        <table className="table ea-table">
          <caption className="sr-only">{meta.title}</caption>
          <thead>
            <tr>
              {bulkAllowed ? (
                <th className="col-check" scope="col">
                  <input type="checkbox" aria-label={tr("Избери ги сите на страната")}
                    checked={allIds.length > 0 && allIds.every((id) => selected.includes(id))}
                    ref={(el) => { if (el) el.indeterminate = selected.length > 0 && !allIds.every((id) => selected.includes(id)); }}
                    onChange={(e) => setSelected(e.target.checked ? allIds : [])} />
                </th>
              ) : null}
              {columns.map((c, i) => {
                const dir = ordering === c.name ? "ascending" : ordering === `-${c.name}` ? "descending" : undefined;
                return (
                  <th key={c.name} scope="col" className={`${c.sortable ? "sortable" : ""} ${isNumericType(c.type) ? "num" : ""} ${i === 0 ? "sticky-col" : ""}`}
                    aria-sort={dir ?? (c.sortable ? "none" : undefined)} onClick={() => sortBy(c)}
                    tabIndex={c.sortable ? 0 : undefined} onKeyDown={(e) => { if (c.sortable && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); sortBy(c); } }}>
                    <span className="sort">{c.label}{dir === "ascending" ? <ArrowUp aria-hidden /> : dir === "descending" ? <ArrowDown aria-hidden /> : null}</span>
                  </th>
                );
              })}
              <th aria-label={t.actions} style={{ width: 44 }} />
            </tr>
          </thead>
          <tbody ref={tableRef as React.RefObject<HTMLTableSectionElement>}>
            {rows.map((row, ri) => (
              <tr key={row.id} className={`clickable${selected.includes(row.id) ? " selected" : ""}${ri === cursor ? " active-row" : ""}`}
                onClick={(e) => { if ((e.target as HTMLElement).closest("a,button,input,[role=menu]")) return; navigate(`${route}/${row.id}`); }}
                onMouseEnter={() => prefetch(row.id)}>
                {bulkAllowed ? (
                  <td className="col-check">
                    <input type="checkbox" aria-label={tr("Избери {0}", String(row._label ?? row.id))} checked={selected.includes(row.id)}
                      onChange={(e) => setSelected((s) => e.target.checked ? [...s, row.id] : s.filter((x) => x !== row.id))} />
                  </td>
                ) : null}
                {columns.map((c, i) => {
                  const fit = columnFit(meta.key, c);
                  const clip = typeof fit === "number" ? fit : undefined;
                  const cell = clip ? (
                    <span className="cell-clip" style={{ maxWidth: clip }} title={displayValue(row, c.name, c.type) || undefined}>
                      <Cell row={row} col={c} />
                    </span>
                  ) : <Cell row={row} col={c} />;
                  return (
                    <td key={c.name} className={`${isNumericType(c.type) ? "num" : ""} ${fit === "fit" ? "nowrap" : ""} ${i === 0 ? "sticky-col" : ""}`}>
                      {i === 0 ? <Link to={`${route}/${row.id}`}>{cell}</Link> : cell}
                    </td>
                  );
                })}
                <td className="right">
                  <span className="row-actions">
                    <IconButton label={t.peek} icon={Eye} size="sm" onClick={() => setPeek(row.id)} />
                    <Menu label={`${t.moreActions}: ${String(row._label ?? row.id)}`} items={rowMenu(row)}
                      trigger={<IconButton tip={false} label={`${t.moreActions}: ${String(row._label ?? row.id)}`} icon={MoreHorizontal} size="sm" />} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );

  const pager = list.data && (list.data.pages > 1 || !embedded) && rows.length ? (
    <div className="pager">
      <span className="num">{formatNumber((page - 1) * size + 1, 0)}–{formatNumber(Math.min(page * size, count), 0)} {t.of} {formatNumber(count, 0)}</span>
      {!embedded ? (
        <label className="row-tight" style={{ marginLeft: 8 }}>
          <select className="form-control sm" style={{ width: 76 }} value={pageSize} aria-label={t.perPage}
            onChange={(e) => { setPageSize(Number(e.target.value)); set("page", ""); }}>
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <span>{t.perPage}</span>
        </label>
      ) : null}
      <span className="spacer" />
      {list.data.pages > 1 ? (
        <>
          <IconButton label={tr("Претходна страна")} icon={ChevronLeft} size="sm" variant="default" disabled={page <= 1} onClick={() => set("page", String(page - 1))} />
          <span className="num">{t.page} {page} {t.of} {list.data.pages}</span>
          <IconButton label={tr("Следна страна")} icon={ChevronRight} size="sm" variant="default" disabled={page >= list.data.pages} onClick={() => set("page", String(page + 1))} />
        </>
      ) : null}
    </div>
  ) : null;

  const exportItems: MenuEntry[] = meta.export_formats.map((f) => ({
    label: f.toUpperCase(), icon: FileSpreadsheet, onSelect: () => void exportAs(f),
  }));

  const body = (
    <div className={embedded ? "" : "panel"} style={{ overflow: "hidden" }}>
      {toolbar}
      {chips}
      {table}
      {pager}
    </div>
  );

  return (
    <div className={embedded ? "stack-sm" : "stack"}>
      {dialog}
      {filtersOpen ? (
        <Modal title={t.filters} description={list.data ? `${formatNumber(list.data.count, 0)} ${t.rows}` : undefined} onClose={() => setFiltersOpen(false)}
          footer={<>
            <Button disabled={!filterCount} onClick={() => { const n = new URLSearchParams(); if (state.get("search")) n.set("search", state.get("search")!); setState(n); }}>{t.clearFilters}</Button>
            <Button variant="primary" onClick={() => setFiltersOpen(false)}>{t.done}</Button>
          </>}>
          <div className="filter-panel is-sheet">
            {meta.filters.map((f) => <FilterControl key={f.name} filter={f} params={state} set={set} />)}
          </div>
        </Modal>
      ) : null}
      {!embedded ? (
        <PageHeader
          title={meta.title}
          subtitle={list.data ? `${formatNumber(list.data.count, 0)} ${count === 1 ? tr("запис") : tr("записи")}${filtered ? tr(" според филтрите") : ""}` : " "}
          actions={<>
            {operations.slice(0, 2).map((a) => <ActionButton key={a.name} meta={meta} action={a} onDone={invalidate} size="md" />)}
            {reports.length || operations.length > 2 ? (
              <Menu label={t.moreActions} trigger={<Button>{tr("Извештаи и акции")}</Button>} items={[
                ...reports.map((a) => ({ label: a.label, onSelect: () => document.getElementById(`act-${a.name}`)?.click() })),
                ...operations.slice(2).map((a) => ({ label: a.label, onSelect: () => document.getElementById(`act-${a.name}`)?.click(), separatorBefore: false })),
              ]} />
            ) : null}
            {exportItems.length ? (
              <Menu label={t.export} items={exportItems} trigger={<Button icon={Download}>{t.export}</Button>} />
            ) : null}
            {extraActions}
            {meta.permissions.add ? (
              <Tooltip content={<>{t.addNew} <kbd>N</kbd></>}>
                <Button variant="primary" icon={Plus} onClick={() => openNew()}>{t.add}</Button>
              </Tooltip>
            ) : null}
          </>}
        />
      ) : null}
      {/* report and operation dialogs live here (their buttons are hidden; the menu clicks them) */}
      {!embedded ? (
        <div style={{ display: "none" }}>
          {[...reports, ...operations.slice(2)].map((a) => <ActionButton key={a.name} meta={meta} action={a} onDone={invalidate} domId={`act-${a.name}`} />)}
        </div>
      ) : null}
      {above}
      {sFilter ? <StatusOverview meta={meta} filter={sFilter} base={{ ...baseQuery, search: state.get("search") ?? undefined }}
        value={state.get(sFilter.name) ?? ""} onPick={(v) => set(sFilter.name, v)} /> : null}
      {body}
      {selected.length && bulkAllowed ? (
        <div className="bulk-bar" role="region" aria-label={t.selected}>
          <span className="small strong">{selected.length} {t.selected}</span>
          {bulkExtra?.(selected, () => setSelected([]))}
          {meta.bulk_actions.map((b) => {
            // only when every selected row is in a state the action applies to (e.g. approve drafts only)
            const misfit = Object.keys(b.when ?? {}).length > 0 && selected.some((id) => {
              const r = rows.find((x) => x.id === id);
              return r && !Object.entries(b.when!).every(([f, vals]) => vals.includes(String(r[f] ?? "")));
            });
            return (
              <Button key={b.name} size="sm" disabled={misfit} onClick={() => runBulk(b.name, b.label)}
                title={misfit ? tr("Не важи за сите избрани записи") : undefined}>{b.label}</Button>
            );
          })}
          {meta.permissions.delete ? <Button size="sm" variant="danger" icon={Trash2} onClick={() => runBulk("delete", t.delete)}>{t.delete}</Button> : null}
          <IconButton label={tr("Откажи избор")} icon={X} size="sm" onClick={() => setSelected([])} style={{ color: "inherit" }} />
        </div>
      ) : null}
      {creating ? (
        <ResourceFormDialog meta={meta}
          title={`${meta.title_singular || meta.title}: ${t.addNew.toLowerCase()}`}
          onClose={() => setCreating(false)} onSaved={() => { setCreating(false); invalidate(); }} />
      ) : null}
      {peek !== null ? (
        <Drawer title={String(rows.find((r) => r.id === peek)?._label ?? `#${peek}`)} onClose={() => setPeek(null)}
          actions={<Button size="sm" onClick={() => navigate(`${route}/${peek}`)}>{t.openFull}</Button>}>
          <ResourceDetail meta={meta} id={String(peek)} variant="drawer" />
        </Drawer>
      ) : null}
    </div>
  );
}
