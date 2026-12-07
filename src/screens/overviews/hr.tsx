/** People overview: headcount, who is in today, this month's attendance by reason, the payroll run's stage,
 * and pending loans and garnishments. */
import { useState } from "react";

import { ColumnChart } from "@/charts";
import { HBars, Kpi, Kpis, ShareBar, StatusBand, useOverview } from "@/components/dashboard";
import { Alert, LinkButton, Panel, Segmented, SkeletonPanel, Section, Status, statusTone } from "@/components/ui";
import { MONTHS } from "@/i18n/mk";
import { formatWhole, formatDateTime, formatMoney, formatNumber, num } from "@/lib/format";

import { listUrl, Overview } from "./common";
import { tr } from "@/i18n";

interface HrData {
  headcount: Record<string, number>;
  today: { present: number; on_leave: number };
  month: { by_reason: Record<string, number>; freshness?: { refreshed_at?: string | null; stale?: boolean } | null };
  payroll: Record<string, { count: number; total: string }>;
  loans_pending: number;
  bailiffs_active: number;
  employment_types: Record<string, number>;
  salary_types: Record<string, number>;
  week: { present: number; expected: number; rate: number; unannounced: number };
  trend: { date: string; present: number }[];
}

interface Charts {
  workforce: { project: string; total: number; workers: number; machinists: number; drivers: number }[];
  absences: Record<string, number>;
  overtime_by: "project" | "employee";
  overtime: { label: string; hours: number }[];
}

const EMPLOYMENT_LABEL: Record<string, string> = {
  REGULAR_FIXED: tr("Определено (40 ч)"), REGULAR_INDEFINITE: tr("Неопределено (40 ч)"), REGULAR_FIXED_45: tr("Определено (45 ч)"),
  REGULAR_INDEFINITE_45: tr("Неопределено (45 ч)"), REGULAR_FIXED_54: tr("Определено (54 ч)"), REGULAR_INDEFINITE_54: tr("Неопределено (54 ч)"),
  PART_TIME: tr("Скратено работно време"),
};
const SALARY_LABEL: Record<string, string> = { MONTHLY_FIXED: tr("Фиксно месечно"), DAILY: tr("Дневно") };
const PERIODS = [
  { value: "month", label: tr("Месец") }, { value: "quarter", label: tr("3 месеци") },
  { value: "year", label: tr("Година") }, { value: "last_year", label: tr("Минатата година") },
];

/** v1 dashboard charts for a chosen period: people per project by role, absences, overtime. */
function PeriodCharts() {
  const [period, setPeriod] = useState("month");
  const q = useOverview<Charts>("/hr/attendance/dashboard-charts/", { period });
  const c = q.data;
  return (
    <>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Segmented label={tr("Период")} value={period} onChange={setPeriod} options={PERIODS} />
      </div>
      {!c ? <SkeletonPanel height={220} /> : (
        <>
          <Panel title={tr("Работна сила по проекти")} sub={tr("Луѓе со присуство на проектот: работници, машинисти, возачи")}>
            {c.workforce.length ? (
              <ColumnChart unit="number" stacked title={tr("Работна сила по проекти")}
                data={c.workforce.map((w) => ({ label: w.project, workers: w.workers, machinists: w.machinists, drivers: w.drivers }))}
                series={[{ key: "workers", name: tr("Работници") }, { key: "machinists", name: tr("Машинисти") }, { key: "drivers", name: tr("Возачи") }]} />
            ) : <HBars rows={[]} empty={tr("Нема присуство по проекти во периодот")} />}
          </Panel>
          <div className="grid-2">
            <Panel title={tr("Отсуства во периодот")} sub={tr("Денови по причина")}>
              <HBars unit="number" rows={Object.entries(c.absences).sort((a, b) => b[1] - a[1])
                .map(([k, v]) => ({ key: k, label: REASON_LABEL[k] ?? k, value: v, over: k === "UNANNOUNCED" }))} empty={tr("Нема отсуства")} />
            </Panel>
            <Panel title={c.overtime_by === "project" ? tr("Прекувремено по проекти") : tr("Прекувремено по вработени")} sub={tr("Часови")}>
              <HBars unit="number" rows={c.overtime.slice(0, 12).map((o) => ({ key: o.label, label: o.label, value: o.hours }))} empty={tr("Нема прекувремена работа")} />
            </Panel>
          </div>
        </>
      )}
    </>
  );
}

