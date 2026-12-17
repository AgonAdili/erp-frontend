/** "Пресметај амортизација": pick the month or the year, see before anything is made what each asset would be
 * charged and which assets would be skipped (with the reason and a link to fix them), then make the run. The run
 * is made in the background; when it is ready its page opens, where it is posted. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";

import { api, ApiError, newIdempotencyKey } from "@/api/client";
import { MonthInput } from "@/components/inputs";
import { Alert, Badge, Button, Field, Modal, Segmented, Skeleton } from "@/components/ui";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { formatMoney, formatNumber, isoLocal } from "@/lib/format";

import { FA } from "./common";

interface Preview {
  period: string | null; period_open: boolean; count: number; total: string;
  rows: { id: number; asset_code: string; asset_name: string; amount: string; months: number; rate: string }[];
  skipped: { id: number; asset_code: string; asset_name: string; reason: string }[];
  account_issues?: AccountIssue[];
}
interface AccountIssue {
  id: number; asset_code: string; asset_name: string; group_id: number | null; group: string;
  problems: { text: string; on: "asset" | "group" | "setting" }[];
}
interface Fix { key: string; to: string | null; title: string; text: string; count: number }

/** One row per thing to fix: a group's account is fixed once for all its assets, an asset's own account on it. */
function fixesOf(issues: AccountIssue[]): Fix[] {
  const out = new Map<string, Fix>();
  for (const a of issues) {
    for (const pr of a.problems) {
      const key = pr.on === "group" ? `g${a.group_id}:${pr.text}` : pr.on === "asset" ? `a${a.id}:${pr.text}` : `s:${pr.text}`;
      const seen = out.get(key);
      if (seen) { seen.count += 1; continue; }
      out.set(key, pr.on === "group" ? { key, to: `/assets/depreciation-groups/${a.group_id}/edit`, title: tr("Група {0}", a.group), text: pr.text, count: 1 }
        : pr.on === "asset" ? { key, to: `/${FA}/${a.id}/edit`, title: `${a.asset_code} ${a.asset_name}`, text: pr.text, count: 1 }
          : { key, to: null, title: tr("Поставки за книжење"), text: pr.text, count: 1 });
    }
  }
  return [...out.values()];
}

