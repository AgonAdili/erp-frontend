/**
 * Автоматско книжење (Книжење phase 4, erp-backend docs/plans/knizenje.md §3.8): pick a source (Издадени
 * фактури, Влезни фактури, Благајна), filter, set how to post, Прикажи the candidates with their lines and errors,
 * select, Книжи. Runs over the server's limit go to the background (the run is followed until it finishes).
 */
import { Fragment, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckCheck, ChevronDown, ChevronRight, Eye, History, Send } from "@/components/icons";

import { api, API_BASE, ApiError } from "@/api/client";
import { ACCOUNTS, PARTNERS } from "@/screens/openItems";
import { DateInput, DecimalInput, RelatedSelect } from "@/components/inputs";
import { useTrackTask } from "@/components/tasks";
import {
  Alert, Badge, Button, buttonClass, EmptyState, ErrorState, Field, PageHeader, Panel, SkeletonPanel, Tabs, useToast,
} from "@/components/ui";
import { tr } from "@/i18n";
import { Page } from "@/layout/Page";
import { formatDate, formatMoney, num } from "@/lib/format";

interface SourceMeta {
  key: string; label: string; default_journal_type: string; has_partner: boolean; can_view: boolean;
  doc_types: { value: string; label: string; default: boolean }[];
}
interface SourcesData { sources: SourceMeta[]; can_post: boolean; auto_post: boolean; background_over: number }
interface PreviewLine { account_code: string; account_name: string; debit: string; credit: string; partner: string;
  link_key: string; description: string }
interface PreviewRow {
  id: number; number: string; doc_type: string; doc_type_label: string; date: string; document_date: string | null;
  partner: string; net: string; vat: string; gross: string; posted: boolean; entry_id: number | null;
  entry_number: string; lines: PreviewLine[]; error: string; error_code: string;
}
type Totals = Record<"all" | "ok", { net: string; vat: string; gross: string; count: number }>;
interface PreviewData { rows: PreviewRow[]; totals: Totals; count: number; truncated: boolean; errors: number }
interface RunResult {
  id: number; status: string; posted_count: number; failed_count: number; entry_count: number; total_gross: string;
  errors: { id: number; number: string; message: string }[];
  entries: { id: number; entry_number: string; status: string; total_debit: string; journal_type: string }[];
}

const RUN_TONE: Record<string, string> = { DONE: "success", PARTIAL: "warning", FAILED: "danger", RUNNING: "info" };