const REASON_LABEL: Record<string, string> = {
  PRESENT: tr("Присутни"), PAID_LEAVE: tr("Платено отсуство"), SICK_LEAVE: tr("Боледување"), MATERNITY_LEAVE: tr("Породилно"),
  FUNERAL_LEAVE: tr("Погреб"), UNPAID_LEAVE: tr("Неплатено"), UNANNOUNCED: tr("Неоправдано"),
};

export function HrOverview() {
  const q = useOverview<HrData>("/hr/attendance/dashboard/");
  const now = new Date();
  return (
    <Overview title={tr("Луѓе")} q={q} actions={<>
      <LinkButton to="/hr/attendance-day">{tr("Внеси присуство")}</LinkButton>
      <LinkButton to="/people/employees/new" variant="primary">{tr("Нов вработен")}</LinkButton>
    </>}>
      {(d) => {
        const active = d.headcount.ACTIVE ?? 0;
        const reasons = Object.entries(d.month.by_reason).sort((a, b) => b[1] - a[1]);
        const absent = reasons.filter(([k]) => k !== "PRESENT");
        const pay = (s: string) => d.payroll[s] ?? { count: 0, total: "0" };
        const payTotal = Object.values(d.payroll).reduce((s, p) => s + num(p.total), 0);
        return (
          <>
            <StatusBand title={tr("Плати за {0} {1}", MONTHS[now.getMonth()].toLowerCase(), now.getFullYear())} total={payTotal ? tr("{0} MKD вкупно", formatWhole(payTotal)) : tr("сè уште нема пресметка")} stages={[
              { key: "draft", label: tr("Пресметани (нацрт)"), count: pay("DRAFT").count, attention: true, to: listUrl("hr/payroll", { status: "DRAFT", year: now.getFullYear(), month: now.getMonth() + 1 }),
                sub: num(pay("DRAFT").total) ? `${formatWhole(pay("DRAFT").total)} MKD` : undefined },
              { key: "approved", label: tr("Одобрени"), count: pay("APPROVED").count, to: listUrl("hr/payroll", { status: "APPROVED", year: now.getFullYear(), month: now.getMonth() + 1 }),
                sub: num(pay("APPROVED").total) ? `${formatWhole(pay("APPROVED").total)} MKD` : undefined },
              { key: "paid", label: tr("Исплатени"), count: pay("PAID").count, done: true, to: listUrl("hr/payroll", { status: "PAID", year: now.getFullYear(), month: now.getMonth() + 1 }),
                sub: num(pay("PAID").total) ? `${formatWhole(pay("PAID").total)} MKD` : undefined },
            ]} />
            <Kpis>
              <Kpi label={tr("Активни вработени")} value={formatNumber(active, 0)} sub={tr("{0} на одмор · {1} неактивни", d.headcount.HOLIDAY ?? 0, d.headcount.INACTIVE ?? 0)} to="/people/employees" />
              <Kpi label={tr("Присутни денес")} value={formatNumber(d.today.present, 0)} sub={active ? tr("{0} % од активните", formatNumber((d.today.present / active) * 100, 0)) : undefined} to="/hr/attendance-day" />
              <Kpi label={tr("На отсуство денес")} value={formatNumber(d.today.on_leave, 0)} to="/hr/leave-timeline" />
              <Kpi label={tr("Денови отсуство овој месец")} value={formatNumber(absent.reduce((a, [, v]) => a + v, 0), 0)} sub={absent.length ? tr("најчесто: {0}", (REASON_LABEL[absent[0][0]] ?? absent[0][0]).toLowerCase()) : undefined} to="/hr/leave-timeline" />
              <Kpi label={tr("Заеми за одобрување")} value={formatNumber(d.loans_pending, 0)} tone={d.loans_pending ? "attention" : undefined} to={listUrl("hr/loans", { status: "PENDING" })} />
              <Kpi label={tr("Активни извршувања")} value={formatNumber(d.bailiffs_active, 0)} to={listUrl("hr/bailiffs", { status: "ACTIVE" })} />
            </Kpis>
            <div className="grid-2">
              <Panel title={tr("Присуство оваа недела")} sub={tr("{0} од {1} очекувани денови · {2} неоправдани отсуства", d.week.present, d.week.expected, d.week.unannounced)}>
                <ColumnChart unit="number" title={tr("Присутни по ден")} totals={false}
                  data={d.trend.map((x) => ({ label: x.date.slice(8, 10) + "." + x.date.slice(5, 7), present: x.present }))}
                  series={[{ key: "present", name: tr("Присутни") }]} />
                <p className="small muted">{tr("Стапка на присуство оваа недела")}: <strong>{formatNumber(d.week.rate, 1)} %</strong></p>
              </Panel>
              <Panel title={tr("Активни вработени по вид")} sub={tr("Вид на вработување и начин на плата")}>
                <HBars unit="number" rows={Object.entries(d.employment_types).sort((a, b) => b[1] - a[1])
                  .map(([k, v]) => ({ key: k, label: EMPLOYMENT_LABEL[k] ?? k, value: v }))} empty={tr("Нема активни вработени")} />
                <ShareBar parts={Object.entries(d.salary_types).map(([k, v]) => ({ label: SALARY_LABEL[k] ?? k, value: v }))} />
              </Panel>
            </div>
            {d.month.freshness?.stale ? <Alert tone="info">{tr("Месечните збирови се од")}{" "}{formatDateTime(d.month.freshness.refreshed_at)}{" "}{tr("и се освежуваат во позадина.")}</Alert> : null}
            <Section n={1} title={tr("Тек и состојба")}>
              <div className="grid-2">
                <Panel title={tr("Присуство овој месец")} sub={tr("Денови по вид, сите вработени")}>
                  <ShareBar parts={reasons.map(([k, v]) => ({ label: REASON_LABEL[k] ?? k, value: v, color: k === "PRESENT" ? "var(--ea-chart-1)" : undefined }))} />
                </Panel>
                <Panel title={tr("Отсуства овој месец")} sub={tr("Денови по причина")}>
                  <HBars unit="number" rows={absent.map(([k, v]) => ({ key: k, label: REASON_LABEL[k] ?? k, value: v, over: k === "UNANNOUNCED" }))} empty={tr("Нема отсуства")} />
                </Panel>
              </div>
              <PeriodCharts />
            </Section>
            <Section n={2} title={tr("Листи и детали")}>
              <Panel title={tr("Плати овој месец")} flush actions={<LinkButton to="/hr/payroll" size="sm">{tr("Сите плати")}</LinkButton>}>
                <div className="table-responsive table-wrap">
                  <table className="table ea-table">
                    <thead><tr><th scope="col">{tr("Статус")}</th><th scope="col" className="num">{tr("Вработени")}</th><th scope="col" className="num">{tr("Вкупно (MKD)")}</th></tr></thead>
                    <tbody>
                      {(["DRAFT", "APPROVED", "PAID"] as const).map((s) => (
                        <tr key={s}><td><Status tone={statusTone(s)}>{s === "DRAFT" ? tr("Нацрт") : s === "APPROVED" ? tr("Одобрено") : tr("Исплатено")}</Status></td>
                          <td className="num">{formatNumber(pay(s).count, 0)}</td><td className="num">{formatMoney(pay(s).total)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </Section>
          </>
        );
      }}
    </Overview>
  );
}
