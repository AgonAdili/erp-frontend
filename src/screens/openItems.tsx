/**
 * Open items (Отворени ставки) and Затворање, Книжење phase 3 (erp-backend docs/plans/knizenje.md §3.6).
 *
 * The server computes open items from the ledger: a partner's posted lines on an open-item account, grouped by
 * Врска. Lines whose Врска differ are closed here by hand: tick lines on the debit side and on the credit side,
 * set the amounts (by default what is still open), and Затвори once both sides are equal. Предлог proposes pairs
 * of equal amounts, nearest dates first.
 *
 * - `MatchingScreen` (matching.tsx) — /accounting/matching.
 * - `OpenItemsPicker` — the journal entry editor's dialog: picked items become closing lines.
 * - `PartnerCardTable` — the card drawer's partner mode.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckCheck } from "@/components/icons";

import { api, API_BASE } from "@/api/client";
import { RelatedSelect } from "@/components/inputs";
import { Alert, Badge, Button, EmptyState, ErrorState, Field, Modal, SkeletonPanel, statusTone } from "@/components/ui";
import { tr } from "@/i18n";
import { formatDate, formatMoney, num } from "@/lib/format";

export interface OpenItem {
  account: number; account_code: string; account_name: string; partner: number; partner_name: string;
  link_key: string; document_number: string; document_date: string | null; due_date: string | null;
  debit: string; credit: string; matched: string; balance: string; open_amount: string; side: "D" | "C" | "";
  status: "OPEN" | "PARTIALLY_PAID" | "OVERDUE" | "PAID"; days_overdue: number;
}
interface OpenItemsData { rows: OpenItem[]; totals: { debit_open: string; credit_open: string; net: string } }

export interface Candidate {
  line: number; entry: number; entry_number: string; date: string; document_number: string; link_key: string;
  due_date: string | null; description: string; amount: string; remaining: string; group_open: string; available: string;
}
export interface Candidates { debit: Candidate[]; credit: Candidate[] }
export interface Pair { debit: Candidate; credit: Candidate; amount: string; days_apart: number }

export const PARTNERS = { endpoint: `${API_BASE}/partners/partners/` };
export const ACCOUNTS = { endpoint: `${API_BASE}/accounting/accounts/` };
export const OPEN_ACCOUNTS = { is_open_item_account: "true", is_posting_account: "true" };

export const STATUS_LABEL: Record<OpenItem["status"], string> = {
  OPEN: tr("Отворена"), PARTIALLY_PAID: tr("Делумно затворена"), OVERDUE: tr("Доспеана"), PAID: tr("Затворена"),
};
const STATUS_TONE: Record<OpenItem["status"], string> = {
  OPEN: "info", PARTIALLY_PAID: "warning", OVERDUE: "danger", PAID: "success",
};

export const cents = (v: unknown) => Math.round(num(v) * 100);

export function useOpenItems(partner: number | null, account: number | null) {
  return useQuery({
    queryKey: ["open-items", partner, account],
    queryFn: () => api.get<OpenItemsData>("/accounting/journal-entries/open-items/",
      { partner: partner ?? undefined, account: account ?? undefined }),
    enabled: Boolean(partner || account),
  });
}

/** The open items: one row per account and Врска; `pick` adds a checkbox column. */
export function OpenItemsTable({ rows, picked, onPick, showPartner }: {
  rows: OpenItem[]; picked?: Set<string>; onPick?: (key: string, on: boolean) => void; showPartner?: boolean;
}) {
  return (
    <div className="table-wrap">
      <table className="table ea-table compact">
        <thead>
          <tr>
            {onPick ? <th aria-label={tr("Избери")} /> : null}
            {showPartner ? <th>{tr("Партнер")}</th> : null}
            <th>{tr("Конто")}</th><th>{tr("Врска")}</th><th>{tr("Датум")}</th><th>{tr("Рок")}</th>
            <th className="num">{tr("Должи")}</th><th className="num">{tr("Побарува")}</th>
            <th className="num">{tr("Отворено")}</th><th>{tr("Статус")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const key = itemKey(r);
            return (
              <tr key={key} className={picked?.has(key) ? "is-checked" : undefined}>
                {onPick ? (
                  <td><input type="checkbox" aria-label={tr("Избери {0}", r.link_key || r.document_number)}
                    checked={picked?.has(key) ?? false} onChange={(e) => onPick(key, e.target.checked)} /></td>
                ) : null}
                {showPartner ? <td>{r.partner_name}</td> : null}
                <td className="mono nowrap" title={r.account_name}>{r.account_code}</td>
                <td>{r.link_key || <span className="muted">{tr("(без врска)")}</span>}</td>
                <td className="nowrap">{formatDate(r.document_date)}</td>
                <td className="nowrap">{formatDate(r.due_date)}{r.days_overdue ? <span className="small muted">{` +${r.days_overdue}`}</span> : null}</td>
                <td className="num">{num(r.debit) ? formatMoney(r.debit) : ""}</td>
                <td className="num">{num(r.credit) ? formatMoney(r.credit) : ""}</td>
                <td className="num strong">{`${formatMoney(r.open_amount)} ${r.side === "D" ? tr("Д") : r.side === "C" ? tr("П") : ""}`}</td>
                <td><Badge tone={STATUS_TONE[r.status] ?? statusTone(r.status)} plain>{STATUS_LABEL[r.status] ?? r.status}</Badge></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export const itemKey = (r: Pick<OpenItem, "account" | "partner" | "link_key">) => `${r.account}:${r.partner}:${r.link_key}`;

/** The line that closes an open item: on the other side, for what is still open, keyed to the same Врска. */
export function closingLine(r: OpenItem): Record<string, unknown> {
  const amount = num(r.open_amount).toFixed(2);
  return {
    account: r.account, account_label: `${r.account_code} ${r.account_name}`, partner: r.partner,
    partner_label: r.partner_name, link_key: r.link_key, debit: r.side === "C" ? amount : null,
    credit: r.side === "D" ? amount : null, description: tr("Затворање {0}", r.link_key || r.document_number),
  };
}

// ── the editor's picker ─────────────────────────────────────────────────────

export function OpenItemsPicker({ partner, partnerLabel, account, onPick, onClose }: {
  partner: number | null; partnerLabel: string; account: number | null;
  onPick: (lines: Record<string, unknown>[]) => void; onClose: () => void;
}) {
  const [part, setPart] = useState<number | null>(partner);
  const [onlyAccount, setOnlyAccount] = useState(false);
  const q = useOpenItems(part, onlyAccount ? account : null);
  const rows = useMemo(() => q.data?.rows ?? [], [q.data]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => setPicked(new Set()), [part, onlyAccount]);
  const chosen = rows.filter((r) => picked.has(itemKey(r)));
  const total = chosen.reduce((s, r) => s + cents(r.balance), 0) / 100;
  return (
    <Modal title={tr("Отворени ставки")} size="lg" onClose={onClose}
      description={tr("Избраните ставки се затвораат со нови редови на спротивната страна, со истата Врска.")}
      footer={(
        <>
          <span className="small muted">{chosen.length ? tr("{0} ставки · салдо {1}", chosen.length, formatMoney(total)) : null}</span>
          <span className="spacer" />
          <Button onClick={onClose}>{tr("Откажи")}</Button>
          <Button variant="primary" icon={CheckCheck} disabled={!chosen.length}
            onClick={() => { onPick(chosen.map(closingLine)); onClose(); }}>{tr("Затвори избраните")}</Button>
        </>
      )}>
      <div className="stack">
        <div className="form-grid">
          <Field label={tr("Партнер")} htmlFor="oi-partner" className="w-8">
            <RelatedSelect id="oi-partner" related={PARTNERS} value={part} onChange={(v) => setPart(v)}
              initialLabel={part === partner ? partnerLabel : undefined} />
          </Field>
          {account ? (
            <Field label={tr("Конто")} htmlFor="oi-acc" className="w-4">
              <label className="check"><input id="oi-acc" type="checkbox" checked={onlyAccount}
                onChange={(e) => setOnlyAccount(e.target.checked)} />{tr("Само контото на редот")}</label>
            </Field>
          ) : null}
        </div>
        {!part ? <Alert tone="info">{tr("Изберете партнер.")}</Alert> : null}
        {q.isLoading && part ? <SkeletonPanel /> : null}
        {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
        {q.data && !rows.length ? <EmptyState compact title={tr("Партнерот нема отворени ставки.")} /> : null}
        {rows.length ? (
          <OpenItemsTable rows={rows} picked={picked}
            onPick={(k, on) => setPicked((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; })} />
        ) : null}
      </div>
    </Modal>
  );
}

// ── the partner card ────────────────────────────────────────────────────────

interface PartnerCardData {
  partner: { id: number; name: string }; from: string; to: string; opening_balance: string; total_debit: string;
  total_credit: string; closing_balance: string;
  rows: { line_id: number; entry_id: number; entry_number: string; period_date: string; account_code: string;
    document_number: string; link_key: string; description: string; debit: string; credit: string; balance: string;
    due_date: string | null }[];
  accounts: { account_code: string; debit: string; credit: string; balance: string }[];
}

export function PartnerCardTable({ partner, account, linkKey, from, to, allAccounts }: {
  partner: number | null; account: number | null; linkKey: string; from: string | null; to: string | null;
  allAccounts: boolean;
}) {
  const query = { partner: partner ?? undefined, account: account ?? undefined, link_key: linkKey || undefined, from,
    to, all_accounts: allAccounts ? "1" : undefined };
  const q = useQuery({
    queryKey: ["partner-card", query],
    queryFn: () => api.get<PartnerCardData>("/accounting/ledger/partner-card/", query),
    enabled: Boolean(partner),
  });
  if (!partner) return <Alert tone="info">{tr("Изберете партнер.")}</Alert>;
  if (q.isLoading) return <SkeletonPanel />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d) return null;
  return (
    <div className="stack">
      <div className="table-wrap">
        <table className="table ea-table compact je-card">
          <caption className="small muted">{`${d.partner.name} · ${formatDate(d.from)} – ${formatDate(d.to)}`}</caption>
          <thead>
            <tr>
              <th>{tr("Дат. на период")}</th><th>{tr("Налог")}</th><th>{tr("Конто")}</th><th>{tr("Документ")}</th>
              <th>{tr("Врска")}</th><th>{tr("Опис")}</th><th className="num">{tr("Должи")}</th>
              <th className="num">{tr("Побарува")}</th><th className="num">{tr("Салдо")}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="je-card-open"><td colSpan={8}>{tr("Почетно салдо")}</td><td className="num">{formatMoney(d.opening_balance)}</td></tr>
            {d.rows.map((r) => (
              <tr key={r.line_id}>
                <td>{formatDate(r.period_date)}</td>
                <td className="mono nowrap"><Link to={`/accounting/journal-entries/${r.entry_id}`}>{r.entry_number || `#${r.entry_id}`}</Link></td>
                <td className="mono">{r.account_code}</td><td>{r.document_number}</td><td>{r.link_key}</td><td className="je-card-desc">{r.description}</td>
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
      {d.accounts.length > 1 ? (
        <table className="table ea-table compact">
          <caption className="small muted">{tr("Салдо по конто")}</caption>
          <tbody>
            {d.accounts.map((a) => (
              <tr key={a.account_code}><td className="mono">{a.account_code}</td>
                <td className="num">{formatMoney(a.debit)}</td><td className="num">{formatMoney(a.credit)}</td>
                <td className="num strong">{formatMoney(a.balance)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
