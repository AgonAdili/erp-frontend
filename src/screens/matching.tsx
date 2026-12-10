/** Затворање (/accounting/matching): a partner's open items from the ledger, and manual matching of lines whose
 * Врска differ. See openItems.tsx. */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Link2, ListChecks } from "@/components/icons";

import { api, API_BASE, ApiError } from "@/api/client";
import { DateInput, DecimalInput, RelatedSelect, rowLabel } from "@/components/inputs";
import {
  Alert, Button, buttonClass, Drawer, EmptyState, ErrorState, Field, PageHeader, Panel, SkeletonPanel, useToast,
} from "@/components/ui";
import { tr } from "@/i18n";
import { Page } from "@/layout/Page";
import { formatDate, formatMoney, todayISO } from "@/lib/format";

import {
  ACCOUNTS, cents, OPEN_ACCOUNTS, OpenItemsTable, PartnerCardTable, PARTNERS, useOpenItems, type Candidate,
  type Candidates, type Pair,
} from "./openItems";

function PartnerCardDrawer({ partner, partnerLabel, account, onClose }: {
  partner: number; partnerLabel: string; account: number | null; onClose: () => void;
}) {
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  return (
    <Drawer wide title={tr("Картица на партнер: {0}", partnerLabel)} onClose={onClose}>
      <div className="stack">
        <div className="form-grid">
          <Field label={tr("Од")} htmlFor="pc-from" className="w-6"><DateInput id="pc-from" value={from} onChange={setFrom} /></Field>
          <Field label={tr("До")} htmlFor="pc-to" className="w-6"><DateInput id="pc-to" value={to} onChange={setTo} /></Field>
        </div>
        <PartnerCardTable partner={partner} account={account} linkKey="" from={from} to={to} allAccounts={false} />
      </div>
    </Drawer>
  );
}

// ── Затворање ───────────────────────────────────────────────────────────────

type Picks = Record<number, string>;      // line → amount to close

