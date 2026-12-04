/** A payroll's month of attendance, day by day with what each day pays, the loans and bailiff cases deducted, and
 * a printout of the table (reference payroll_detail). */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "@/components/icons";

import { api } from "@/api/client";
import type { ResourceMeta, Row } from "@/api/types";
import { Button, EmptyState, Panel, SkeletonPanel } from "@/components/ui";
import { hoursMinutes } from "@/forms/hr";
import { formatDate, formatMoney, formatTime, num } from "@/lib/format";
import { tr } from "@/i18n";

interface Day {
  date: string; check_in: string | null; check_out: string | null; is_missing: boolean; missing_reason: string;
  worked_minutes: number; overtime_minutes: number; late_minutes: number;
  daily_pay: string; overtime_pay: string; meal_pay: string; late_pay: string; total: string;
}
interface Installment { id: number; label: string; monthly_installment: string; remaining_balance: string }
interface Breakdown {
  expected_working_days: string; daily_rate: string; rows: Day[];
  totals: Partial<Record<keyof Day, number | string>>; loans: Installment[]; bailiffs: Installment[];
}

const mins = (m: unknown) => hoursMinutes(num(m) / 60);

/** The table alone in a print window, as the reference "Печати евиденција" does. */
function printTable(title: string, el: HTMLElement | null) {
  if (!el) return;
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) return;
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:24px;color:#111}h1{font-size:16px;margin:0 0 12px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left}
    th{background:#f3f4f6}.num{text-align:right}tfoot td{font-weight:700;border-top:2px solid #333}
  </style></head><body><h1>${title}</h1>${el.outerHTML}</body></html>`);
  win.document.close();
  win.focus();
  win.print();
}

export function PayrollAttendance({ meta, row }: { meta: ResourceMeta; row: Row }) {
  const tableRef = useRef<HTMLTableElement>(null);
  const q = useQuery({
    queryKey: ["payroll-breakdown", row.id, row.version],
    queryFn: () => api.get<Breakdown>(`${meta.endpoint}${row.id}/breakdown/`),
  });
  if (!q.data) return q.isLoading ? <SkeletonPanel height={200} /> : null;
  const b = q.data;
  const t = b.totals;
  const title = `${tr("Евиденција на присуство")} — ${String(row.employee_label ?? "")} · ${String(row.month_display ?? row.month)} ${String(row.year)}`;
  return (
    <>
      <Panel flush title={tr("Евиденција на присуство")}
        sub={tr("{0} работни дена · дневница {1} ден.", num(b.expected_working_days), formatMoney(b.daily_rate))}
        actions={b.rows.length ? <Button size="sm" icon={Printer} onClick={() => printTable(title, tableRef.current)}>{tr("Печати")}</Button> : null}>
        {!b.rows.length ? <EmptyState compact title={tr("Нема евиденција за месецот")} /> : (
          <div className="table-responsive table-wrap" style={{ maxHeight: 520 }}>
            <table ref={tableRef} className="table ea-table compact">
              <thead><tr>
                <th>{tr("Датум")}</th><th>{tr("Пријав. / Одјав.")}</th><th className="num">{tr("Часови")}</th>
                <th className="num">{tr("Прекувремено")}</th><th className="num">{tr("Доцнење")}</th><th className="num">{tr("Дневница")}</th>
                <th className="num">{tr("Оброк")}</th><th className="num">{tr("Вкупно")}</th>
              </tr></thead>
              <tbody>
                {b.rows.map((d) => (
                  <tr key={d.date}>
                    <td className="nowrap">{formatDate(d.date)}</td>
                    <td>{d.is_missing ? <span className="tone-danger">{d.missing_reason}</span>
                      : `${formatTime(d.check_in) || "—"} – ${formatTime(d.check_out) || "—"}`}</td>
                    <td className="num">{mins(d.worked_minutes)}</td>
                    <td className="num">{d.overtime_minutes ? <>{mins(d.overtime_minutes)}<div className="xs tone-success">+{formatMoney(d.overtime_pay)}</div></> : "—"}</td>
                    <td className="num">{d.late_minutes ? <>{mins(d.late_minutes)}{num(d.late_pay) ? <div className="xs tone-danger">−{formatMoney(d.late_pay)}</div> : null}</> : "—"}</td>
                    <td className="num">{formatMoney(d.daily_pay)}</td>
                    <td className="num">{formatMoney(d.meal_pay)}</td>
                    <td className="num strong">{formatMoney(d.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr>
                <td colSpan={2}>{tr("Вкупно")}</td><td className="num">{mins(t.worked_minutes)}</td>
                <td className="num">{mins(t.overtime_minutes)}<div className="xs">{formatMoney(t.overtime_pay)}</div></td>
                <td className="num">{mins(t.late_minutes)}<div className="xs">−{formatMoney(t.late_pay)}</div></td>
                <td className="num">{formatMoney(t.daily_pay)}</td><td className="num">{formatMoney(t.meal_pay)}</td>
                <td className="num">{formatMoney(t.total)}</td>
              </tr></tfoot>
            </table>
          </div>
        )}
      </Panel>
      {b.loans.length || b.bailiffs.length ? (
        <Panel title={tr("Одбивања во месецот")}>
          <dl className="fact-list">
            {b.loans.map((l) => <div key={`l${l.id}`}><dt>{tr("Заем")}: {l.label}</dt><dd className="num">−{formatMoney(l.monthly_installment)} <span className="xs muted">({tr("преостанато")} {formatMoney(l.remaining_balance)})</span></dd></div>)}
            {b.bailiffs.map((x) => <div key={`b${x.id}`}><dt>{tr("Извршување")}: {x.label}</dt><dd className="num tone-danger">−{formatMoney(x.monthly_installment)} <span className="xs muted">({tr("преостанато")} {formatMoney(x.remaining_balance)})</span></dd></div>)}
          </dl>
        </Panel>
      ) : null}
    </>
  );
}