function lastMonth(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function windowOf(basis: "MONTHLY" | "ANNUAL", month: string, year: number) {
  if (basis === "ANNUAL") return { period_start: `${year}-01-01`, period_end: `${year}-12-31` };
  const [y, m] = month.split("-").map(Number);
  return { period_start: `${month}-01`, period_end: isoLocal(new Date(y, m, 0)) };
}

export function DepreciationDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const thisYear = new Date().getFullYear();
  const [basis, setBasis] = useState<"MONTHLY" | "ANNUAL">("MONTHLY");
  const [month, setMonth] = useState(lastMonth);
  const [year, setYear] = useState(thisYear);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const win = windowOf(basis, month, year);
  const preview = useQuery({
    queryKey: ["fa-depr-preview", basis, win.period_start, win.period_end],
    queryFn: () => api.get<Preview>("/assets/depreciation-runs/preview/", { ...win, basis }),
  });
  const p = preview.data;
  const fixes = fixesOf(p?.account_issues ?? []);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const job = await api.post<{ task_id: string }>("/assets/depreciation-runs/", { ...win, basis, run_date: win.period_end },
        { idempotencyKey: newIdempotencyKey() });
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, i < 5 ? 400 : 1000));
        const task = await api.get<{ status: string; result?: { run_id?: number } | null; message?: string }>(`/tasks/${job.task_id}/`);
        if (task.status === "SUCCEEDED") {
          onClose();
          navigate(task.result?.run_id ? `/assets/depreciation-runs/${task.result.run_id}` : "/assets/depreciation-runs");
          return;
        }
        if (task.status === "FAILED") throw new Error(task.message || tr("Пресметката не успеа."));
      }
      onClose();
      navigate("/assets/depreciation-runs");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String((err as Error).message ?? err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal size="lg" title={tr("Пресметај амортизација")}
      description={tr("Се пресметува за активните средства; пресметката се книжи откако ќе ја прегледате.")} onClose={onClose}
      footer={<>
        <Button onClick={onClose}>{t.cancel}</Button>
        <Button variant="primary" busy={busy} disabled={!p || !p.count || !p.period_open || fixes.length > 0} onClick={() => void run()}>
          {p?.count ? tr("Пресметај за {0} средства", p.count) : tr("Пресметај")}
        </Button>
      </>}>
      <div className="stack">
        <div className="form-grid">
          <div className="w-6">
            <Field label={tr("Пресметка")}>
              <Segmented label={tr("Пресметка")} value={basis} onChange={setBasis}
                options={[{ value: "MONTHLY", label: tr("Месечна") }, { value: "ANNUAL", label: tr("Годишна") }]} />
            </Field>
          </div>
          <div className="w-6">
            {basis === "MONTHLY" ? (
              <Field label={tr("Месец")}><MonthInput value={month} onChange={setMonth} label={tr("Месец")} /></Field>
            ) : (
              <Field label={tr("Година")} htmlFor="fa-dep-year">
                <select id="fa-dep-year" className="form-select" value={year} onChange={(e) => setYear(Number(e.target.value))}>
                  {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </Field>
            )}
          </div>
        </div>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {preview.isLoading ? <Skeleton height={120} /> : preview.error ? (
          <Alert tone="danger">{preview.error instanceof ApiError ? preview.error.message : String(preview.error)}</Alert>
        ) : p ? (
          <>
            {!p.period ? <Alert tone="warning">{tr("Нема пресметковен период за избраниот датум. Отворете ја деловната година во Сметководство.")}</Alert>
              : !p.period_open ? <Alert tone="warning">{tr("Периодот {0} не е отворен; амортизацијата не може да се книжи во него.", p.period)}</Alert> : null}
            {fixes.length ? (
              <div className="stack-sm">
                <Alert tone="danger">{tr("Амортизацијата не може да се книжи на збирно или погрешно конто. Поправете го следново, па пресметајте.")}</Alert>
                <ul className="fa-skipped">
                  {fixes.map((f) => (
                    <li key={f.key}>
                      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        {f.to ? <Link to={f.to} onClick={onClose}><strong>{f.title}</strong></Link> : <strong>{f.title}</strong>}
                        <span className="muted">{f.text}</span>
                      </span>
                      {f.count > 1 ? <Badge tone="stop" plain>{tr("{0} средства", f.count)}</Badge> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="fa-preview-sum">
              <div><span className="muted small">{tr("Износ за книжење")}</span><strong className="num">{formatMoney(p.total)} MKD</strong></div>
              <div><span className="muted small">{tr("Средства")}</span><strong className="num">{formatNumber(p.count, 0)}</strong></div>
              <div><span className="muted small">{tr("Прескокнати")}</span><strong className="num">{formatNumber(p.skipped.length, 0)}</strong></div>
            </div>
            {p.rows.length ? (
              <div className="table-responsive table-wrap" style={{ maxHeight: 260 }}>
                <table className="table ea-table compact">
                  <thead><tr><th>{tr("Шифра")}</th><th>{tr("Средство")}</th><th className="num">{tr("Месеци")}</th><th className="num">{tr("Износ")}</th></tr></thead>
                  <tbody>{p.rows.map((r) => (
                    <tr key={r.id}><td className="nowrap mono">{r.asset_code}</td><td>{r.asset_name}</td>
                      <td className="num">{r.months}</td><td className="num">{formatMoney(r.amount)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <Alert tone="info">{tr("За овој период нема ништо за пресметување.")}</Alert>}
            {p.skipped.length ? (
              <div className="stack-sm">
                <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setShowSkipped((v) => !v)}>
                  {showSkipped ? tr("Сокриј прескокнати") : tr("Зошто се прескокнуваат {0} средства?", p.skipped.length)}
                </button>
                {showSkipped ? (
                  <ul className="fa-skipped">
                    {p.skipped.map((s) => (
                      <li key={s.id}><Link to={`/${FA}/${s.id}`} onClick={onClose}><span className="mono">{s.asset_code}</span> {s.asset_name}</Link>
                        <Badge tone="caution" plain>{s.reason}</Badge></li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
