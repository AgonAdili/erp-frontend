/** Конто картица: one account's posted lines with a running balance (cards.account_card on the server).
 *
 * - `AccountCardScreen` — /accounting/account-card. The filters live in the address (?account=&partner=&link_key=
 *   &project=&cost_center=&from=&to=), so a card can be bookmarked and linked to; print (PDF) and Excel use the same
 *   parameters. Phones and tablets get the lines as a list, the desktop the table.
 * - `AccountCardTable` — the table, also in the journal entry editor's drawer.
 * - `AccountCardPanel` — the account's record page: this year's turnover and balance, and the way to the full card.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";

import { API_BASE, api, download, openInNewTab, type Query } from "@/api/client";
import type { ResourceMeta, Row } from "@/api/types";
import { useStored } from "@/app/prefs";
import { useSession } from "@/auth/session";
import { Kpi, Kpis } from "@/components/dashboard";
import { ChevronLeft, ChevronRight, FileSpreadsheet, Filter, Printer } from "@/components/icons";
import { DateInput, RelatedSelect, rowLabel } from "@/components/inputs";
import { Alert, Button, EmptyState, ErrorState, Field, IconButton, LinkButton, PageHeader, Panel, SkeletonPanel } from "@/components/ui";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { Page } from "@/layout/Page";
import { formatDate, formatMoney, formatNumber, num } from "@/lib/format";
import { TOUCH_LAYOUT, useMedia } from "@/lib/media";
import { useRecord } from "@/meta/hooks";

import { ACCOUNTS, PARTNERS } from "./openItems";

export interface CardRow { line_id: number; entry_id: number; entry_number: string; period_date: string; journal_type: string;
  account_code: string; document_number: string; link_key: string; partner: string; partner_name?: string; description: string;
  debit: string; credit: string; balance: string }
export interface CardData { account: { id: number; account_code: string; account_name: string; is_posting_account?: boolean };
  from: string; to: string; opening_balance: string; rows: CardRow[]; total_debit: string; total_credit: string;
  closing_balance: string; row_count?: number;
  /** The opening balance's two sides: the year's turnover before `from` and the opening entry (400). */
  opening_debit?: string; opening_credit?: string;
  /** With ?page_size=: one page of lines; carried_balance is the balance before its first line. */
  count?: number; page?: number; pages?: number; page_size?: number; carried_balance?: string }

const CARD_ENDPOINT = "/accounting/ledger/account-card/";
const PRINT_ENDPOINT = "/accounting/ledger/account-card/print/";
/** Either view code reads a card (the server's account_card.perm). */
const CARD_CODES = ["accounting.general_ledger.view", "accounting.journal_entries.view"];
const PROJECTS = { endpoint: `${API_BASE}/projects/projects/` };
const COST_CENTERS = { endpoint: `${API_BASE}/accounting/cost-centers/` };
/** The address parameters of a card, in the order the filters show. */
const KEYS = ["account", "partner", "link_key", "project", "cost_center", "from", "to"] as const;

/** The page's address for a card: `/accounting/account-card?account=…` (empty values left out). */
export function accountCardHref(query: Query): string {
  const p = new URLSearchParams();
  for (const k of KEYS) if (query[k] !== undefined && query[k] !== null && query[k] !== "") p.set(k, String(query[k]));
  const qs = p.toString();
  return `/accounting/account-card${qs ? `?${qs}` : ""}`;
}

export function useAccountCard(query: Query, enabled = true) {
  return useQuery({
    queryKey: ["account-card", query],
    queryFn: () => api.get<CardData>(CARD_ENDPOINT, query),
    enabled: enabled && Boolean(query.account),
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] as Query | undefined)?.account === query.account ? prev : undefined,
  });
}

const money = (v: string) => (num(v) ? formatMoney(v) : "");
const PAGE_SIZES = [25, 50, 100, 200];
/** A later page starts from the balance the previous page ended with, not from the opening balance. */
const carried = (data: CardData) => (data.page ?? 1) > 1;

