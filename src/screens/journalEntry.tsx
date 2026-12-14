/** Налог за книжење: the journal entry editor (Книжење phase 2, docs/plans/knizenje.md §3.5), modelled on PANTHEON's
 * Финансии → Книжење screen in EACore's design language.
 *
 * - Header: journal type (searchable by code or name), number, posting and period date, referent, description,
 *   note, currency; statement types add the statement number and the opening / closing balance.
 * - Totals bar: Должи, Побарува and Салдо, "ИЗРАМНЕТО" when they agree, the signed difference otherwise.
 * - Line grid, keyboard first: Enter and Tab move to the next cell and past the last cell start a new line;
 *   Shift+Tab goes back, ↑ / ↓ change line; an account or partner is found by code or name and Tab takes the match.
 *   Ctrl+Insert adds a line, Ctrl+D duplicates it, Ctrl+Delete removes it, Ctrl+B balances (Израмни).
 *   Which columns show, and in what order, is kept per user.
 * - The detail panel under the grid edits every field of the selected line, with the foreign-currency section.
 * - Toolbar: add / duplicate / delete / move a line, Израмни, Конто картица (a drawer with the account's ledger
 *   lines and running balance), print (PDF, xlsx), and the entry's status actions (submit, approve, post, reverse in
 *   two modes, duplicate the entry, cancel).
 * - A new entry is written in a dialog over the list, as every record is added (`JournalEntryDialog`): the header,
 *   the lines and the selected line as the form's sections, fields in even columns; saved, the entry's page opens
 *   (to submit, post or print it). A saved entry keeps its own page.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown, ArrowUp, BookOpen, CheckCheck, Columns3, Copy, FileSpreadsheet, Link2, Plus, Printer, Save, Trash2,
} from "@/components/icons";

import { api, ApiError, download, openInNewTab, type Query } from "@/api/client";
import type { FieldMeta, ResourceMeta, Row } from "@/api/types";
import { useStored } from "@/app/prefs";
import { useSession } from "@/auth/session";
import { DateInput, DecimalInput, RelatedSelect, rowLabel } from "@/components/inputs";
import {
  Alert, Badge, Button, Drawer, ErrorState, Field, IconButton, Kbd, Modal, PageHeader, Panel, Popover, Skeleton,
  SkeletonPanel, statusTone, Tabs, useConfirm, useToast,
} from "@/components/ui";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { useDocumentTitle } from "@/layout/Page";
import { formatDate, formatMoney, num, todayISO } from "@/lib/format";
import { routeFor, useInvalidateResource, useRecord } from "@/meta/hooks";

import { ActionButton, actionApplies } from "./actions";
import { OpenItemsPicker, PartnerCardTable } from "./openItems";
import { Activity, Attachments } from "./ResourceDetail";

// ── lines ───────────────────────────────────────────────────────────────────

export type Line = Record<string, unknown> & { _key: string };

/** What the server takes for a line (everything else on a line row is a label or read-only). */
const LINE_KEYS = [
  "id", "account", "debit", "credit", "partner", "source_position", "document_number", "link_key", "document_date",
  "due_date", "vat_date", "description", "counter_account", "external_document", "department", "cost_center",
  "project", "vat_code", "vat_amount", "vat_base", "currency", "exchange_rate", "amount_currency", "counterparty_label",
  "contract_ref", "asset", "employee",
];
const FK_KEYS = new Set(["account", "partner", "counter_account", "department", "cost_center", "project", "vat_code",
  "asset", "employee"]);
const DATE_KEYS = new Set(["document_date", "due_date", "vat_date"]);

let seq = 0;
const newKey = () => `n${++seq}`;

export function emptyLine(extra: Record<string, unknown> = {}): Line {
  return { _key: newKey(), account: null, debit: null, credit: null, ...extra };
}

/** Amounts in whole denars ×100, so sums do not drift. */
const cents = (v: unknown) => Math.round(num(v) * 100);
const fromCents = (c: number) => (c / 100).toFixed(2);

export function totals(lines: Line[]) {
  let d = 0, c = 0;
  for (const ln of lines) { d += cents(ln.debit); c += cents(ln.credit); }
  return { debit: d / 100, credit: c / 100, diff: (d - c) / 100, diffCents: d - c };
}

/** Израмни: the difference goes onto the selected line (it changes side when it has to), or, with no line selected,
 * onto a new line with the counter account. Returns null when the entry is already balanced. */
export function balanceLines(lines: Line[], index: number | null, counter?: { id: number; label: string } | null): Line[] | null {
  const { diffCents } = totals(lines);
  if (diffCents === 0) return null;
  if (index !== null && lines[index]) {
    const ln = lines[index];
    const value = cents(ln.debit) - cents(ln.credit) - diffCents;
    return lines.map((x, i) => (i === index ? {
      ...x, debit: value > 0 ? fromCents(value) : null, credit: value < 0 ? fromCents(-value) : null,
    } : x));
  }
  return [...lines, emptyLine({
    account: counter?.id ?? null, account_label: counter?.label ?? "",
    debit: diffCents < 0 ? fromCents(-diffCents) : null, credit: diffCents > 0 ? fromCents(diffCents) : null,
  })];
}

/** A line as the server takes it: empty references and dates as null, missing amounts as 0. */
export function linePayload(ln: Line): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of LINE_KEYS) {
    if (!(k in ln)) continue;
    let v = ln[k];
    if ((FK_KEYS.has(k) || DATE_KEYS.has(k)) && (v === "" || v === undefined)) v = null;
    if (k === "id" && (v === null || v === undefined)) continue;
    out[k] = v;
  }
  out.debit = ln.debit === null || ln.debit === undefined || ln.debit === "" ? "0" : String(ln.debit);
  out.credit = ln.credit === null || ln.credit === undefined || ln.credit === "" ? "0" : String(ln.credit);
  return out;
}

/** Lines as loaded: the empty side of a line (0.00) shows blank, as it was typed. */
function fromServer(rows: Row[] | undefined): Line[] {
  const blank = (v: unknown) => (v === null || v === undefined || num(v) === 0 ? null : v);
  return (rows ?? []).map((r) => ({ ...r, debit: blank(r.debit), credit: blank(r.credit), _key: `s${String(r.id)}` }));
}

// ── columns ─────────────────────────────────────────────────────────────────

type Kind = "text" | "money" | "rate" | "date" | "fk";
export interface Col { name: string; label: string; kind: Kind; width: number; fixed?: boolean; fx?: boolean }

