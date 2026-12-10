/**
 * Period-end dialogs (Книжење phase 5, erp-backend docs/plans/knizenje.md): Пресметка of a posting template,
 * Почетна состојба from xlsx, the year-end close steps and (phase 6) Курсни разлики. They open from the record / list actions of
 * their resources (actionForms.tsx), so the generic screens stay as they are.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ApiError, buildUrl } from "@/api/client";
import type { ResourceMeta, Row } from "@/api/types";
import { DateInput } from "@/components/inputs";
import { Alert, Badge, Button, EmptyState, ErrorState, Field, Modal, SkeletonPanel, useToast } from "@/components/ui";
import { tr } from "@/i18n";
import { formatDate, formatMoney, isoLocal, num } from "@/lib/format";

import type { ActionFormProps } from "./actionForms";

const today = new Date();
const monthStart = isoLocal(new Date(today.getFullYear(), today.getMonth(), 1));
const monthEnd = isoLocal(new Date(today.getFullYear(), today.getMonth() + 1, 0));

function Opener({ action, size, domId, variant, title, children }: ActionFormProps & {
  title: string; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={domId} size={size} variant={variant} onClick={() => setOpen(true)}>{action.label}</Button>
      {open ? <Modal size="lg" title={title} onClose={() => setOpen(false)}>{children(() => setOpen(false))}</Modal> : null}
    </>
  );
}

function EntryLink({ id, number }: { id: number; number: string }) {
  return <Link to={`/accounting/journal-entries/${id}`}>{number}</Link>;
}

// ── Пресметка ────────────────────────────────────────────────────────────────

interface CalcLine { position: number; account_code: string; account_name: string; debit: string; credit: string; description: string }
interface CalcRow { position: number; name: string; formula: string; value: string | null; error: string; lines: CalcLine[] }
interface CalcResult {
  rows: CalcRow[]; lines: CalcLine[]; total_debit: string; total_credit: string; balanced: boolean; errors: number;
  warnings: string[]; journal_type: string; entry?: { id: number; entry_number: string };
}

export function TemplateCalculate(props: ActionFormProps) {
  return <Opener {...props} title={tr("Пресметка: {0}", String(props.row?.code ?? ""))}>
    {(close) => <TemplateCalculateForm meta={props.meta} row={props.row} onClose={close} onDone={props.onDone} />}
  </Opener>;
}

export function TemplateCalculateForm({ meta, row, onClose, onDone }: { meta: ResourceMeta; row?: Row; onClose: () => void; onDone?: (r: unknown) => void }) {
  const [from, setFrom] = useState<string | null>(monthStart);
  const [to, setTo] = useState<string | null>(monthEnd);
  const [entryDate, setEntryDate] = useState<string | null>(null);
  const [result, setResult] = useState<CalcResult | null>(null);
  const [busy, setBusy] = useState<"" | "calc" | "create">("");
  const [error, setError] = useState("");
  const toast = useToast();
  const url = `${meta.endpoint}${row?.id}/calculate/`;
  const body = { date_from: from, date_to: to, entry_date: entryDate };

  const run = async (create: boolean) => {
    setBusy(create ? "create" : "calc");
    setError("");
    try {
      const res = create ? await api.post<CalcResult>(url, body) : await api.get<CalcResult>(url, { date_from: from ?? "", date_to: to ?? "" });
      setResult(res);
      if (create && res.entry) {
        toast(tr("Налогот {0} е креиран во подготовка.", res.entry.entry_number), "success");
        onDone?.(res);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="stack">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="form-grid">
        <Field label={tr("Датум од")} htmlFor="tc-from" className="w-4"><DateInput id="tc-from" value={from} onChange={setFrom} /></Field>
        <Field label={tr("Датум до")} htmlFor="tc-to" className="w-4" required><DateInput id="tc-to" value={to} onChange={setTo} /></Field>
        <Field label={tr("Датум на налогот")} htmlFor="tc-date" className="w-4" help={tr("Празно: крајниот датум.")}>
          <DateInput id="tc-date" value={entryDate} onChange={setEntryDate} /></Field>
      </div>
      <div className="row">
        <Button variant={result ? "default" : "primary"} busy={busy === "calc"} disabled={!to || Boolean(busy)} onClick={() => void run(false)}>{tr("Пресметај")}</Button>
      </div>
      {result ? (
        <>
          {result.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
          <div className="table-wrap">
            <table className="table ea-table compact">
              <caption className="sr-only">{tr("Ставки на предлогот")}</caption>
              <thead><tr><th>{tr("Поз.")}</th><th>{tr("Назив")}</th><th>{tr("Формула")}</th><th className="num">{tr("Вредност")}</th></tr></thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.position}>
                    <td className="mono">{r.position}</td><td>{r.name}</td><td className="mono small">{r.formula}</td>
                    <td className="num">{r.error ? <Badge tone="danger" plain>{r.error}</Badge> : formatMoney(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.lines.length ? (
            <div className="table-wrap">
              <table className="table ea-table compact">
                <caption className="pe-caption">{tr("Ставки на налогот (вид {0})", result.journal_type || "—")}</caption>
                <thead><tr><th>{tr("Поз.")}</th><th>{tr("Конто")}</th><th>{tr("Опис")}</th><th className="num">{tr("Должи")}</th><th className="num">{tr("Побарува")}</th></tr></thead>
                <tbody>
                  {result.lines.map((ln, i) => (
                    <tr key={i}><td className="mono">{ln.position}</td><td className="mono" title={ln.account_name}>{ln.account_code}</td>
                      <td>{ln.description}</td><td className="num">{num(ln.debit) ? formatMoney(ln.debit) : ""}</td>
                      <td className="num">{num(ln.credit) ? formatMoney(ln.credit) : ""}</td></tr>
                  ))}
                </tbody>
                <tfoot><tr><th colSpan={3}>{result.balanced ? tr("Израмнето") : tr("Не е израмнето")}</th>
                  <th className="num">{formatMoney(result.total_debit)}</th><th className="num">{formatMoney(result.total_credit)}</th></tr></tfoot>
              </table>
            </div>
          ) : <EmptyState compact title={tr("Нема ништо за книжење: сите ставки се 0.")} />}
          {result.entry ? (
            <Alert tone="success" title={tr("Налогот е креиран во подготовка.")}>
              <EntryLink id={result.entry.id} number={result.entry.entry_number} />
            </Alert>
          ) : null}
        </>
      ) : null}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose}>{tr("Затвори")}</Button>
        <Button variant="primary" busy={busy === "create"} onClick={() => void run(true)}
          disabled={!result || Boolean(result.entry) || result.errors > 0 || !result.lines.length || Boolean(busy)}>
          {tr("Креирај налог")}
        </Button>
      </div>
    </div>
  );
}

// ── Почетна состојба ─────────────────────────────────────────────────────────

interface OpeningRow { row: number; account: string; account_name: string; partner: string; partner_name: string; link_key: string;
  document_number: string; due_date: string | null; debit: string; credit: string; error: string }
interface OpeningResult { rows: OpeningRow[]; count: number; errors: number; total_debit: string; total_credit: string;
  balanced: boolean; journal_type: string; truncated: boolean }

export function OpeningBalanceImport(props: ActionFormProps) {
  return <Opener {...props} title={tr("Почетна состојба (увоз)")}>
    {(close) => <OpeningBalanceForm meta={props.meta} onClose={close} onDone={props.onDone} />}
  </Opener>;
}

export function OpeningBalanceForm({ meta, onClose, onDone }: { meta: ResourceMeta; onClose: () => void; onDone?: (r: unknown) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [entryDate, setEntryDate] = useState<string | null>(null);
  const [result, setResult] = useState<OpeningResult | null>(null);
  const [made, setMade] = useState<{ entry: number; entry_number: string } | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "create">("");
  const [error, setError] = useState("");
  const url = `${meta.endpoint}opening-balance/`;

  const send = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(dryRun ? "check" : "create");
    setError("");
    const form = new FormData();
    form.append("file", file);
    if (dryRun) form.append("dry_run", "1");
    if (entryDate) form.append("entry_date", entryDate);
    try {
      if (dryRun) setResult(await api.post<OpeningResult>(url, form));
      else {
        const res = await api.post<{ entry: number; entry_number: string }>(url, form);
        setMade(res);
        onDone?.(res);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="stack">
      <p className="muted small">{tr("Колони: Конто, Партнер (шифра, ЕДБ или назив), Врска, Документ, Дат. док., Дат. доспевање, Должи, Побарува, Опис. Се креира налог во подготовка; ставките на конта со отворени ставки стануваат отворени ставки.")}</p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="form-grid">
        <Field label={tr("Датотека (xlsx)")} htmlFor="ob-file" className="w-8" required>
          <input id="ob-file" type="file" className="form-control" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); setMade(null); }} />
        </Field>
        <Field label={tr("Датум на налогот")} htmlFor="ob-date" className="w-4" help={tr("Празно: почетокот на деловната година.")}>
          <DateInput id="ob-date" value={entryDate} onChange={setEntryDate} /></Field>
      </div>
      <div className="row">
        <a className="btn btn-ghost btn-sm" href={buildUrl(`${meta.endpoint}opening-balance-template/`)}>{tr("Преземи образец")}</a>
        <span className="spacer" />
        <Button busy={busy === "check"} disabled={!file || Boolean(busy)} onClick={() => void send(true)}>{tr("Провери")}</Button>
      </div>
      {result ? (
        <>
          <Alert tone={result.errors ? "danger" : result.balanced ? "success" : "warning"}
            title={result.errors ? tr("{0} редови со грешка", result.errors) : result.balanced ? tr("Датотеката е во ред.") : tr("Должи и побарува не се израмнети.")}>
            {tr("Редови: {0} · Должи {1} · Побарува {2}", result.count, formatMoney(result.total_debit), formatMoney(result.total_credit))}
          </Alert>
          <div className="table-wrap pe-scroll">
            <table className="table ea-table compact">
              <caption className="sr-only">{tr("Редови од датотеката")}</caption>
              <thead><tr><th>{tr("Ред")}</th><th>{tr("Конто")}</th><th>{tr("Партнер")}</th><th>{tr("Врска")}</th>
                <th>{tr("Дат. доспевање")}</th><th className="num">{tr("Должи")}</th><th className="num">{tr("Побарува")}</th><th>{tr("Грешка")}</th></tr></thead>
              <tbody>
                {result.rows.slice(0, 300).map((r) => (
                  <tr key={r.row}><td className="mono">{r.row}</td><td className="mono" title={r.account_name}>{r.account}</td>
                    <td>{r.partner_name || r.partner}</td><td>{r.link_key}</td><td>{formatDate(r.due_date)}</td>
                    <td className="num">{num(r.debit) ? formatMoney(r.debit) : ""}</td><td className="num">{num(r.credit) ? formatMoney(r.credit) : ""}</td>
                    <td>{r.error ? <Badge tone="danger" plain>{r.error}</Badge> : null}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
      {made ? <Alert tone="success" title={tr("Налогот е креиран во подготовка.")}><EntryLink id={made.entry} number={made.entry_number} /></Alert> : null}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose}>{tr("Затвори")}</Button>
        <Button variant="primary" busy={busy === "create"} disabled={!result || result.errors > 0 || !result.count || Boolean(made) || Boolean(busy)}
          onClick={() => void send(false)}>{tr("Креирај налог")}</Button>
      </div>
    </div>
  );
}

// ── Затворање на година ──────────────────────────────────────────────────────

interface YearStep { code: string; name: string; task: number | null; task_status: string; entry: number | null; entry_number: string; entry_status: string }
interface YearEndState { year: number; steps: YearStep[]; pl_template: string; result: string; result_account: string;
  balance_rows: number; next_year: boolean; created?: { id: number; entry_number: string } }

const TASK_TONE: Record<string, string> = { COMPLETED: "success", IN_PROGRESS: "info", BLOCKED: "danger" };

export function YearEnd(props: ActionFormProps) {
  return <Opener {...props} title={tr("Затворање на година {0}", String(props.row?.year ?? ""))}>
    {(close) => <YearEndForm meta={props.meta} row={props.row} onClose={close} />}
  </Opener>;
}

export function YearEndForm({ meta, row, onClose }: { meta: ResourceMeta; row?: Row; onClose: () => void }) {
  const url = `${meta.endpoint}${row?.id}/year-end/`;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["year-end", url], queryFn: () => api.get<YearEndState>(url) });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const toast = useToast();

  const run = async (step: string) => {
    setBusy(step);
    setError("");
    try {
      const res = await api.post<YearEndState>(url, { step });
      qc.setQueryData(["year-end", url], res);
      if (res.created) toast(tr("Налогот {0} е креиран во подготовка.", res.created.entry_number), "success");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  if (q.isLoading) return <SkeletonPanel />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const s = q.data!;
  const result = num(s.result);
  return (
    <div className="stack">
      <p className="muted small">{tr("Секој чекор креира налог во подготовка; по прегледот книжете го во „Налози за книжење“. Книжењето ја завршува задачата во затворањето на месецот.")}</p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ol className="pe-steps">
        {s.steps.map((st, i) => {
          const active = Boolean(st.entry) && st.entry_status !== "CANCELLED";
          return (
            <li key={st.code} className="pe-step">
              <span className="pe-step-n" aria-hidden>{i + 1}</span>
              <div className="pe-step-body">
                <strong>{st.name}</strong>
                <span className="small muted">
                  {st.task_status ? <Badge tone={TASK_TONE[st.task_status]}>{tr(TASK_LABEL[st.task_status] ?? st.task_status)}</Badge> : null}
                  {active ? <> {tr("Налог")} <EntryLink id={st.entry!} number={st.entry_number} /> ({tr(ENTRY_LABEL[st.entry_status] ?? st.entry_status)})</> : null}
                </span>
                {st.code === "YE-347" && !s.pl_template ? <span className="small">{tr("Нема предлог за затворање на класи 4 и 7 (поставка pl_closing_template).")}</span> : null}
                {st.code === "YE-400" ? <YearEndNotes state={s} result={result} /> : null}
              </div>
              <Button size="sm" variant={active ? "default" : "primary"} busy={busy === st.code} disabled={active || Boolean(busy)}
                onClick={() => void run(st.code)}>{tr("Креирај налог")}</Button>
            </li>
          );
        })}
      </ol>
      <div className="row" style={{ justifyContent: "flex-end" }}><Button onClick={onClose}>{tr("Затвори")}</Button></div>
    </div>
  );
}

function YearEndNotes({ state, result }: { state: YearEndState; result: number }) {
  const parts: ReactNode[] = [];
  if (result) parts.push(tr("Резултат од годината: {0} ({1})", formatMoney(Math.abs(result)), result > 0 ? tr("добивка") : tr("загуба")));
  if (result && !state.result_account) parts.push(<strong>{tr("поставете year_result_account")}</strong>);
  if (!state.next_year) parts.push(<strong>{tr("отворете ја деловната година {0}", state.year + 1)}</strong>);
  if (!parts.length) return null;
  return <span className="small">{parts.map((p, i) => <span key={i}>{i ? " · " : ""}{p}</span>)}</span>;
}

const TASK_LABEL: Record<string, string> = { NOT_STARTED: "Не е започнато", IN_PROGRESS: "Во тек", COMPLETED: "Завршено",
  BLOCKED: "Блокирано", NOT_APPLICABLE: "Не се применува" };
const ENTRY_LABEL: Record<string, string> = { DRAFT: "Во подготовка", SUBMITTED: "Поднесен", APPROVED: "Одобрен", POSTED: "Книжен",
  REVERSED: "Сторниран" };

// ── Курсни разлики (Книжење phase 6) ─────────────────────────────────────────

interface FxRow { account: number; account_code: string; account_name: string; partner: number | null; partner_name: string;
  link_key: string; currency: string; balance_currency: string; booked: string; rate: string | null; rate_date: string | null;
  revalued: string | null; difference: string | null }
interface FxResult { date: string; rows: FxRow[]; count: number; gain: string; loss: string; net: string; errors: string[];
  entry?: { id: number; entry_number: string } }

export function FxRevaluation(props: ActionFormProps) {
  return <Opener {...props} title={tr("Курсни разлики")}>
    {(close) => <FxRevaluationForm meta={props.meta} onClose={close} onDone={props.onDone} />}
  </Opener>;
}

export function FxRevaluationForm({ meta, onClose, onDone }: { meta: ResourceMeta; onClose: () => void; onDone?: (r: unknown) => void }) {
  const [day, setDay] = useState<string | null>(monthEnd);
  const [result, setResult] = useState<FxResult | null>(null);
  const [busy, setBusy] = useState<"" | "calc" | "create">("");
  const [error, setError] = useState("");
  const toast = useToast();
  const url = `${meta.endpoint}fx-revaluation/`;

  const run = async (create: boolean) => {
    if (!day) return;
    setBusy(create ? "create" : "calc");
    setError("");
    try {
      const res = create ? await api.post<FxResult>(url, { date: day }) : await api.get<FxResult>(url, { date: day });
      setResult(res);
      if (create && res.entry) {
        toast(tr("Налогот {0} е креиран во подготовка.", res.entry.entry_number), "success");
        onDone?.(res);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="stack">
      <p className="muted small">{tr("Девизните салда на билансните конта се пресметуваат по средниот курс на НБРМ на датумот; разликата се книжи на истата ставка (иста Врска) наспроти контата за курсни разлики. Се креира налог во подготовка.")}</p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="form-grid">
        <Field label={tr("Датум")} htmlFor="fx-date" className="w-4" required>
          <DateInput id="fx-date" value={day} onChange={(v) => { setDay(v); setResult(null); }} /></Field>
      </div>
      <div className="row">
        <Button variant={result ? "default" : "primary"} busy={busy === "calc"} disabled={!day || Boolean(busy)} onClick={() => void run(false)}>{tr("Пресметај")}</Button>
      </div>
      {result ? (
        <>
          {result.errors.map((w) => <Alert key={w} tone="danger">{w}</Alert>)}
          {result.rows.length ? (
            <div className="table-wrap pe-scroll">
              <table className="table ea-table compact">
                <caption className="sr-only">{tr("Девизни салда")}</caption>
                <thead><tr><th>{tr("Конто")}</th><th>{tr("Партнер")}</th><th>{tr("Врска")}</th><th>{tr("Валута")}</th>
                  <th className="num">{tr("Салдо во валута")}</th><th className="num">{tr("Курс")}</th>
                  <th className="num">{tr("Книжено")}</th><th className="num">{tr("По курс")}</th><th className="num">{tr("Разлика")}</th></tr></thead>
                <tbody>
                  {result.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="mono" title={r.account_name}>{r.account_code}</td><td>{r.partner_name}</td>
                      <td className="mono">{r.link_key}</td><td className="mono">{r.currency}</td>
                      <td className="num">{formatMoney(r.balance_currency)}</td>
                      <td className="num" title={r.rate_date ? formatDate(r.rate_date) : ""}>{r.rate ?? <Badge tone="danger" plain>{tr("нема курс")}</Badge>}</td>
                      <td className="num">{formatMoney(r.booked)}</td>
                      <td className="num">{r.revalued === null ? "" : formatMoney(r.revalued)}</td>
                      <td className="num">{r.difference === null ? "" : formatMoney(r.difference)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState compact title={tr("Нема девизни салда на овој датум.")} />}
          <p className="muted small">
            {tr("Ставки за ревалоризација: {0} · Позитивни {1} · Негативни {2}", result.count, formatMoney(result.gain), formatMoney(result.loss))}
          </p>
          {result.entry ? (
            <Alert tone="success" title={tr("Налогот е креиран во подготовка.")}>
              <EntryLink id={result.entry.id} number={result.entry.entry_number} />
            </Alert>
          ) : null}
        </>
      ) : null}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose}>{tr("Затвори")}</Button>
        <Button variant="primary" busy={busy === "create"} disabled={!result || !result.count || result.errors.length > 0 || Boolean(result.entry) || Boolean(busy)}
          onClick={() => void run(true)}>{tr("Креирај налог")}</Button>
      </div>
    </div>
  );
}