/** The card as a table: the opening balance, the lines with their running balance, the turnover and closing balance. */
export function AccountCardTable({ data, caption }: { data: CardData; caption?: boolean }) {
  return (
    <div className="table-wrap">
      <table className="table ea-table compact je-card">
        {caption ? <caption className="small muted">{`${data.account.account_code} ${data.account.account_name} · ${formatDate(data.from)} – ${formatDate(data.to)}`}</caption> : null}
        <thead>
          <tr>
            <th>{tr("Дат. на период")}</th><th>{tr("Налог")}</th><th>{tr("Документ / Врска")}</th>
            <th>{tr("Партнер / Опис")}</th><th className="num">{tr("Должи")}</th>
            <th className="num">{tr("Побарува")}</th><th className="num">{tr("Салдо")}</th>
          </tr>
        </thead>
        <tbody>
          {carried(data) ? (
            <tr className="je-card-open">
              <td colSpan={6}>{tr("Пренос од претходна страна")}</td><td className="num">{formatMoney(data.carried_balance ?? "")}</td>
            </tr>
          ) : (
            <tr className="je-card-open">
              <td colSpan={4}>{tr("Почетно салдо")}</td>
              <td className="num">{money(data.opening_debit ?? "")}</td><td className="num">{money(data.opening_credit ?? "")}</td>
              <td className="num">{formatMoney(data.opening_balance)}</td>
            </tr>
          )}
          {data.rows.map((r) => (
            <tr key={r.line_id}>
              <td>{formatDate(r.period_date)}</td>
              <td className="mono nowrap"><Link to={`/accounting/journal-entries/${r.entry_id}`}>{r.entry_number || `#${r.entry_id}`}</Link></td>
              <td className="je-card-ref">{r.document_number}{r.link_key && r.link_key !== r.document_number
                ? <span className="je-card-link">{`${tr("Врска")} ${r.link_key}`}</span> : null}</td>
              <td className="je-card-desc">
                {r.partner ? <span className="je-card-partner" title={r.partner}>{r.partner_name || r.partner}</span> : null}
                {r.description ? <span className={r.partner ? "je-card-sub" : undefined}>{r.description}</span> : null}
              </td>
              <td className="num">{money(r.debit)}</td>
              <td className="num">{money(r.credit)}</td>
              <td className={`num${num(r.balance) < 0 ? " neg" : ""}`}>{formatMoney(r.balance)}</td>
            </tr>
          ))}
          {data.rows.length === 0 ? <tr><td colSpan={7} className="muted">{tr("Нема книжења во периодот.")}</td></tr> : null}
        </tbody>
        <tfoot>
          <tr><td colSpan={4}>{tr("Промет / крајно салдо")}</td><td className="num">{formatMoney(data.total_debit)}</td>
            <td className="num">{formatMoney(data.total_credit)}</td><td className="num">{formatMoney(data.closing_balance)}</td></tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Phones and tablets: a line per posting — the date and the entry on top, what it was, then the amount and the balance
 * after it. The opening balance starts the list. */
function AccountCardList({ data }: { data: CardData }) {
  return (
    <ol className="ac-list" aria-label={tr("Конто картица")}>
      <li className="ac-line is-open">
        <span className="ac-what">{carried(data) ? tr("Пренос од претходна страна") : tr("Почетно салдо")}</span>
        <span className="ac-bal num">{formatMoney((carried(data) ? data.carried_balance : undefined) ?? data.opening_balance)}</span>
      </li>
      {data.rows.map((r) => {
        const who = r.partner_name || r.partner;
        const meta = [who ? r.description : "", r.document_number,
          r.link_key && r.link_key !== r.document_number ? `${tr("Врска")} ${r.link_key}` : ""].filter(Boolean);
        const debit = num(r.debit) !== 0;
        return (
          <li key={r.line_id} className="ac-line">
            <span className="ac-head">
              <span className="num">{formatDate(r.period_date)}</span>
              <Link className="ac-entry" to={`/accounting/journal-entries/${r.entry_id}`}>{r.entry_number || `#${r.entry_id}`}</Link>
            </span>
            <span className="ac-what">
              {who || r.description ? <span className="ac-desc">{who || r.description}</span> : null}
              {meta.length ? <span className="ac-meta">{meta.join(" · ")}</span> : null}
            </span>
            <span className="ac-amt num">
              <span className="ac-side">{debit ? tr("Должи") : tr("Побарува")}</span>
              {formatMoney(debit ? r.debit : r.credit)}
            </span>
            <span className={`ac-bal num${num(r.balance) < 0 ? " neg" : ""}`}><span className="ac-side">{tr("Салдо")}</span>{formatMoney(r.balance)}</span>
          </li>
        );
      })}
      {data.rows.length === 0 ? <li className="ac-line is-empty">{tr("Нема книжења во периодот.")}</li> : null}
    </ol>
  );
}

function CardFigures({ data }: { data: CardData }) {
  return (
    <Kpis>
      <Kpi label={tr("Почетно салдо")} value={formatMoney(data.opening_balance)} unit="MKD" />
      <Kpi label={tr("Промет должи")} value={formatMoney(data.total_debit)} unit="MKD" />
      <Kpi label={tr("Промет побарува")} value={formatMoney(data.total_credit)} unit="MKD" />
      <Kpi label={tr("Крајно салдо")} value={formatMoney(data.closing_balance)} unit="MKD" />
    </Kpis>
  );
}

/** Which lines are shown, the page size and previous / next (the list pages' pager). */
function CardPager({ data, pageSize, setPage, setPageSize }: {
  data: CardData; pageSize: number; setPage: (n: number) => void; setPageSize: (n: number) => void;
}) {
  const page = data.page ?? 1;
  const pages = data.pages ?? 1;
  const count = data.count ?? data.rows.length;
  const size = data.page_size ?? pageSize;
  return (
    <div className="pager ac-pager">
      <span className="num">{formatNumber((page - 1) * size + 1, 0)}–{formatNumber(Math.min(page * size, count), 0)} {t.of} {formatNumber(count, 0)}</span>
      <label className="row-tight">
        <select className="form-control sm ac-size" value={pageSize} aria-label={t.perPage} onChange={(e) => setPageSize(Number(e.target.value))}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <span>{t.perPage}</span>
      </label>
      <span className="spacer" />
      {pages > 1 ? (
        <>
          <IconButton label={tr("Претходна страна")} icon={ChevronLeft} size="sm" variant="default" disabled={page <= 1} onClick={() => setPage(page - 1)} />
          <span className="num">{t.page} {page} {t.of} {pages}</span>
          <IconButton label={tr("Следна страна")} icon={ChevronRight} size="sm" variant="default" disabled={page >= pages} onClick={() => setPage(page + 1)} />
        </>
      ) : null}
    </div>
  );
}

/** The label of a record picked in the address (?partner=12): the picker shows a name, not the id. */
function useLabel(endpoint: string, id: string) {
  const q = useRecord(endpoint, id || undefined);
  return q.data ? rowLabel(q.data as Row) : undefined;
}

export function AccountCardScreen() {
  const [params, setParams] = useSearchParams();
  const touch = useMedia(TOUCH_LAYOUT);
  const get = (k: (typeof KEYS)[number]) => params.get(k) ?? "";
  const set = (k: (typeof KEYS)[number] | "page", v: string | number | null) => {
    const next = new URLSearchParams(params);
    if (v === null || v === "") next.delete(k); else next.set(k, String(v));
    if (k !== "page") next.delete("page");          // another card: back to its first page
    setParams(next, { replace: k !== "page" });
  };
  // the filters (also what print and Excel get) and the page of lines shown
  const query: Query = Object.fromEntries(KEYS.map((k) => [k, get(k) || undefined]));
  const [pageSize, setPageSize] = useStored<number>("accountCardPageSize", 50);
  const page = Math.max(1, Number(params.get("page")) || 1);
  const card = useAccountCard({ ...query, page, page_size: pageSize });
  const d = card.data;
  const partnerLabel = useLabel(PARTNERS.endpoint, get("partner"));
  const projectLabel = useLabel(PROJECTS.endpoint, get("project"));
  const centerLabel = useLabel(COST_CENTERS.endpoint, get("cost_center"));
  const accountLabel = d && String(d.account.id) === get("account") ? `${d.account.account_code} ${d.account.account_name}` : undefined;
  // phones and tablets: the account and the period first; the narrowing filters behind a toggle (open when one is set)
  const narrowing = (["partner", "link_key", "project", "cost_center"] as const).filter((k) => get(k)).length;
  const [more, setMore] = useState(false);
  const showMore = !touch || more || narrowing > 0;

  return (
    <Page title={tr("Конто картица")}>
      <PageHeader title={tr("Конто картица")}
        subtitle={d ? `${d.account.account_code} ${d.account.account_name} · ${formatDate(d.from)} – ${formatDate(d.to)}`
          : tr("Книжењата на контото со салдото по секоја ставка")}
        actions={d ? (
          <>
            <Button icon={Printer} onClick={() => openInNewTab(PRINT_ENDPOINT, query)}>{tr("Печати")}</Button>
            <Button icon={FileSpreadsheet} onClick={() => void download(PRINT_ENDPOINT, { ...query, file_format: "xlsx" })}>{tr("Извези во Excel")}</Button>
          </>
        ) : null}
        controls={(
          <>
            <Field label={tr("Конто")} htmlFor="ac-account" className="ac-f is-account">
              <RelatedSelect id="ac-account" related={ACCOUNTS} value={get("account") ? Number(get("account")) : null}
                initialLabel={accountLabel} onChange={(v) => set("account", v)} placeholder={tr("Изберете конто")} />
            </Field>
            {showMore ? (
              <>
                <Field label={tr("Партнер")} htmlFor="ac-partner" className="ac-f">
                  <RelatedSelect id="ac-partner" related={PARTNERS} value={get("partner") ? Number(get("partner")) : null}
                    initialLabel={partnerLabel} onChange={(v) => set("partner", v)} placeholder={tr("Сите")} />
                </Field>
                <Field label={tr("Врска")} htmlFor="ac-link" className="ac-f is-short">
                  <input id="ac-link" className="form-control" defaultValue={get("link_key")} key={get("link_key")}
                    onBlur={(e) => set("link_key", e.target.value.trim())}
                    onKeyDown={(e) => { if (e.key === "Enter") set("link_key", (e.target as HTMLInputElement).value.trim()); }} />
                </Field>
                <Field label={tr("Проект")} htmlFor="ac-project" className="ac-f">
                  <RelatedSelect id="ac-project" related={PROJECTS} value={get("project") ? Number(get("project")) : null}
                    initialLabel={projectLabel} onChange={(v) => set("project", v)} placeholder={tr("Сите")} />
                </Field>
                <Field label={tr("Место на трошок")} htmlFor="ac-center" className="ac-f">
                  <RelatedSelect id="ac-center" related={COST_CENTERS} value={get("cost_center") ? Number(get("cost_center")) : null}
                    initialLabel={centerLabel} onChange={(v) => set("cost_center", v)} placeholder={tr("Сите")} />
                </Field>
              </>
            ) : null}
            <Field label={tr("Од")} htmlFor="ac-from" className="ac-f is-date"><DateInput id="ac-from" value={get("from") || null} onChange={(v) => set("from", v)} /></Field>
            <Field label={tr("До")} htmlFor="ac-to" className="ac-f is-date"><DateInput id="ac-to" value={get("to") || null} onChange={(v) => set("to", v)} /></Field>
            {touch && !narrowing ? (
              <Button className="ac-more" variant="ghost" icon={Filter} aria-expanded={more} onClick={() => setMore(!more)}>
                {more ? tr("Помалку филтри") : t.moreFilters}
              </Button>
            ) : null}
          </>
        )} />

      {!get("account") ? (
        <Panel><EmptyState title={tr("Изберете конто")}>{tr("Се прикажуваат книжењата на контото, со салдото по секоја ставка.")}</EmptyState></Panel>
      ) : card.isLoading ? <SkeletonPanel /> : card.error ? <ErrorState error={card.error} onRetry={() => void card.refetch()} /> : d ? (
        <>
          {d.account.is_posting_account === false
            ? <Alert tone="info">{tr("Синтетичко конто: ставките на сите конта што почнуваат со {0}.", d.account.account_code)}</Alert> : null}
          <CardFigures data={d} />
          <Panel flush title={tr("Книжења")} sub={tr("{0} ставки на картицата", formatNumber(d.count ?? d.rows.length, 0))}
            foot={(d.count ?? 0) > PAGE_SIZES[0] ? (
              <CardPager data={d} pageSize={pageSize} setPage={(n) => set("page", n > 1 ? n : null)}
                setPageSize={(n) => { setPageSize(n); set("page", null); }} />
            ) : null}>
            <div className={card.isPlaceholderData ? "is-refreshing" : undefined}>
              {touch ? <AccountCardList data={d} /> : <AccountCardTable data={d} />}
            </div>
          </Panel>
        </>
      ) : null}
    </Page>
  );
}

/** On the account's record page: this fiscal year's turnover and balance, and the way to the full card. Nothing when
 * the user may not read the ledger. */
export function AccountCardPanel({ row }: { meta: ResourceMeta; row: Row }) {
  const { can } = useSession();
  const card = useAccountCard({ account: row.id, summary: 1 }, CARD_CODES.some(can));
  const d = card.data;
  if (!d) return card.isLoading ? <SkeletonPanel height={120} /> : null;
  return (
    <Panel title={tr("Конто картица")} sub={`${formatDate(d.from)} – ${formatDate(d.to)}`}
      actions={<LinkButton size="sm" to={accountCardHref({ account: row.id })}>{tr("Отвори конто картица")}</LinkButton>}>
      <dl className="fact-list">
        <div><dt>{tr("Почетно салдо")}</dt><dd className="num">{formatMoney(d.opening_balance)}</dd></div>
        <div><dt>{tr("Промет должи")}</dt><dd className="num">{formatMoney(d.total_debit)}</dd></div>
        <div><dt>{tr("Промет побарува")}</dt><dd className="num">{formatMoney(d.total_credit)}</dd></div>
        <div><dt>{tr("Крајно салдо")}</dt><dd className="num strong">{formatMoney(d.closing_balance)}</dd></div>
        <div><dt>{tr("Книжења")}</dt><dd className="num">{d.row_count ?? d.rows.length}</dd></div>
      </dl>
    </Panel>
  );
}