export function AutoPostingScreen() {
  const toast = useToast();
  const track = useTrackTask();
  const sourcesQ = useQuery({ queryKey: ["auto-posting-sources"],
    queryFn: () => api.get<SourcesData>("/accounting/posting-runs/sources/") });
  const sources = useMemo(() => (sourcesQ.data?.sources ?? []).filter((s) => s.can_view), [sourcesQ.data]);
  const [sourceKey, setSourceKey] = useState("");
  const source = sources.find((s) => s.key === sourceKey) ?? sources[0];

  // filters
  const [dateFrom, setDateFrom] = useState<string | null>(null);
  const [dateTo, setDateTo] = useState<string | null>(null);
  const [partner, setPartner] = useState<number | null>(null);
  const [status, setStatus] = useState<"unposted" | "posted">("unposted");
  const [types, setTypes] = useState<Set<string>>(new Set());
  useEffect(() => { if (source) setTypes(new Set(source.doc_types.filter((d) => d.default).map((d) => d.value))); }, [source]);

  // options
  const [mode, setMode] = useState<"create" | "append">("create");
  const [journalType, setJournalType] = useState<{ id: number; code: string } | null>(null);
  const [appendTo, setAppendTo] = useState<number | null>(null);
  const [entryDate, setEntryDate] = useState<string | null>(null);
  const [periodDate, setPeriodDate] = useState<string | null>(null);
  const [grouping, setGrouping] = useState<"document" | "summary" | "note">("document");
  const [postNow, setPostNow] = useState(false);
  const [roundPos, setRoundPos] = useState<string | null>(null);
  const [roundNeg, setRoundNeg] = useState<string | null>(null);
  const [maxDiff, setMaxDiff] = useState<string | null>(null);
  const [toRevenue, setToRevenue] = useState(false);
  // the accounting setting auto_post_after_run decides the default; only with the right to post entries
  useEffect(() => setPostNow(Boolean(sourcesQ.data?.can_post && sourcesQ.data.auto_post)), [sourcesQ.data]);

  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [tab, setTab] = useState<"docs" | "errors">("docs");
  const [busy, setBusy] = useState<"" | "preview" | "run">("");
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  useEffect(() => { setPreview(null); setPicked(new Set()); setResult(null); }, [source?.key]);

  const filters = { date_from: dateFrom, date_to: dateTo, partner, status, doc_types: [...types] };
  const options = {
    mode, append_to: mode === "append" ? appendTo : undefined, journal_type: journalType?.code || undefined,
    entry_date: entryDate, period_date: periodDate, grouping, post: mode === "append" ? false : postNow,
    rounding_positive_account: roundPos || undefined, rounding_negative_account: roundNeg || undefined,
    max_rounding_difference: maxDiff || undefined, rounding_to_revenue: toRevenue,
  };

  /** `afterRun`: the refresh after Книжење keeps that run's result on screen. */
  const loadPreview = async (afterRun = false) => {
    if (!source) return;
    setBusy("preview"); setError(null);
    if (!afterRun) setResult(null);
    try {
      const data = await api.post<PreviewData>("/accounting/posting-runs/preview/", { source: source.key, filters, options });
      setPreview(data);
      setPicked(new Set(data.rows.filter((r) => !r.posted && !r.error).map((r) => r.id)));
      setTab(data.errors && !data.rows.some((r) => !r.posted && !r.error) ? "errors" : "docs");
    } catch (err) {
      if (err instanceof ApiError) setError(err); else toast(String(err), "danger");
    } finally { setBusy(""); }
  };

  const follow = async (runId: number) => {
    for (let i = 0; i < 600; i++) {
      const run = await api.get<RunResult>(`/accounting/posting-runs/${runId}/`);
      if (run.status !== "RUNNING") return run;
      await new Promise((r) => window.setTimeout(r, 2000));
    }
    return null;
  };

  const runPosting = async () => {
    if (!source || !picked.size) return;
    setBusy("run"); setError(null);
    try {
      const res = await api.post<RunResult | { task_id: string; run: number }>("/accounting/posting-runs/run/",
        { source: source.key, ids: [...picked], options });
      let done: RunResult | null;
      if ("task_id" in res) {
        track(res.task_id, tr("Автоматско книжење: {0}", source.label));
        done = await follow(res.run);
      } else {
        done = res;
      }
      if (done) {
        setResult(done);
        toast(tr("Книжени {0}, со грешка {1}.", done.posted_count, done.failed_count), done.failed_count ? "danger" : "success");
      }
      await loadPreview(true);
    } catch (err) {
      if (err instanceof ApiError) setError(err); else toast(String(err), "danger");
    } finally { setBusy(""); }
  };

  const rows = preview?.rows ?? [];
  const docs = rows.filter((r) => !r.error);
  const errors = rows.filter((r) => r.error);
  const selectable = docs.filter((r) => !r.posted);
  const sel = rows.filter((r) => picked.has(r.id));
  const sum = (list: PreviewRow[], f: "net" | "vat" | "gross") => list.reduce((s, r) => s + num(r[f]), 0);
  const toggle = (id: number, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const toggleOpen = (id: number) => setOpen((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  if (sourcesQ.isLoading) return <Page title={tr("Автоматско книжење")}><SkeletonPanel /></Page>;
  if (sourcesQ.error) return <Page title={tr("Автоматско книжење")}><ErrorState error={sourcesQ.error} onRetry={() => void sourcesQ.refetch()} /></Page>;
  if (!source) return <Page title={tr("Автоматско книжење")}><EmptyState title={tr("Нема извори за книжење.")} /></Page>;

  return (
    <Page title={tr("Автоматско книжење")}>
      <PageHeader title={tr("Автоматско книжење")}
        subtitle={tr("Документите се книжат со истите правила како копчето „Книжи“ на документот.")}
        actions={<Link className={buttonClass("default", "sm")} to="/accounting/posting-runs"><History className="ea-icon" />{tr("Историја на книжења")}</Link>} />

      <div className="ap-grid">
        <Panel title={tr("Извор и филтри")}>
          <div className="form-grid">
            <Field label={tr("Извор")} htmlFor="ap-source" className="w-12">
              <select id="ap-source" className="form-select" value={source.key} onChange={(e) => setSourceKey(e.target.value)}>
                {sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </Field>
            <Field label={tr("Датум од")} htmlFor="ap-from" className="w-6"><DateInput id="ap-from" value={dateFrom} onChange={setDateFrom} /></Field>
            <Field label={tr("Датум до")} htmlFor="ap-to" className="w-6"><DateInput id="ap-to" value={dateTo} onChange={setDateTo} /></Field>
            {source.has_partner ? (
              <Field label={tr("Партнер")} htmlFor="ap-partner" className="w-12">
                <RelatedSelect id="ap-partner" related={PARTNERS} value={partner}
                  onChange={(v) => setPartner(v)} placeholder={tr("Сите")} />
              </Field>
            ) : null}
            <Field label={tr("Статус на документи")} htmlFor="ap-status" className="w-12">
              <select id="ap-status" className="form-select" value={status} onChange={(e) => setStatus(e.target.value as "unposted" | "posted")}>
                <option value="unposted">{tr("Некнижени")}</option>
                <option value="posted">{tr("Книжени")}</option>
              </select>
            </Field>
          </div>
          {source.doc_types.length ? <fieldset className="ap-types">
            <legend>{tr("Видови документи")}</legend>
            {source.doc_types.map((d) => (
              <label key={d.value} className="check">
                <input type="checkbox" checked={types.has(d.value)}
                  onChange={(e) => setTypes((p) => { const n = new Set(p); if (e.target.checked) n.add(d.value); else n.delete(d.value); return n; })} />
                {d.label}
              </label>
            ))}
          </fieldset> : null}
        </Panel>

        <Panel title={tr("Начин на книжење")}>
          <div className="form-grid">
            <Field label={tr("Тип на книжење")} htmlFor="ap-mode" className="w-6">
              <select id="ap-mode" className="form-select" value={mode} onChange={(e) => setMode(e.target.value as "create" | "append")}>
                <option value="create">{tr("Креирај нов налог")}</option>
                <option value="append">{tr("Додади на постоечки налог")}</option>
              </select>
            </Field>
            {mode === "create" ? (
              <Field label={tr("Вид на налог")} htmlFor="ap-jt" className="w-6"
                help={source.default_journal_type ? undefined : tr("Празно: видот на модулот (на пр. 420, 430).")}>
                <RelatedSelect id="ap-jt" related={{ endpoint: `${API_BASE}/accounting/journal-types/` }} value={journalType?.id ?? null}
                  onChange={(v, row) => setJournalType(v ? { id: v, code: String(row?.code ?? "") } : null)}
                  placeholder={source.default_journal_type || tr("Според модулот")} />
              </Field>
            ) : (
              <Field label={tr("Налог во подготовка")} htmlFor="ap-append" className="w-6">
                <RelatedSelect id="ap-append" related={{ endpoint: `${API_BASE}/accounting/journal-entries/` }}
                  filters={{ status: "DRAFT" }} value={appendTo} onChange={(v) => setAppendTo(v)} />
              </Field>
            )}
            <Field label={tr("Датум на книжење")} htmlFor="ap-date" className="w-6"
              help={tr("Празно: датумот на документот.")}><DateInput id="ap-date" value={entryDate} onChange={setEntryDate} /></Field>
            <Field label={tr("Датум на период")} htmlFor="ap-period" className="w-6"><DateInput id="ap-period" value={periodDate} onChange={setPeriodDate} /></Field>
            <Field label={tr("Групирање")} htmlFor="ap-group" className="w-6">
              <select id="ap-group" className="form-select" value={grouping} disabled={mode === "append"}
                onChange={(e) => setGrouping(e.target.value as "document" | "summary" | "note")}>
                <option value="document">{tr("Секој документ на свој налог")}</option>
                <option value="summary">{tr("Збирно (еден налог)")}</option>
                <option value="note">{tr("По напомена")}</option>
              </select>
            </Field>
            <Field label={tr("Налози")} htmlFor="ap-post" className="w-6">
              <label className="check"><input id="ap-post" type="checkbox" checked={postNow && mode === "create"}
                disabled={!sourcesQ.data?.can_post || mode === "append"} onChange={(e) => setPostNow(e.target.checked)} />
                {tr("Книжи веднаш (инаку остануваат во подготовка)")}</label>
            </Field>
          </div>
          <details className="ap-rounding">
            <summary>{tr("Парични разлики (заокружување)")}</summary>
            <div className="form-grid">
              <Field label={tr("Конто за позитивни разлики")} htmlFor="ap-rp" className="w-6">
                <RelatedSelect id="ap-rp" related={ACCOUNTS} filters={{ is_posting_account: "true" }}
                  value={null} onChange={(_v, row) => setRoundPos(row ? String(row.account_code ?? "") : null)}
                  placeholder={roundPos || tr("Од поставките")} />
              </Field>
              <Field label={tr("Конто за негативни разлики")} htmlFor="ap-rn" className="w-6">
                <RelatedSelect id="ap-rn" related={ACCOUNTS} filters={{ is_posting_account: "true" }}
                  value={null} onChange={(_v, row) => setRoundNeg(row ? String(row.account_code ?? "") : null)}
                  placeholder={roundNeg || tr("Од поставките")} />
              </Field>
              <Field label={tr("Макс. парична разлика")} htmlFor="ap-max" className="w-6">
                <DecimalInput id="ap-max" value={maxDiff} onChange={setMaxDiff} placeholder={tr("Од поставките")} />
              </Field>
              <Field label={tr("Приход")} htmlFor="ap-rev" className="w-6">
                <label className="check"><input id="ap-rev" type="checkbox" checked={toRevenue} onChange={(e) => setToRevenue(e.target.checked)} />
                  {tr("Книжи на контото на приход од документот")}</label>
              </Field>
            </div>
          </details>
        </Panel>
      </div>

      <div className="ap-bar">
        <Button icon={Eye} variant={preview ? "default" : "primary"} busy={busy === "preview"} disabled={Boolean(busy)}
          onClick={() => void loadPreview()}>{tr("Прикажи")}</Button>
        <Button icon={CheckCheck} disabled={!selectable.length} onClick={() => setPicked(new Set(selectable.map((r) => r.id)))}>{tr("Означи сè")}</Button>
        <Button disabled={!picked.size} onClick={() => setPicked(new Set())}>{tr("Одзначи сè")}</Button>
        <span className="spacer" />
        {busy === "run" ? <span className="small muted" role="status">{tr("Се книжи…")}</span> : null}
        <Button icon={Send} variant="primary" busy={busy === "run"} disabled={!picked.size || Boolean(busy) || (mode === "append" && !appendTo)}
          onClick={() => void runPosting()}>{tr("Книжење ({0})", picked.size)}</Button>
      </div>

      {error ? <Alert tone="danger">{error.message}</Alert> : null}
      {result ? (
        <Alert tone={result.failed_count ? "warning" : "success"}
          title={tr("Книжени {0}, со грешка {1}.", result.posted_count, result.failed_count)}>
          <span>{tr("Налози:")} </span>
          {result.entries.map((e, i) => (
            <Fragment key={e.id}>{i ? ", " : ""}<Link to={`/accounting/journal-entries/${e.id}`}>{e.entry_number}</Link></Fragment>
          ))}
          {" · "}<Link to={`/accounting/posting-runs/${result.id}`}>{tr("Детали за книжењето")}</Link>
        </Alert>
      ) : null}

      {preview ? (
        <>
          <div className="ap-totals" aria-label={tr("Промет")}>
            {(["all", "selected"] as const).map((k) => {
              const list = k === "all" ? rows : sel;
              return (
                <div key={k} className="ap-total">
                  <span className="ea-eyebrow">{k === "all" ? tr("Сите ({0})", rows.length) : tr("Избрани ({0})", sel.length)}</span>
                  <span>{tr("Нето")} <strong className="mono">{formatMoney(sum(list, "net"))}</strong></span>
                  <span>{tr("Данок")} <strong className="mono">{formatMoney(sum(list, "vat"))}</strong></span>
                  <span>{tr("Вредност")} <strong className="mono">{formatMoney(sum(list, "gross"))}</strong></span>
                </div>
              );
            })}
          </div>
          {preview.truncated ? <Alert tone="warning">{tr("Прикажани се првите {0} од {1} документи; стеснете ги филтрите.", rows.length, preview.count)}</Alert> : null}
          <Panel flush>
            <div className="ap-tabs">
              <Tabs label={tr("Резултат")} value={tab} onChange={setTab}
                tabs={[{ key: "docs", label: tr("Документи за книжење"), count: docs.length },
                  { key: "errors", label: tr("Грешки на книжењето"), count: errors.length }]} />
            </div>
            {tab === "docs" ? (
              docs.length ? (
                <div className="table-wrap">
                  <table className="table ea-table compact">
                    <thead>
                      <tr><th aria-label={tr("Избери")} /><th aria-label={tr("Ставки")} /><th>{tr("Број")}</th><th>{tr("Вид на док.")}</th>
                        <th>{tr("Датум")}</th><th>{tr("Датум на документ")}</th><th>{tr("Партнер")}</th>
                        <th className="num">{tr("Нето")}</th><th className="num">{tr("Данок")}</th><th className="num">{tr("Вредност")}</th><th>{tr("Налог")}</th></tr>
                    </thead>
                    <tbody>
                      {docs.map((r) => (
                        <Fragment key={r.id}>
                          <tr className={picked.has(r.id) ? "is-checked" : undefined}>
                            <td><input type="checkbox" aria-label={tr("Избери {0}", r.number)} disabled={r.posted}
                              checked={picked.has(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} /></td>
                            <td>{r.lines.length ? (
                              <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-expanded={open.has(r.id)}
                                aria-label={tr("Ставки на {0}", r.number)} onClick={() => toggleOpen(r.id)}>
                                {open.has(r.id) ? <ChevronDown className="ea-icon" /> : <ChevronRight className="ea-icon" />}
                              </button>) : null}</td>
                            <td className="mono nowrap">{r.number}</td><td>{r.doc_type_label}</td>
                            <td className="nowrap">{formatDate(r.date)}</td><td className="nowrap">{formatDate(r.document_date)}</td>
                            <td>{r.partner}</td>
                            <td className="num">{formatMoney(r.net)}</td><td className="num">{formatMoney(r.vat)}</td>
                            <td className="num strong">{formatMoney(r.gross)}</td>
                            <td className="mono nowrap">{r.entry_id ? <Link to={`/accounting/journal-entries/${r.entry_id}`}>{r.entry_number}</Link> : null}</td>
                          </tr>
                          {open.has(r.id) ? (
                            <tr className="ap-lines"><td /><td colSpan={10}>
                              <table className="table ea-table compact">
                                <thead><tr><th>{tr("Конто")}</th><th>{tr("Партнер")}</th><th>{tr("Врска")}</th><th>{tr("Опис")}</th>
                                  <th className="num">{tr("Должи")}</th><th className="num">{tr("Побарува")}</th></tr></thead>
                                <tbody>
                                  {r.lines.map((ln, i) => (
                                    <tr key={i}><td className="mono nowrap" title={ln.account_name}>{ln.account_code}</td><td>{ln.partner}</td>
                                      <td>{ln.link_key}</td><td>{ln.description}</td>
                                      <td className="num">{num(ln.debit) ? formatMoney(ln.debit) : ""}</td>
                                      <td className="num">{num(ln.credit) ? formatMoney(ln.credit) : ""}</td></tr>
                                  ))}
                                </tbody>
                              </table>
                            </td></tr>
                          ) : null}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyState compact title={status === "posted" ? tr("Нема книжени документи.") : tr("Нема документи за книжење.")} />
            ) : errors.length ? (
              <div className="table-wrap">
                <table className="table ea-table compact">
                  <thead><tr><th>{tr("Број")}</th><th>{tr("Датум")}</th><th>{tr("Партнер")}</th><th className="num">{tr("Вредност")}</th><th>{tr("Грешка")}</th></tr></thead>
                  <tbody>
                    {errors.map((r) => (
                      <tr key={r.id}><td className="mono nowrap">{r.number}</td><td className="nowrap">{formatDate(r.date)}</td>
                        <td>{r.partner}</td><td className="num">{formatMoney(r.gross)}</td>
                        <td><Badge tone="danger" plain>{r.error}</Badge></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState compact title={tr("Нема грешки.")} />}
          </Panel>
          {result?.errors.length ? (
            <Panel title={tr("Грешки при книжењето")}>
              <ul className="ap-errors">{result.errors.map((e) => <li key={e.id}><strong>{e.number}</strong>: {e.message}</li>)}</ul>
            </Panel>
          ) : null}
          {result ? <span className="sr-only"><Badge tone={RUN_TONE[result.status]}>{result.status}</Badge></span> : null}
        </>
      ) : <EmptyState title={tr("Изберете извор и филтри, па Прикажи")}>{tr("Се прикажуваат документите со ставките што ќе се книжат и грешките.")}</EmptyState>}
    </Page>
  );
}