export const COLUMNS: Col[] = [
  { name: "source_position", label: tr("Изв."), kind: "text", width: 64 },
  { name: "account", label: tr("Конто"), kind: "fk", width: 250, fixed: true },
  { name: "partner", label: tr("Партнер"), kind: "fk", width: 210 },
  { name: "document_number", label: tr("Документ"), kind: "text", width: 110 },
  { name: "link_key", label: tr("Врска"), kind: "text", width: 110 },
  { name: "debit", label: tr("Должи"), kind: "money", width: 124, fixed: true },
  { name: "credit", label: tr("Побарува"), kind: "money", width: 124, fixed: true },
  { name: "document_date", label: tr("Дат. док."), kind: "date", width: 128 },
  { name: "due_date", label: tr("Дат. доспевање"), kind: "date", width: 128 },
  { name: "vat_date", label: tr("Дат. ДДВ"), kind: "date", width: 128 },
  { name: "description", label: tr("Опис"), kind: "text", width: 200 },
  { name: "counter_account", label: tr("Противконто"), kind: "fk", width: 200 },
  { name: "external_document", label: tr("Туѓ документ"), kind: "text", width: 120 },
  { name: "department", label: tr("Оддел"), kind: "fk", width: 170 },
  { name: "cost_center", label: tr("Место на трошок"), kind: "fk", width: 170 },
  { name: "project", label: tr("Проект"), kind: "fk", width: 190 },
  { name: "vat_code", label: tr("ДДВ код"), kind: "fk", width: 130 },
  { name: "vat_amount", label: tr("ДДВ износ"), kind: "money", width: 110 },
  { name: "vat_base", label: tr("Основица за ДДВ"), kind: "money", width: 124 },
  { name: "currency", label: tr("Валута"), kind: "text", width: 70, fx: true },
  { name: "exchange_rate", label: tr("Курс"), kind: "rate", width: 96, fx: true },
  { name: "amount_currency", label: tr("Износ во валута"), kind: "money", width: 124, fx: true },
];
const BY_NAME = Object.fromEntries(COLUMNS.map((c) => [c.name, c]));
const DEFAULT_SHOWN = ["source_position", "account", "partner", "document_number", "link_key", "debit", "credit",
  "document_date", "due_date", "description"];

interface ColumnPrefs { order: string[]; shown: string[]; fx: boolean }
const DEFAULT_PREFS: ColumnPrefs = { order: COLUMNS.map((c) => c.name), shown: DEFAULT_SHOWN, fx: false };

/** The columns a person sees, in their order; columns added later fall in at their default place. */
export function visibleColumns(prefs: ColumnPrefs): Col[] {
  const known = prefs.order.filter((n) => BY_NAME[n]);
  const order = [...known, ...COLUMNS.map((c) => c.name).filter((n) => !known.includes(n))];
  return order.map((n) => BY_NAME[n]).filter((c) => c.fixed || (c.fx ? prefs.fx : prefs.shown.includes(c.name)));
}

const POSTING = { is_posting_account: true, is_active: true };

// ── the screen ──────────────────────────────────────────────────────────────

interface JournalType extends Row { code: string; name: string; is_statement?: boolean; statement_account?: number | null;
  default_counter_account?: number | null; default_counter_account_label?: string; allow_manual_lines?: boolean }

type Header = Record<string, unknown>;
const HEADER_KEYS = ["journal_type", "entry_date", "period_date", "referent", "description", "notes", "currency",
  "document_date", "statement_number", "opening_balance", "closing_balance"];

function headerOf(row?: Row): Header {
  if (!row) return { entry_date: todayISO(), period_date: todayISO(), currency: "MKD", description: "", notes: "" };
  return Object.fromEntries([...HEADER_KEYS, "journal_type_label", "referent_label"].map((k) => [k, row[k] ?? null]));
}

const EDITABLE = ["DRAFT", "SUBMITTED"];

export function JournalEntryEditor({ meta, id }: { meta: ResourceMeta; id?: string }) {
  const record = useRecord(meta.endpoint, id);
  if (id && record.isLoading) return <div className="stack"><Skeleton width="40%" height={28} /><SkeletonPanel height={320} /></div>;
  if (id && (record.error || !record.data)) return <ErrorState error={record.error} onRetry={() => void record.refetch()} />;
  return <Editor key={`${id ?? "new"}:${String(record.data?.version ?? "")}`} meta={meta} row={record.data} />;
}

/** A new entry in a dialog over the list, like every other record is added: closing with something typed asks first;
 * saved, `onSaved` gets the entry. */
export function JournalEntryDialog({ meta, onClose, onSaved }: {
  meta: ResourceMeta; onClose: () => void; onSaved: (row: Row) => void;
}) {
  return <Editor meta={meta} dialog={{ onClose, onSaved }} />;
}

interface InDialog { onClose: () => void; onSaved: (row: Row) => void }