export function MatchingScreen() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [partner, setPartner] = useState<number | null>(null);
  const [partnerLabel, setPartnerLabel] = useState("");
  const [account, setAccount] = useState<number | null>(null);
  const [date, setDate] = useState<string | null>(todayISO());
  const [note, setNote] = useState("");
  const [picks, setPicks] = useState<Picks>({});
  const [card, setCard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const items = useOpenItems(partner, account);
  const scope = { partner: partner ?? undefined, account: account ?? undefined };
  const cands = useQuery({
    queryKey: ["matching-candidates", partner, account],
    queryFn: () => api.get<Candidates>("/accounting/matchings/candidates/", scope),
    enabled: Boolean(partner && account),
  });
  useEffect(() => { setPicks({}); setError(null); }, [partner, account]);

  const sum = (side: Candidate[] | undefined) => (side ?? []).reduce((s, c) => s + (c.line in picks ? cents(picks[c.line]) : 0), 0);
  const debit = sum(cands.data?.debit);
  const credit = sum(cands.data?.credit);
  const ready = debit > 0 && debit === credit;

  const toggle = (c: Candidate, on: boolean) => setPicks((p) => {
    const n = { ...p };
    if (on) n[c.line] = c.available; else delete n[c.line];
    return n;
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["open-items"] });
    void queryClient.invalidateQueries({ queryKey: ["matching-candidates"] });
    void queryClient.invalidateQueries({ queryKey: ["partner-card"] });
    void queryClient.invalidateQueries({ queryKey: ["list", `${API_BASE}/accounting/matchings/`] });
  };
  const suggest = async () => {
    const res = await api.get<{ pairs: Pair[] }>("/accounting/matchings/suggest/", scope);
    if (!res.pairs.length) { toast(tr("Нема ставки со ист износ за предлог.")); return; }
    const next: Picks = {};
    for (const p of res.pairs) { next[p.debit.line] = p.amount; next[p.credit.line] = p.amount; }
    setPicks(next);
    toast(res.pairs.length === 1 ? tr("Предлог: еден пар.") : tr("Предлог: {0} парови.", res.pairs.length), "success");
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/accounting/matchings/", {
        partner, account, date, note, lines: Object.entries(picks).map(([line, amount]) => ({ line: Number(line), amount })),
      });
      toast(tr("Ставките се затворени."), "success");
      setPicks({});
      setNote("");
      refresh();
    } catch (err) {
      if (err instanceof ApiError) setError(err); else toast(String(err), "danger");
    } finally {
      setBusy(false);
    }
  };

  const rows = items.data?.rows ?? [];
  return (
    <Page title={tr("Затворање ставки")}>
      <PageHeader title={tr("Затворање ставки")}
        subtitle={tr("Отворени ставки на партнер по Врска; ставки со различна Врска се затвораат рачно.")}
        actions={(
          <>
            <Link className={buttonClass("default", "sm")} to="/accounting/matchings">{tr("Историја на затворања")}</Link>
            <Button size="sm" icon={BookOpen} disabled={!partner} onClick={() => setCard(true)}>{tr("Картица на партнер")}</Button>
          </>
        )} />
      <Panel>
        <div className="form-grid">
          <Field label={tr("Партнер")} htmlFor="m-partner" className="w-6">
            <RelatedSelect id="m-partner" related={PARTNERS} value={partner}
              onChange={(v, row) => { setPartner(v); setPartnerLabel(row ? rowLabel(row) : ""); }} />
          </Field>
          <Field label={tr("Конто")} htmlFor="m-account" className="w-6"
            help={tr("Само конта со отворени ставки. Без конто: сите отворени ставки на партнерот.")}>
            <RelatedSelect id="m-account" related={ACCOUNTS} filters={OPEN_ACCOUNTS} value={account} onChange={(v) => setAccount(v)}
              placeholder={tr("Сите конта")} />
          </Field>
        </div>
      </Panel>

      {!partner ? <EmptyState title={tr("Изберете партнер")}>{tr("Се прикажуваат неговите отворени ставки од главната книга.")}</EmptyState> : null}
      {partner && items.isLoading ? <SkeletonPanel /> : null}
      {items.error ? <ErrorState error={items.error} onRetry={() => void items.refetch()} /> : null}
      {partner && items.data ? (
        <Panel title={tr("Отворени ставки")} flush
          sub={tr("Ни должи {0} · Должиме {1} · Нето {2}", formatMoney(items.data.totals.debit_open),
            formatMoney(items.data.totals.credit_open), formatMoney(items.data.totals.net))}>
          {rows.length ? <OpenItemsTable rows={rows} /> : <EmptyState compact title={tr("Партнерот нема отворени ставки.")} />}
        </Panel>
      ) : null}

      {partner && !account && rows.length ? (
        <Alert tone="info">{tr("За рачно затворање изберете конто.")}</Alert>
      ) : null}
      {partner && account ? (
        <Panel title={tr("Рачно затворање")} flush
          actions={<Button size="sm" icon={ListChecks} onClick={() => void suggest()} disabled={!cands.data}>{tr("Предлог")}</Button>}
          foot={(
            <div className="je-match-foot">
              <span>{tr("Должи")} <strong className="mono">{formatMoney(debit / 100)}</strong></span>
              <span>{tr("Побарува")} <strong className="mono">{formatMoney(credit / 100)}</strong></span>
              <span className={debit === credit ? "muted" : "neg"}>{tr("Разлика")} <strong className="mono">{formatMoney((debit - credit) / 100)}</strong></span>
              <span className="spacer" />
              <Field label={tr("Датум")} htmlFor="m-date"><DateInput id="m-date" value={date} onChange={setDate} /></Field>
              <Field label={tr("Забелешка")} htmlFor="m-note">
                <input id="m-note" className="form-control" value={note} maxLength={255} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <Button variant="primary" icon={Link2} disabled={!ready || busy} onClick={() => void save()}>{tr("Затвори")}</Button>
            </div>
          )}>
          {error ? <Alert tone="danger">{error.message}</Alert> : null}
          {cands.isLoading ? <SkeletonPanel /> : null}
          {cands.error ? <ErrorState error={cands.error} onRetry={() => void cands.refetch()} /> : null}
          {cands.data ? (
            <div className="je-match">
              <CandidateList title={tr("Должи")} rows={cands.data.debit} picks={picks} onToggle={toggle}
                onAmount={(line, v) => setPicks((p) => ({ ...p, [line]: v }))} />
              <CandidateList title={tr("Побарува")} rows={cands.data.credit} picks={picks} onToggle={toggle}
                onAmount={(line, v) => setPicks((p) => ({ ...p, [line]: v }))} />
            </div>
          ) : null}
        </Panel>
      ) : null}
      {card && partner ? <PartnerCardDrawer partner={partner} partnerLabel={partnerLabel} account={account} onClose={() => setCard(false)} /> : null}
    </Page>
  );
}

function CandidateList({ title, rows, picks, onToggle, onAmount }: {
  title: string; rows: Candidate[]; picks: Picks; onToggle: (c: Candidate, on: boolean) => void;
  onAmount: (line: number, v: string) => void;
}) {
  return (
    <section aria-label={title}>
      <h3 className="je-match-title">{title}</h3>
      {rows.length ? (
        <table className="table ea-table compact">
          <thead>
            <tr><th aria-label={tr("Избери")} /><th>{tr("Налог")}</th><th>{tr("Датум")}</th><th>{tr("Врска")}</th>
              <th className="num">{tr("Преостанато")}</th><th className="num">{tr("За затворање")}</th></tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const on = c.line in picks;
              return (
                <tr key={c.line} className={on ? "is-checked" : undefined}>
                  <td><input type="checkbox" checked={on} aria-label={tr("Избери {0}", c.link_key || c.entry_number)}
                    onChange={(e) => onToggle(c, e.target.checked)} /></td>
                  <td className="mono nowrap"><Link to={`/accounting/journal-entries/${c.entry}`}>{c.entry_number}</Link></td>
                  <td className="nowrap">{formatDate(c.date)}</td>
                  <td title={c.description}>{c.link_key || <span className="muted">{tr("(без врска)")}</span>}</td>
                  <td className="num">{formatMoney(c.available)}</td>
                  <td className="num je-match-amt">
                    {on ? <DecimalInput value={picks[c.line] ?? null} onChange={(v) => onAmount(c.line, String(v ?? ""))}
                      aria-label={tr("Износ за затворање")} /> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p className="muted small">{tr("Нема ставки.")}</p>}
    </section>
  );
}
