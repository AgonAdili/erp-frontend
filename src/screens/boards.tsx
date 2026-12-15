/** Grid screens: offer approvals inbox (v1 ApprovalInbox), work-order resource board, leave timeline. */
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "@/components/icons";

import { api, API_BASE } from "@/api/client";
import { Kpi, Kpis } from "@/components/dashboard";
import { DateInput, RelatedSelect } from "@/components/inputs";
import { Badge, Button, EmptyState, ErrorState, Field, IconButton, LinkButton, PageHeader, Panel, Segmented, SkeletonRows, Switch } from "@/components/ui";
import { t } from "@/i18n/mk";
import { Page } from "@/layout/Page";
import { formatWhole, formatDate, formatMoney, todayISO } from "@/lib/format";
import { TOUCH_LAYOUT, useMedia } from "@/lib/media";
import { useInvalidateResource, useMeta } from "@/meta/hooks";

import { ActionButton } from "./actions";
import { tr } from "@/i18n";

type Data = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ── offer approvals ────────────────────────────────────────────────────────

const OFFERS = `${API_BASE}/offers/offers/`;

export function OfferApprovals() {
  const [mine, setMine] = useState(false);
  const q = useQuery({ queryKey: ["offer-approvals", mine], queryFn: () => api.get<Data>("/offers/offers/approval-inbox/", { mine: mine ? 1 : undefined }) });
  const meta = useMeta(OFFERS);
  const invalidate = useInvalidateResource(OFFERS);
  const decide = (meta.data?.actions ?? []).filter((a) => ["approve", "reject", "return"].includes(a.url_path));
  const rows = (q.data?.rows ?? []) as Data[];
  const total = rows.reduce((s, r) => s + Number(r.total || 0), 0);
  const touch = useMedia(TOUCH_LAYOUT);
  const actionsOf = (r: Data) => r.can_approve && meta.data ? (
    <div className="row-tight justify-end">
      {decide.map((a) => (
        <ActionButton key={a.name} meta={meta.data!} action={a} row={{ id: r.id, status: r.status, version: r.version }}
          variant={a.url_path === "approve" ? "primary" : "default"} onDone={() => { void q.refetch(); invalidate(); }} />
      ))}
    </div>
  ) : <span className="small muted">{tr("одобрува друго ниво")}</span>;
  const reasonsOf = (r: Data) => (r.reasons as string[]).length ? (r.reasons as string[]).join("; ") : <span className="muted">{tr("според износот")}</span>;
  return (
    <Page title={tr("Одобрување понуди")}>
      <PageHeader title={tr("Одобрување понуди")} subtitle={tr("Понуди што чекаат одобрување пред да се испратат до клиентот")}
        controls={<Switch checked={mine} onChange={setMine} label={tr("Само тие што јас ги одобрувам ({0})", q.data?.count_mine ?? 0)} />} />
      {q.data ? (
        <Kpis>
          <Kpi label={tr("Чекаат одобрување")} value={q.data.count_total} />
          <Kpi label={tr("Чекаат мене")} value={q.data.count_mine} tone={q.data.count_mine ? "attention" : undefined} />
          <Kpi label={tr("Вкупна вредност")} value={formatWhole(total)} unit="MKD" />
        </Kpis>
      ) : null}
      <Panel flush>
        {q.isLoading ? <SkeletonRows rows={6} cols={6} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !rows.length ? (
          <EmptyState title={tr("Нема понуди што чекаат одобрување")}>{mine ? tr("Исклучете „Само тие што јас ги одобрувам“ за да ги видите сите.") : undefined}</EmptyState>
        ) : touch ? (
          <ul className="rl-cards oa-cards">
            {rows.map((r) => (
              <li key={r.id} className="rl-card">
                <div className="rl-main">
                  <div className="rl-head">
                    <Link to={`/offers/offers/${r.id}`} className="rl-title">{r.offer_number || `#${r.id}`}</Link>
                    {r.special ? <Badge tone="warning">{tr("посебно")}</Badge> : null}
                    <Badge tone="info" plain>{r.level_label || r.level}</Badge>
                  </div>
                  <dl className="rl-fields">
                    <div><dt>{tr("Клиент")}</dt><dd>{r.client}</dd></div>
                    <div className="is-num"><dt>{tr("Вкупно")}</dt><dd>{formatMoney(r.total)} MKD</dd></div>
                    <div className="is-wide"><dt>{tr("Зошто треба одобрување")}</dt><dd>{reasonsOf(r)}</dd></div>
                    {r.prepared_by ? <div className="is-wide"><dt>{tr("Подготвил")}</dt><dd>{r.prepared_by}</dd></div> : null}
                  </dl>
                  <div className="oa-acts">{actionsOf(r)}</div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="table-responsive table-wrap">
            <table className="table ea-table">
              <thead><tr><th>{tr("Понуда")}</th><th>{tr("Клиент")}</th><th>{tr("Ниво")}</th><th>{tr("Зошто треба одобрување")}</th><th className="num">{tr("Вкупно")}</th><th aria-label={t.actions} /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap"><Link to={`/offers/offers/${r.id}`}>{r.offer_number || `#${r.id}`}</Link>{r.special ? <> <Badge tone="warning">{tr("посебно")}</Badge></> : null}
                      {r.prepared_by ? <div className="xs muted">{r.prepared_by}</div> : null}</td>
                    <td>{r.client}</td>
                    <td><Badge tone="info" plain>{r.level_label || r.level}</Badge></td>
                    <td className="small wrap">{reasonsOf(r)}</td>
                    <td className="num">{formatMoney(r.total)}</td>
                    <td className="right nowrap">{actionsOf(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </Page>
  );
}

// ── resource board ─────────────────────────────────────────────────────────

function Cell({ day }: { day: Data }) {
  if (!day.work_orders.length) return <td className="board-cell" />;
  return (
    <td className={`board-cell${day.conflict ? " conflict" : " busy"}`} title={day.conflict ? tr("Ист ресурс на два налози во ист ден") : undefined}>
      {day.work_orders.map((w: Data) => (
        <Link key={w.id} to={`/workorders/work-orders/${w.id}`} className="board-item">
          <span className="strong small">{w.wo_number || `#${w.id}`}</span>
          <span className="xs muted truncate block">{w.project}</span>
        </Link>
      ))}
    </td>
  );
}

export function ResourceBoard() {
  const [week, setWeek] = useState("");
  const q = useQuery({ queryKey: ["resource-board", week], queryFn: () => api.get<Data>("/workorders/work-orders/resource-board/", { week: week || undefined }), placeholderData: (p) => p });
  const d = q.data;
  const conflicts = d ? [...d.vehicles, ...d.workers].reduce((s: number, r: Data) => s + r.days.filter((x: Data) => x.conflict).length, 0) : 0;
  const touch = useMedia(TOUCH_LAYOUT);
  // phones and tablets: per resource, the days it is booked, each work order a link; a double booking in words
  const list = (title: string, items: Data[]) => (
    <Panel title={title} sub={tr("{0} распоредени", items.length)} flush>
      {!items.length ? <EmptyState compact title={tr("Нема распоредени оваа недела")} /> : (
        <ol className="rb-list">
          {items.map((r) => {
            const busy = r.days.filter((x: Data) => x.work_orders.length);
            const clash = busy.filter((x: Data) => x.conflict).length;
            return (
              <li key={r.id} className="rb-row">
                <div className="rb-name">
                  <span>{r.name}</span>
                  {clash ? <Badge tone="danger">{tr("двојно резервиран")} ({clash})</Badge> : null}
                </div>
                <ul className="rb-days">
                  {busy.map((day: Data) => {
                    const head = d!.days.find((x: Data) => x.date === day.date);
                    return (
                      <li key={day.date} className={`rb-day${day.conflict ? " is-conflict" : ""}${head?.is_today ? " is-today" : ""}`}>
                        <span className="rb-date"><b>{head?.label ?? ""}</b> {formatDate(day.date).slice(0, 5)}</span>
                        <span className="rb-wos">
                          {day.work_orders.map((w: Data) => (
                            <Link key={w.id} to={`/workorders/work-orders/${w.id}`} className="rb-wo">
                              <span className="rb-wo-t"><b>{w.wo_number || `#${w.id}`}</b><span>{w.project}</span></span>
                              <ChevronRight aria-hidden />
                            </Link>
                          ))}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
  const grid = (title: string, list: Data[]) => (
    <Panel title={title} sub={tr("{0} распоредени", list.length)} flush>
      <div className="table-responsive table-wrap">
        <table className="table ea-table board lined">
          <thead><tr><th className="sticky-col">{title}</th>{d!.days.map((day: Data) => (
            <th key={day.date} className={day.is_today ? "today" : undefined}>{day.label} <span className="muted">{formatDate(day.date).slice(0, 5)}</span></th>
          ))}</tr></thead>
          <tbody>
            {list.length ? list.map((r) => (
              <tr key={r.id}><th scope="row" className="sticky-col">{r.name}</th>{r.days.map((day: Data) => <Cell key={day.date} day={day} />)}</tr>
            )) : <tr><td colSpan={8}><EmptyState compact title={tr("Нема распоредени оваа недела")} /></td></tr>}
          </tbody>
        </table>
      </div>
    </Panel>
  );
  return (
    <Page title={tr("Распоред на ресурси")}>
      <PageHeader title={tr("Распоред на ресурси")} subtitle={d ? d.label : tr("Возила, машини и работници по ден")}
        controls={d ? <div className="ea-field"><span className="label">{tr("Недела")}</span>
          <div className="row-tight">
            <IconButton label={tr("Претходна недела")} icon={ChevronLeft} variant="default" onClick={() => setWeek(d.prev_week)} />
            <Button onClick={() => setWeek("")}>{tr("Оваа недела")}</Button>
            <IconButton label={tr("Следна недела")} icon={ChevronRight} variant="default" onClick={() => setWeek(d.next_week)} />
          </div>
        </div> : null} />
      {q.isLoading ? <SkeletonRows rows={8} cols={8} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : d ? <>
        <div className="legend">
          <span><span className="swatch" style={{ background: "var(--ea-subtle)", border: "1px solid var(--ea-go)" }} />{tr("распореден")}</span>
          <span><span className="swatch" style={{ background: "var(--ea-subtle)", border: "1px solid var(--ea-stop)" }} />{tr("двојно резервиран")}{conflicts ? <strong className="tone-danger"> ({conflicts})</strong> : null}</span>
        </div>
        {(touch ? list : grid)(tr("Возила и машини"), d.vehicles)}
        {(touch ? list : grid)(tr("Работници"), d.workers)}
      </> : null}
    </Page>
  );
}

// ── leave timeline ─────────────────────────────────────────────────────────

/** One person's leaves in the period, in order: consecutive cells of the same leave are one period. */
function leavePeriods(cells: Data[]): { leave: number; category: string; label: string; range: string }[] {
  const out: { leave: number; category: string; label: string; range: string }[] = [];
  for (const c of cells) {
    if (c.category && !out.some((p) => p.leave === c.leave)) out.push({ leave: c.leave, category: String(c.category), label: c.category_label, range: c.range });
  }
  return out;
}

/** Which axis columns carry a label: every day would crowd a phone, so days show weekly (1, 8, 15 …), weeks every
 * fourth, months all; the current column always, its close neighbours then give way. */
function axisLabel(scale: string, i: number, current: number) {
  if (i === current) return true;
  if (current >= 0 && Math.abs(i - current) <= (scale === "year" ? 0 : 2)) return false;
  return scale === "year" || (scale === "quarter" ? i % 4 === 0 : i % 7 === 0);
}

/** The timeline on phones and tablets: a card per person with the period as one strip (a segment per column, the
 * leave's colour, weekends tinted, today ringed) and the leaves in words, each a link to its record. */
function LeaveList({ d }: { d: Data }) {
  const n = d.columns.length;
  const strip = { "--n": n } as React.CSSProperties;
  const current = d.columns.findIndex((c: Data) => c.is_current);
  return (
    <div className="lt-touch">
      <div className="lt-axis" style={strip} aria-hidden>
        {d.month_groups.length
          ? d.month_groups.map((g: Data, i: number) => <span key={i} style={{ gridColumn: `span ${g.span}` }}>{g.label}</span>)
          : d.columns.map((c: Data, i: number) => (
            <span key={i} className={c.is_current ? "is-today" : undefined}>{axisLabel(d.scale, i, current) ? c.label : ""}</span>
          ))}
      </div>
      <ol className="lt-list">
        {d.rows.map((r: Data) => {
          const periods = leavePeriods(r.cells);
          return (
            <li key={r.employee} className="lt-row">
              <span className="lt-name">{r.employee_name}</span>
              <span className="lt-strip" style={strip} aria-hidden>
                {r.cells.map((c: Data, i: number) => (
                  <i key={i} className={`${c.is_weekend ? "is-weekend" : ""}${d.columns[i]?.is_current ? " is-today" : ""}${c.category ? ` leave-${String(c.category).toLowerCase()}` : ""}`} />
                ))}
              </span>
              {periods.length ? (
                <ul className="lt-periods">
                  {periods.map((p) => (
                    <li key={p.leave}>
                      <Link to={`/hr/leaves/${p.leave}`} className="lt-p">
                        <span className={`swatch leave-${p.category.toLowerCase()}`} aria-hidden />
                        <span className="lt-p-l">{p.label}</span>
                        <span className="lt-p-r">{p.range}</span>
                        <ChevronRight className="lt-p-go" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <span className="lt-none">{tr("Без отсуство во периодот")}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const SCALES = [{ value: "month", label: tr("Месец") }, { value: "quarter", label: tr("Квартал") }, { value: "year", label: tr("Година") }, { value: "range", label: tr("Период") }];

export function LeaveTimeline() {
  const today = todayISO();
  const [scale, setScale] = useState("month");
  const [anchor, setAnchor] = useState(today);
  const [range, setRange] = useState({ from: "", to: "" });
  const [department, setDepartment] = useState<number | null>(null);
  const [everyone, setEveryone] = useState(false);
  const query = {
    scale: scale === "range" ? undefined : scale, anchor,
    from: scale === "range" ? range.from || undefined : undefined, to: scale === "range" ? range.to || undefined : undefined,
    department: department ?? undefined, all_employees: everyone ? 1 : undefined,
  };
  const q = useQuery({ queryKey: ["leave-timeline", query], queryFn: () => api.get<Data>("/hr/leaves/timeline/", query),
    enabled: scale !== "range" || Boolean(range.from && range.to), placeholderData: (p) => p });
  const d = q.data;
  // phones and tablets: a card per person instead of the day grid
  const touch = useMedia(TOUCH_LAYOUT);
  const move = (dir: 1 | -1) => {
    if (!d) return;
    if (d.scale === "range") setRange({ from: dir > 0 ? d.next_from : d.prev_from, to: dir > 0 ? d.next_to : d.prev_to });
    else setAnchor(dir > 0 ? d.next_anchor : d.prev_anchor);
  };
  return (
    <Page title={tr("Распоред на отсуства")} className="lt-page">
      <PageHeader title={tr("Распоред на отсуства")} subtitle={d?.period_label ?? tr("Кој е отсутен и кога")}
        actions={<LinkButton to="/hr/leaves/new" variant="primary">{tr("Ново отсуство")}</LinkButton>}
        controls={<>
          <div className="ea-field lt-scale"><span className="label">{tr("Приказ")}</span><Segmented label={tr("Приказ")} value={scale} onChange={setScale} options={SCALES} /></div>
          {scale === "range" ? <>
            <Field label={t.from} htmlFor="lt-from"><DateInput id="lt-from" value={range.from} onChange={(v) => setRange((r) => ({ ...r, from: v ?? "" }))} /></Field>
            <Field label={t.to} htmlFor="lt-to"><DateInput id="lt-to" value={range.to} onChange={(v) => setRange((r) => ({ ...r, to: v ?? "" }))} /></Field>
          </> : (
            <div className="ea-field lt-nav"><span className="label">{t.period}</span>
              <div className="row-tight">
                <IconButton label={tr("Претходен период")} icon={ChevronLeft} variant="default" disabled={!d} onClick={() => move(-1)} />
                <Button onClick={() => setAnchor(today)}>{t.today}</Button>
                <IconButton label={tr("Следен период")} icon={ChevronRight} variant="default" disabled={!d} onClick={() => move(1)} />
              </div>
            </div>
          )}
          <div className="min-field lt-dept">
            <Field label={tr("Оддел")} htmlFor="lt-dept">
              <RelatedSelect id="lt-dept" related={{ endpoint: `${API_BASE}/org/departments/` }} value={department} onChange={(v) => setDepartment(v)} placeholder={tr("Сите оддели")} />
            </Field>
          </div>
          <div className="ea-field justify-end lt-all">
            <Switch checked={everyone} onChange={setEveryone} label={tr("И вработените без отсуство")} />
          </div>
        </>} />
      {scale === "range" && !(range.from && range.to) ? <Panel><EmptyState title={tr("Изберете период")}>{tr("Најмногу 186 дена.")}</EmptyState></Panel> : null}
      {q.isLoading ? <SkeletonRows rows={8} cols={10} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : d ? <>
        <div className="legend">
          {d.legend.map((l: Data) => <span key={l.category}><span className={`swatch leave-${String(l.category).toLowerCase()}`} />{l.label}</span>)}
        </div>
        {!d.rows.length ? <Panel><EmptyState title={tr("Нема отсуства во периодот")} /></Panel> : touch ? (
          <Panel flush><LeaveList d={d} /></Panel>
        ) : (
          <Panel flush>
            <div className="table-responsive table-wrap">
              <table className="table ea-table timeline">
                <thead>
                  {d.month_groups.length ? <tr><th className="sticky-col" />{d.month_groups.map((g: Data, i: number) => <th key={i} colSpan={g.span} className="month-group">{g.label}</th>)}</tr> : null}
                  <tr><th className="sticky-col">{tr("Вработен")}</th>{d.columns.map((c: Data, i: number) => (
                    <th key={i} className={`${c.is_weekend ? "weekend" : ""}${c.is_current ? " today" : ""}`}>{c.label}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {d.rows.map((r: Data) => (
                    <tr key={r.employee}>
                      <th scope="row" className="sticky-col nowrap">{r.employee_name}</th>
                      {r.cells.map((c: Data, i: number) => (
                        <td key={i} className={`${c.is_weekend ? "weekend" : ""}${c.is_current ? " today" : ""}${c.category ? ` leave-${String(c.category).toLowerCase()}` : ""}`}
                          title={c.category ? `${c.category_label} ${c.range}` : undefined} />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </> : null}
    </Page>
  );
}