function Editor({ meta, row, dialog }: { meta: ResourceMeta; row?: Row; dialog?: InDialog }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const invalidate = useInvalidateResource(meta.endpoint);
  const { session } = useSession();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const route = routeFor(meta.endpoint);
  const fields = useMemo(() => Object.fromEntries(meta.fields.map((f) => [f.name, f])), [meta.fields]);
  const lineFields = useMemo(() => Object.fromEntries((fields.lines?.children ?? []).map((f) => [f.name, f])) as Record<string, FieldMeta>, [fields]);

  const [header, setHeader] = useState<Header>(() => headerOf(row));
  const [lines, setLines] = useState<Line[]>(() => (row ? fromServer(row.lines as Row[]) : [emptyLine(), emptyLine()]));
  const [selected, setSelected] = useState<number | null>(row ? null : 0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [card, setCard] = useState(false);
  const [picker, setPicker] = useState(false);
  const [tab, setTab] = useState("entry");
  const [prefs, setPrefs] = useStored<ColumnPrefs>(`journal.columns.${session?.user?.id ?? "anon"}`, DEFAULT_PREFS);
  const pendingFocus = useRef<{ r: number; c: number } | null>(null);

  const status = String(row?.status ?? "DRAFT");
  const readOnly = row ? !(EDITABLE.includes(status) && meta.permissions.edit) : !meta.permissions.add;
  const cols = useMemo(() => visibleColumns(prefs), [prefs]);
  const title = row ? String(row.entry_number || row._label || tr("Нацрт")) : tr("Нов налог за книжење");
  useDocumentTitle(`${title} — ${meta.title}`);

  const jtEndpoint = fields.journal_type?.related?.endpoint;
  const jt = useQuery({
    queryKey: ["record", jtEndpoint, String(header.journal_type ?? "")],
    queryFn: () => api.get<JournalType>(`${jtEndpoint}${String(header.journal_type)}/`),
    enabled: Boolean(jtEndpoint && header.journal_type),
    staleTime: 60_000,
  });
  const type = header.journal_type ? jt.data : undefined;
  const counter = type?.default_counter_account
    ? { id: type.default_counter_account, label: String(type.default_counter_account_label ?? "") } : null;

  // warn before leaving with unsaved lines
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [dirty]);

  useEffect(() => {
    const f = pendingFocus.current;
    if (!f) return;
    pendingFocus.current = null;
    focusCell(f.r, f.c);
  });

  const setH = (k: string, v: unknown, label?: string) => {
    setHeader((h) => ({ ...h, [k]: v, ...(label !== undefined ? { [`${k}_label`]: label } : {}),
      // the period date follows the posting date until it is set apart
      ...(k === "entry_date" && (h.period_date === h.entry_date || !h.period_date) ? { period_date: v } : {}) }));
    setDirty(true);
  };
  const update = useCallback((r: number, patch: Record<string, unknown>) => {
    setLines((ls) => ls.map((ln, i) => (i === r ? { ...ln, ...patch } : ln)));
    setDirty(true);
  }, []);
  const replaceLines = (next: Line[], select?: number | null) => {
    setLines(next);
    if (select !== undefined) setSelected(select);
    setDirty(true);
  };

  /** A new line takes the document, its date and the description of the line before it. */
  const addLine = (after = lines.length - 1, focus = true) => {
    const prev = lines[after];
    const carry = prev ? { document_number: prev.document_number ?? "", document_date: prev.document_date ?? null,
      description: prev.description ?? "" } : {};
    const next = [...lines.slice(0, after + 1), emptyLine(carry), ...lines.slice(after + 1)];
    replaceLines(next, after + 1);
    if (focus) pendingFocus.current = { r: after + 1, c: Math.max(0, cols.findIndex((c) => c.name === "account")) };
  };
  /** Closing lines for picked open items: after the selected line, replacing it when it is still blank; each
   * carries the line's document and date like a new line does. */
  const addClosingLines = (picked: Record<string, unknown>[]) => {
    if (!picked.length) return;
    const at = selected ?? lines.length - 1;
    const cur = lines[at];
    const blank = cur && !cur.account && !num(cur.debit) && !num(cur.credit);
    const carry = cur ? { document_number: cur.document_number ?? "", document_date: cur.document_date ?? null } : {};
    const made = picked.map((p) => emptyLine({ ...carry, ...p }));
    const start = blank ? at : at + 1;
    replaceLines([...lines.slice(0, start), ...made, ...lines.slice(at + 1)], start + made.length - 1);
  };
  const duplicateLine = (r: number | null) => {
    if (r === null || !lines[r]) return;
    const { id: _id, ...rest } = lines[r];
    void _id;
    replaceLines([...lines.slice(0, r + 1), { ...rest, _key: newKey() }, ...lines.slice(r + 1)], r + 1);
  };
  const deleteLine = (r: number | null) => {
    if (r === null || !lines[r]) return;
    const next = lines.filter((_, i) => i !== r);
    replaceLines(next.length ? next : [emptyLine()], next.length ? Math.min(r, next.length - 1) : 0);
  };
  const moveLine = (r: number | null, by: -1 | 1) => {
    if (r === null || r + by < 0 || r + by >= lines.length) return;
    const next = [...lines];
    [next[r], next[r + by]] = [next[r + by], next[r]];
    replaceLines(next, r + by);
  };
  const balance = () => {
    const next = balanceLines(lines, selected, counter);
    if (!next) { toast(tr("Налогот е веќе израмнет.")); return; }
    replaceLines(next, selected ?? next.length - 1);
  };

  function focusCell(r: number, c: number) {
    const col = cols[c];
    if (!col) return;
    const el = document.getElementById(`je-${r}-${col.name}`);
    if (el) { el.focus(); if (el instanceof HTMLInputElement) el.select(); }
  }
  const nextCell = (r: number, c: number) => {
    if (c < cols.length - 1) focusCell(r, c + 1);
    else if (r < lines.length - 1) focusCell(r + 1, 0);
    else addLine(r);
  };
  const prevCell = (r: number, c: number) => {
    if (c > 0) focusCell(r, c - 1);
    else if (r > 0) focusCell(r - 1, cols.length - 1);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (readOnly || e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    const cell = target.closest<HTMLElement>("[data-cell]");
    if (!cell) return;
    const [r, c] = (cell.dataset.cell ?? "0:0").split(":").map(Number);
    const combo = target.getAttribute("role") === "combobox";
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key === "Insert") { e.preventDefault(); addLine(r); return; }
    if (ctrl && (e.key === "d" || e.key === "D")) { e.preventDefault(); duplicateLine(r); return; }
    if (ctrl && e.key === "Delete") { e.preventDefault(); deleteLine(r); pendingFocus.current = { r: Math.max(0, r - 1), c }; return; }
    if (ctrl && (e.key === "b" || e.key === "B")) { e.preventDefault(); balance(); return; }
    if (e.key === "Enter" && !ctrl && !e.shiftKey) {
      if (combo && target.getAttribute("aria-expanded") === "true") return;
      e.preventDefault(); nextCell(r, c); return;
    }
    if (e.key === "Tab") { e.preventDefault(); if (e.shiftKey) prevCell(r, c); else nextCell(r, c); return; }
    if (!combo && e.key === "ArrowDown" && r < lines.length - 1) { e.preventDefault(); focusCell(r + 1, c); return; }
    if (!combo && e.key === "ArrowUp" && r > 0) { e.preventDefault(); focusCell(r - 1, c); }
  };

  const sums = totals(lines);
  const statementAccount = type?.is_statement ? (type.statement_account ?? null) : null;
  const movement = statementAccount
    ? lines.filter((ln) => Number(ln.account) === statementAccount).reduce((s, ln) => s + cents(ln.debit) - cents(ln.credit), 0) / 100
    : null;
  const computedClosing = movement !== null ? num(header.opening_balance) + movement : null;

  const save = async () => {
    setSaving(true);
    setError(null);
    const body: Record<string, unknown> = {};
    for (const k of HEADER_KEYS) {
      const v = header[k];
      body[k] = v === "" && ["journal_type", "referent", "document_date", "opening_balance", "closing_balance", "period_date"].includes(k) ? null : v;
    }
    body.lines = lines.filter((ln) => ln.account || cents(ln.debit) || cents(ln.credit)).map(linePayload);
    try {
      const saved = row
        ? await api.patch<Row>(`${meta.endpoint}${row.id}/`, body, row.version ?? null)
        : await api.post<Row>(meta.endpoint, body);
      setDirty(false);
      invalidate();
      qc.setQueryData(["record", meta.endpoint, String(saved.id)], saved);
      toast(tr("Налогот е зачуван."), "success");
      if (!row && dialog) dialog.onSaved(saved);
      else if (!row) navigate(`${route}/${saved.id}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) setError(err); else toast(String(err), "danger");
    } finally {
      setSaving(false);
    }
  };

  const afterAction = (res: unknown) => {
    invalidate();
    const r = res as Row | undefined;
    if (r && typeof r === "object" && "id" in r && row && r.id !== row.id) navigate(`${route}/${r.id}`);
    else void qc.invalidateQueries({ queryKey: ["record", meta.endpoint, String(row?.id)] });
  };
  const actions = row ? meta.actions.filter((a) => a.detail && !["reorder_lines", "print_entry"].includes(a.name) && actionApplies(a, row)) : [];
  const primary = actions.find((a) => a.name === "post_entry") ?? actions.find((a) => a.name === "approve") ?? actions.find((a) => a.name === "submit");
  const canPrint = row && meta.actions.some((a) => a.name === "print_entry" && a.allowed !== false);
  const printUrl = row ? `${meta.endpoint}${row.id}/print/` : "";

  const statusBadge = row ? <Badge tone={statusTone(status)}>{String(row.status_display ?? status)}</Badge> : null;
  const headerActions = (
    <>
      {canPrint ? (
        <>
          <IconButton label={tr("Печати налог (PDF)")} icon={Printer} onClick={() => openInNewTab(printUrl)} />
          <IconButton label={tr("Налог во Excel")} icon={FileSpreadsheet} onClick={() => void download(printUrl, { file_format: "xlsx" })} />
        </>
      ) : null}
      {dirty ? null : actions.filter((a) => a !== primary).map((a) => (
        <ActionButton key={a.name} meta={meta} action={a} row={row} onDone={afterAction} size="md" />
      ))}
      {!readOnly ? <Button icon={Save} variant={dirty || !row ? "primary" : "default"} disabled={saving || (!dirty && Boolean(row))} onClick={() => void save()}>{tr("Зачувај")}</Button> : null}
      {primary && !dirty ? <ActionButton meta={meta} action={primary} row={row} onDone={afterAction} size="md" variant="primary" /> : null}
    </>
  );

  const sel = selected !== null ? lines[selected] : undefined;
  const totalsBar = (
    <TotalsBar debit={sums.debit} credit={sums.credit} diff={sums.diff} movement={movement}
      opening={type?.is_statement ? (header.opening_balance ?? null) : undefined} closing={computedClosing} />
  );
  const grid = (
    <Panel flush>
      <div className="boq-toolbar je-toolbar" role="toolbar" aria-label={tr("Ставки")}>
        {readOnly ? null : (
          <>
            <Button size="sm" icon={Plus} onClick={() => addLine(selected ?? lines.length - 1)}>{tr("Додај ред")}</Button>
            <Button size="sm" icon={Copy} disabled={selected === null} onClick={() => duplicateLine(selected)}>{tr("Дуплирај ред")}</Button>
            <Button size="sm" icon={Trash2} disabled={selected === null} onClick={() => deleteLine(selected)}>{tr("Избриши ред")}</Button>
            <IconButton size="sm" label={tr("Нагоре")} icon={ArrowUp} disabled={!selected} onClick={() => moveLine(selected, -1)} />
            <IconButton size="sm" label={tr("Надолу")} icon={ArrowDown} disabled={selected === null || selected >= lines.length - 1} onClick={() => moveLine(selected, 1)} />
            <Button size="sm" icon={CheckCheck} onClick={balance}>{tr("Израмни")}</Button>
            <Button size="sm" icon={Link2} onClick={() => setPicker(true)}>{tr("Отворени ставки")}</Button>
          </>
        )}
        <Button size="sm" icon={BookOpen} onClick={() => setCard(true)}>{tr("Конто картица")}</Button>
        <span className="spacer" />
        <ColumnSettings prefs={prefs} setPrefs={setPrefs} />
      </div>
      <div className="table-wrap je-grid" onKeyDown={onGridKey}>
        <table className="table ea-table compact lined">
          <thead>
            <tr>
              <th className="num je-pos">{tr("Поз.")}</th>
              {cols.map((c) => <th key={c.name} className={c.kind === "money" || c.kind === "rate" ? "num" : undefined} style={{ minWidth: c.width }}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {lines.map((ln, r) => (
              <tr key={ln._key} className={r === selected ? "is-checked" : undefined} onFocusCapture={() => setSelected(r)}
                onClick={() => setSelected(r)} aria-selected={r === selected}>
                <td className="num je-pos">{r + 1}</td>
                {cols.map((c, ci) => (
                  <td key={c.name} data-cell={`${r}:${ci}`} className={c.kind === "money" || c.kind === "rate" ? "num" : undefined}>
                    <Cell col={c} line={ln} r={r} readOnly={readOnly} field={lineFields[c.name]} onChange={(p) => update(r, p)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              {cols.map((c) => (
                <td key={c.name} className={c.kind === "money" ? "num" : undefined}>
                  {c.name === "debit" ? formatMoney(sums.debit) : c.name === "credit" ? formatMoney(sums.credit)
                    : c.name === "account" ? tr("Вкупно ({0} ставки)", String(lines.length)) : null}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      {readOnly ? null : (
        <p className="je-keys small muted">
          <Kbd>Enter</Kbd>/<Kbd>Tab</Kbd> {tr("следно поле, нов ред по последното")} · <Kbd>↑</Kbd><Kbd>↓</Kbd> {tr("ред")} · <Kbd>Ctrl</Kbd>+<Kbd>Ins</Kbd> {tr("нов ред")} · <Kbd>Ctrl</Kbd>+<Kbd>D</Kbd> {tr("дуплирај")} · <Kbd>Ctrl</Kbd>+<Kbd>Del</Kbd> {tr("избриши")} · <Kbd>Ctrl</Kbd>+<Kbd>B</Kbd> {tr("израмни")}
        </p>
      )}
    </Panel>
  );
  const overlays = (
    <>
      {picker ? (
        <OpenItemsPicker partner={(sel?.partner as number) ?? null} partnerLabel={String(sel?.partner_label ?? "")}
          account={(sel?.account as number) ?? null} onClose={() => setPicker(false)}
          onPick={(picked) => addClosingLines(picked)} />
      ) : null}
      {card ? (
        <AccountCard account={(sel?.account as number) ?? null} accountLabel={String(sel?.account_label ?? "")}
          partner={(sel?.partner as number) ?? null} partnerLabel={String(sel?.partner_label ?? "")}
          accountField={lineFields.account} partnerField={lineFields.partner} onClose={() => setCard(false)} />
      ) : null}
    </>
  );

  if (dialog) {
    const close = async () => {
      if (dirty && !(await confirm({ title: t.leaveTitle, text: t.leaveText, confirmLabel: t.leave, danger: true }))) return;
      setDirty(false);
      dialog.onClose();
    };
    const position = (selected ?? 0) + 1;
    return (
      <>
        <Modal size="xl" className="je-dialog" title={`${meta.title_singular || meta.title}: ${t.addNew.toLowerCase()}`}
          onClose={() => void close()}>
          <div className="form je-form">
            <p className="required-note">{t.requiredNote}</p>
            {error ? <Alert tone="danger" title={tr("Налогот не е зачуван")}>{errorLines(error)}</Alert> : null}
            <section className="form-section" aria-label={tr("Заглавие на налогот")}>
              <h3 className="section-title">{tr("Заглавие на налогот")}</h3>
              <HeaderFields meta={meta} header={header} setH={setH} readOnly={readOnly} type={type} row={row}
                computedClosing={computedClosing} even />
            </section>
            <section className="form-section" aria-label={tr("Ставки")}>
              <h3 className="section-title">{tr("Ставки")}</h3>
              {totalsBar}
              {grid}
            </section>
            {sel ? (
              <section className="form-section" aria-label={tr("Позиција {0}", String(position))}>
                <h3 className="section-title">{tr("Позиција {0}", String(position))} · {tr("Сите полиња на избраната ставка")}</h3>
                <LineFields key={sel._key} line={sel} readOnly={readOnly} fields={lineFields} onChange={(p) => update(selected ?? 0, p)} />
              </section>
            ) : null}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <span className="spacer" />
              <Button onClick={() => void close()}>{t.cancel}</Button>
              <Button variant="primary" busy={saving} disabled={readOnly} onClick={() => void save()}>{t.save}</Button>
            </div>
          </div>
        </Modal>
        {overlays}
        {confirmDialog}
      </>
    );
  }

  return (
    <div className="stack je-editor">
      <PageHeader back={{ to: route, label: meta.title }} title={title} status={statusBadge}
        subtitle={type ? `${type.code} ${type.name}` : meta.title_singular} actions={headerActions}>
        {dirty ? <span className="je-dirty">{tr("Незачувани промени")}</span> : null}
      </PageHeader>
      {row ? <Tabs value={tab} onChange={setTab} label={title} tabs={[
        { key: "entry", label: tr("Налог") }, { key: "activity", label: tr("Активност") }, { key: "attachments", label: tr("Прилози") },
      ]} /> : null}
      {tab === "activity" && row ? <Panel><Activity meta={meta} row={row} /></Panel> : null}
      {tab === "attachments" && row ? <Panel><Attachments meta={meta} row={row} canEdit={Boolean(meta.permissions.attach ?? meta.permissions.edit)} /></Panel> : null}
      {tab !== "entry" ? null : (
        <>
          {error ? <Alert tone="danger" title={tr("Налогот не е зачуван")}>{errorLines(error)}</Alert> : null}
          {row && dirty && actions.length ? <Alert tone="info">{tr("Зачувајте ги промените пред книжење или друга акција.")}</Alert> : null}
          <HeaderPanel meta={meta} header={header} setH={setH} readOnly={readOnly} type={type} row={row}
            computedClosing={computedClosing} />
          {totalsBar}
          {grid}
          {sel ? (
            <LinePanel key={sel._key} line={sel} position={(selected ?? 0) + 1} readOnly={readOnly} fields={lineFields}
              onChange={(p) => update(selected ?? 0, p)} />
          ) : null}
        </>
      )}
      {overlays}
    </div>
  );
}

function errorLines(err: ApiError): ReactNode {
  const extra: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") extra.push(path ? `${path}: ${v}` : v);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, typeof x === "object" && x !== null ? `${path} ${tr("ставка")} ${i + 1}` : path));
    else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => walk(x, path ? `${path} · ${k}` : k));
  };
  walk(err.errors as unknown, "");
  const unique = [...new Set(extra)].filter((m) => m !== err.message);
  return (
    <>
      <div>{err.message}</div>
      {unique.length ? <ul className="small">{unique.slice(0, 8).map((m) => <li key={m}>{m}</li>)}</ul> : null}
    </>
  );
}

// ── header and totals ───────────────────────────────────────────────────────

type HeaderProps = {
  meta: ResourceMeta; header: Header; setH: (k: string, v: unknown, label?: string) => void; readOnly: boolean;
  type?: JournalType; row?: Row; computedClosing: number | null;
};

function HeaderPanel(props: HeaderProps) {
  return <Panel><HeaderFields {...props} /></Panel>;
}

/** Field widths of the header. The page packs it into two rows; the dialog (`even`) keeps every row full on the same
 * quarter lines: type, dates and referent, then description, note and currency, then a statement's three fields. */
const HEAD_WIDTHS = {
  page: { journal_type: "w-3", number: "w-2", entry_date: "w-2", period_date: "w-2", referent: "w-3", description: "w-6",
    notes: "w-4", currency: "w-2", statement_number: "w-2", opening_balance: "w-3", closing_balance: "w-3" },
  even: { journal_type: "w-3", number: "w-3", entry_date: "w-3", period_date: "w-3", referent: "w-3", description: "w-6",
    notes: "w-3", currency: "w-3", statement_number: "w-4", opening_balance: "w-4", closing_balance: "w-4" },
};

function HeaderFields({ meta, header, setH, readOnly, type, row, computedClosing, even }: HeaderProps & { even?: boolean }) {
  const f = Object.fromEntries(meta.fields.map((x) => [x.name, x]));
  const locked = readOnly;
  const w = HEAD_WIDTHS[even ? "even" : "page"];
  // a new entry in the dialog has no number yet (it is given on posting): the field is left out, not shown empty
  const showNumber = !(even && !row?.entry_number);
  return (
    <div className="form-grid je-head">
      <Field label={tr("Вид на налог")} htmlFor="je-type" className={w.journal_type}
        help={!header.journal_type && !locked ? tr("Празно: видот за рачни налози од поставките.") : undefined}>
        <RelatedSelect id="je-type" related={f.journal_type?.related} value={(header.journal_type as number) ?? null}
          initialLabel={String(header.journal_type_label ?? "")} disabled={locked || Boolean(row?.entry_number)}
          filters={{ is_active: true }} selectOnTab onChange={(v, r) => setH("journal_type", v, r ? rowLabel(r) : "")} />
      </Field>
      {showNumber ? (
        <Field label={tr("Број")} className={w.number} help={row?.entry_number ? undefined : tr("Се доделува при книжење.")}>
          <input className="form-control mono" value={String(row?.entry_number ?? "")} disabled readOnly />
        </Field>
      ) : null}
      <Field label={tr("Датум на книжење")} htmlFor="je-date" className={w.entry_date} required>
        <DateInput id="je-date" value={header.entry_date} disabled={locked} onChange={(v) => setH("entry_date", v)} />
      </Field>
      <Field label={tr("Дат. на период")} htmlFor="je-pdate" className={w.period_date}>
        <DateInput id="je-pdate" value={header.period_date} disabled={locked} onChange={(v) => setH("period_date", v)} />
      </Field>
      <Field label={tr("Референт")} htmlFor="je-ref" className={w.referent}>
        <RelatedSelect id="je-ref" related={f.referent?.related} value={(header.referent as number) ?? null}
          initialLabel={String(header.referent_label ?? "")} disabled={locked} placeholder={tr("Составувачот")}
          onChange={(v, r) => setH("referent", v, r ? rowLabel(r) : "")} />
      </Field>
      <Field label={tr("Опис")} htmlFor="je-desc" className={w.description}>
        <input id="je-desc" className="form-control" value={String(header.description ?? "")} disabled={locked}
          maxLength={255} onChange={(e) => setH("description", e.target.value)} />
      </Field>
      <Field label={tr("Напомена")} htmlFor="je-notes" className={w.notes} help={tr("Причина / основ на налогот.")}>
        <input id="je-notes" className="form-control" value={String(header.notes ?? "")} disabled={locked}
          onChange={(e) => setH("notes", e.target.value)} />
      </Field>
      <Field label={tr("Валута")} htmlFor="je-cur" className={w.currency}>
        <input id="je-cur" className="form-control" value={String(header.currency ?? "MKD")} disabled={locked} maxLength={3}
          onChange={(e) => setH("currency", e.target.value.toUpperCase())} />
      </Field>
      {type?.is_statement ? (
        <>
          <Field label={tr("Извод бр.")} htmlFor="je-stmt" className={w.statement_number}>
            <input id="je-stmt" className="form-control" value={String(header.statement_number ?? "")} disabled={locked}
              onChange={(e) => setH("statement_number", e.target.value)} />
          </Field>
          <Field label={tr("Претходна состојба")} htmlFor="je-open" className={w.opening_balance} help={tr("Од претходниот извод, ако е празно.")}>
            <DecimalInput id="je-open" value={header.opening_balance} disabled={locked} onChange={(v) => setH("opening_balance", v)} />
          </Field>
          <Field label={tr("Нова состојба")} htmlFor="je-close" className={w.closing_balance}
            help={computedClosing !== null ? tr("Пресметано: {0}", formatMoney(computedClosing)) : undefined}>
            <DecimalInput id="je-close" value={header.closing_balance} disabled={locked} onChange={(v) => setH("closing_balance", v)} />
          </Field>
        </>
      ) : null}
    </div>
  );
}

export function TotalsBar({ debit, credit, diff, movement, opening, closing }: {
  debit: number; credit: number; diff: number; movement?: number | null; opening?: unknown; closing?: number | null;
}) {
  const balanced = Math.round(diff * 100) === 0 && debit !== 0;
  return (
    <div className="je-totals" role="status" aria-live="polite">
      <div><span>{tr("Должи")}</span><strong className="num">{formatMoney(debit)}</strong></div>
      <div><span>{tr("Побарува")}</span><strong className="num">{formatMoney(credit)}</strong></div>
      <div className={balanced ? "is-even" : "is-off"}>
        <span>{tr("Салдо")}</span>
        <strong className="num">{balanced ? tr("ИЗРАМНЕТО") : formatMoney(diff)}</strong>
      </div>
      {opening !== undefined ? (
        <>
          <div><span>{tr("Претходна состојба")}</span><strong className="num">{formatMoney(num(opening))}</strong></div>
          <div><span>{tr("Промет на изводот")}</span><strong className="num">{formatMoney(movement ?? 0)}</strong></div>
          <div><span>{tr("Нова состојба")}</span><strong className="num">{closing !== null && closing !== undefined ? formatMoney(closing) : "—"}</strong></div>
        </>
      ) : null}
    </div>
  );
}

// ── cells and the line panel ────────────────────────────────────────────────

function Cell({ col, line, r, readOnly, field, onChange }: {
  col: Col; line: Line; r: number; readOnly: boolean; field?: FieldMeta; onChange: (patch: Record<string, unknown>) => void;
}) {
  const id = `je-${r}-${col.name}`;
  const v = line[col.name];
  const label = `${col.label}, ${tr("ставка")} ${r + 1}`;
  if (readOnly) {
    if (col.kind === "fk") return <span>{String(line[`${col.name}_label`] ?? "")}</span>;
    if (col.kind === "money") return <span>{v === null || v === undefined || num(v) === 0 ? "" : formatMoney(v)}</span>;
    if (col.kind === "date") return <span>{v ? formatDate(v) : ""}</span>;
    return <span>{String(v ?? "")}</span>;
  }
  switch (col.kind) {
    case "fk":
      return (
        <RelatedSelect id={id} related={field?.related} value={(v as number) ?? null} selectOnTab
          initialLabel={String(line[`${col.name}_label`] ?? "")}
          filters={col.name === "account" || col.name === "counter_account" ? POSTING : undefined}
          onChange={(val, row) => onChange({ [col.name]: val, [`${col.name}_label`]: row ? rowLabel(row) : "" })} />
      );
    case "money":
    case "rate":
      return (
        <DecimalInput id={id} aria-label={label} className="sm" value={v} places={col.kind === "rate" ? 6 : 2}
          onChange={(val) => onChange(col.name === "debit" && val && num(val) !== 0 ? { debit: val, credit: null }
            : col.name === "credit" && val && num(val) !== 0 ? { credit: val, debit: null } : { [col.name]: val })} />
      );
    case "date":
      return <DateInput id={id} aria-label={label} className="sm" value={v} onChange={(val) => onChange({ [col.name]: val })} />;
    default:
      return (
        <input id={id} aria-label={label} className="form-control sm" value={String(v ?? "")}
          maxLength={col.name === "currency" ? 3 : undefined}
          onChange={(e) => onChange({ [col.name]: col.name === "currency" ? e.target.value.toUpperCase() : e.target.value })} />
      );
  }
}

const PANEL_GROUPS: { title: string; names: string[] }[] = [
  { title: tr("Ставка"), names: ["account", "partner", "debit", "credit", "source_position", "document_number", "link_key",
    "document_date", "due_date", "vat_date", "description", "counter_account", "external_document"] },
  { title: tr("Аналитика"), names: ["department", "cost_center", "project", "vat_code", "vat_amount", "vat_base"] },
  { title: tr("Девизно книжење"), names: ["currency", "exchange_rate", "amount_currency"] },
];

/** Widths of the line's fields (others w-2), each group's rows full: account, partner and the amounts; the
 * document's six short fields; description, counter account and outside document; the analytics and VAT in thirds;
 * the foreign-currency three in thirds. */
const LINE_WIDTHS: Record<string, string> = {
  account: "w-4", partner: "w-4", description: "w-6", counter_account: "w-4", department: "w-4", cost_center: "w-4",
  project: "w-4", vat_code: "w-4", vat_amount: "w-4", vat_base: "w-4", currency: "w-4", exchange_rate: "w-4",
  amount_currency: "w-4",
};

type LineProps = { line: Line; readOnly: boolean; fields: Record<string, FieldMeta>; onChange: (patch: Record<string, unknown>) => void };

function LinePanel({ position, ...props }: LineProps & { position: number }) {
  return (
    <Panel title={tr("Позиција {0}", String(position))} sub={tr("Сите полиња на избраната ставка")}>
      <LineFields {...props} />
    </Panel>
  );
}

function LineFields({ line, readOnly, fields, onChange }: LineProps) {
  return (
    <div className="stack">
      {PANEL_GROUPS.map((g) => (
        <fieldset key={g.title} className="je-group">
          <legend className="small muted">{g.title}</legend>
          <div className="form-grid">
            {g.names.map((n) => {
              const col = BY_NAME[n];
              return (
                <Field key={n} label={col.label} htmlFor={`je-p-${n}`} className={LINE_WIDTHS[n] ?? "w-2"}>
                  <PanelInput col={col} line={line} readOnly={readOnly} field={fields[n]} onChange={onChange} />
                </Field>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function PanelInput({ col, line, readOnly, field, onChange }: {
  col: Col; line: Line; readOnly: boolean; field?: FieldMeta; onChange: (patch: Record<string, unknown>) => void;
}) {
  const id = `je-p-${col.name}`;
  const v = line[col.name];
  if (col.kind === "fk") {
    return <RelatedSelect id={id} related={field?.related} value={(v as number) ?? null} disabled={readOnly}
      initialLabel={String(line[`${col.name}_label`] ?? "")}
      filters={col.name === "account" || col.name === "counter_account" ? POSTING : undefined}
      onChange={(val, row) => onChange({ [col.name]: val, [`${col.name}_label`]: row ? rowLabel(row) : "" })} />;
  }
  if (col.kind === "money" || col.kind === "rate") {
    return <DecimalInput id={id} value={v} disabled={readOnly} places={col.kind === "rate" ? 6 : 2}
      onChange={(val) => onChange(col.name === "debit" && val && num(val) !== 0 ? { debit: val, credit: null }
        : col.name === "credit" && val && num(val) !== 0 ? { credit: val, debit: null } : { [col.name]: val })} />;
  }
  if (col.kind === "date") return <DateInput id={id} value={v} disabled={readOnly} onChange={(val) => onChange({ [col.name]: val })} />;
  return <input id={id} className="form-control" value={String(v ?? "")} disabled={readOnly}
    onChange={(e) => onChange({ [col.name]: col.name === "currency" ? e.target.value.toUpperCase() : e.target.value })} />;
}

// ── column settings ─────────────────────────────────────────────────────────

function ColumnSettings({ prefs, setPrefs }: { prefs: ColumnPrefs; setPrefs: (p: ColumnPrefs) => void }) {
  const order = [...prefs.order.filter((n) => BY_NAME[n] && !BY_NAME[n].fx),
    ...COLUMNS.filter((c) => !c.fx && !prefs.order.includes(c.name)).map((c) => c.name)];
  const move = (i: number, by: -1 | 1) => {
    const next = [...order];
    if (i + by < 0 || i + by >= next.length) return;
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setPrefs({ ...prefs, order: [...next, ...COLUMNS.filter((c) => c.fx).map((c) => c.name)] });
  };
  const toggle = (name: string, on: boolean) => setPrefs({ ...prefs, shown: on ? [...prefs.shown, name] : prefs.shown.filter((n) => n !== name) });
  return (
    <Popover trigger={<Button size="sm" icon={Columns3}>{tr("Колони")}</Button>} align="end">
      <div className="je-cols stack-sm">
        <strong className="small">{tr("Колони во табелата")}</strong>
        <ul>
          {order.map((n, i) => {
            const c = BY_NAME[n];
            return (
              <li key={n} className="row-tight">
                <label className="row-tight grow">
                  <input type="checkbox" checked={c.fixed || prefs.shown.includes(n)} disabled={c.fixed} onChange={(e) => toggle(n, e.target.checked)} />
                  {c.label}
                </label>
                <IconButton size="sm" label={tr("Нагоре")} icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} />
                <IconButton size="sm" label={tr("Надолу")} icon={ArrowDown} disabled={i === order.length - 1} onClick={() => move(i, 1)} />
              </li>
            );
          })}
        </ul>
        <label className="row-tight">
          <input type="checkbox" checked={prefs.fx} onChange={(e) => setPrefs({ ...prefs, fx: e.target.checked })} />
          {tr("Девизно книжење (валута, курс, износ во валута)")}
        </label>
        <Button size="sm" variant="ghost" onClick={() => setPrefs(DEFAULT_PREFS)}>{tr("Врати основни колони")}</Button>
      </div>
    </Popover>
  );
}

// ── account card ────────────────────────────────────────────────────────────

interface CardRow { line_id: number; entry_id: number; entry_number: string; period_date: string; journal_type: string;
  account_code: string; document_number: string; link_key: string; partner: string; description: string;
  debit: string; credit: string; balance: string }
interface CardData { account: { account_code: string; account_name: string }; from: string; to: string;
  opening_balance: string; rows: CardRow[]; total_debit: string; total_credit: string; closing_balance: string }

function AccountCard({ account, accountLabel, partner, partnerLabel, accountField, partnerField, onClose }: {
  account: number | null; accountLabel: string; partner: number | null; partnerLabel: string;
  accountField?: FieldMeta; partnerField?: FieldMeta; onClose: () => void;
}) {
  const [mode, setMode] = useState<"account" | "partner">("account");
  const [acc, setAcc] = useState<number | null>(account);
  const [part, setPart] = useState<number | null>(null);
  const [allAccounts, setAllAccounts] = useState(false);
  const [linkKey, setLinkKey] = useState("");
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const query: Query = { account: acc ?? undefined, partner: part ?? undefined, link_key: linkKey || undefined, from, to };
  const q = useQuery({
    queryKey: ["account-card", query],
    queryFn: () => api.get<CardData>("/accounting/ledger/account-card/", query),
    enabled: Boolean(acc) && mode === "account",
  });
  const d = mode === "account" ? q.data : undefined;
  const cardPartner = part ?? partner;
  return (
    <Drawer wide title={mode === "account" ? tr("Конто картица") : tr("Картица на партнер")} onClose={onClose}>
      <div className="stack">
        <Tabs label={tr("Картица")} value={mode} onChange={setMode}
          tabs={[{ key: "account", label: tr("Конто") }, { key: "partner", label: tr("Партнер") }]} />
        <div className="form-grid">
          <Field label={tr("Конто")} htmlFor="card-acc" className="w-6">
            <RelatedSelect id="card-acc" related={accountField?.related} value={acc} initialLabel={accountLabel} onChange={(v) => setAcc(v)} />
          </Field>
          <Field label={tr("Партнер")} htmlFor="card-partner" className="w-6">
            <RelatedSelect id="card-partner" related={partnerField?.related} value={part}
              initialLabel={part === partner ? partnerLabel : undefined} onChange={(v) => setPart(v)}
              placeholder={mode === "partner" ? (partner ? partnerLabel : tr("Изберете партнер"))
                : partner ? tr("Сите (избраната ставка: {0})", partnerLabel) : tr("Сите")} />
          </Field>
          <Field label={tr("Врска")} htmlFor="card-link" className="w-4">
            <input id="card-link" className="form-control" value={linkKey} onChange={(e) => setLinkKey(e.target.value.trim())} />
          </Field>
          <Field label={tr("Од")} htmlFor="card-from" className="w-4"><DateInput id="card-from" value={from} onChange={setFrom} /></Field>
          <Field label={tr("До")} htmlFor="card-to" className="w-4"><DateInput id="card-to" value={to} onChange={setTo} /></Field>
        </div>
        {mode === "partner" ? (
          <>
            <label className="check"><input type="checkbox" checked={allAccounts} disabled={Boolean(acc)}
              onChange={(e) => setAllAccounts(e.target.checked)} />{tr("Сите конта (не само конта со отворени ставки)")}</label>
            <PartnerCardTable partner={cardPartner} account={acc} linkKey={linkKey} from={from} to={to} allAccounts={allAccounts} />
          </>
        ) : null}
        {mode === "account" && !acc ? <Alert tone="info">{tr("Изберете конто.")}</Alert> : null}
        {mode === "account" && q.isLoading && acc ? <SkeletonPanel /> : null}
        {mode === "account" && q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
        {d ? (
          <div className="table-wrap">
            <table className="table ea-table compact je-card">
              <caption className="small muted">{`${d.account.account_code} ${d.account.account_name} · ${formatDate(d.from)} – ${formatDate(d.to)}`}</caption>
              <thead>
                <tr>
                  <th>{tr("Дат. на период")}</th><th>{tr("Налог")}</th><th>{tr("Документ")}</th><th>{tr("Врска")}</th>
                  <th>{tr("Партнер")}</th><th>{tr("Опис")}</th><th className="num">{tr("Должи")}</th>
                  <th className="num">{tr("Побарува")}</th><th className="num">{tr("Салдо")}</th>
                </tr>
              </thead>
              <tbody>
                <tr className="je-card-open"><td colSpan={8}>{tr("Почетно салдо")}</td><td className="num">{formatMoney(d.opening_balance)}</td></tr>
                {d.rows.map((r) => (
                  <tr key={r.line_id}>
                    <td>{formatDate(r.period_date)}</td>
                    <td className="mono nowrap"><Link to={`/accounting/journal-entries/${r.entry_id}`}>{r.entry_number || `#${r.entry_id}`}</Link></td>
                    <td>{r.document_number}</td><td>{r.link_key}</td><td>{r.partner}</td><td className="je-card-desc">{r.description}</td>
                    <td className="num">{num(r.debit) ? formatMoney(r.debit) : ""}</td>
                    <td className="num">{num(r.credit) ? formatMoney(r.credit) : ""}</td>
                    <td className={`num${num(r.balance) < 0 ? " neg" : ""}`}>{formatMoney(r.balance)}</td>
                  </tr>
                ))}
                {d.rows.length === 0 ? <tr><td colSpan={9} className="muted">{tr("Нема книжења во периодот.")}</td></tr> : null}
              </tbody>
              <tfoot>
                <tr><td colSpan={6}>{tr("Промет / крајно салдо")}</td><td className="num">{formatMoney(d.total_debit)}</td>
                  <td className="num">{formatMoney(d.total_credit)}</td><td className="num">{formatMoney(d.closing_balance)}</td></tr>
              </tfoot>
            </table>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
