/** HR tools: attendance for one day for everyone (v1 attendance_bulk), one employee's month, and the month's
 * attendance KPIs for everyone. */
import React, { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, Clock, Save } from "@/components/icons";

import { api, ApiError, API_BASE } from "@/api/client";
import { HBars, Kpi, Kpis } from "@/components/dashboard";
import { DateInput, DecimalInput, MonthInput, RelatedSelect } from "@/components/inputs";
import { Alert, Badge, Button, EmptyState, ErrorState, Field, IconButton, PageHeader, Panel, SkeletonRows, useConfirm, useToast } from "@/components/ui";
import { MONTHS, t } from "@/i18n/mk";
import { Page } from "@/layout/Page";
import { addDays, formatDate, formatMoney, formatNumber, num, todayISO, weekdayName } from "@/lib/format";
import { PHONE, TOUCH_LAYOUT, useMedia } from "@/lib/media";
import { tr } from "@/i18n";
import { attendanceRow, type Schedule } from "@/forms/attendance";

interface DayRow {
  employee: number;
  employee_name: string;
  check_in: string | null;
  check_out: string | null;
  meal_amount: string | null;
  is_missing: boolean;
  missing_reason: string;
  project: number | null;
  from_leave: boolean;
  disciplinary_actions: { value: string; label: string }[];
  disciplinary_action?: string;
  default_check_in: string;
  default_check_out: string;
  meal_included: boolean;
  meal_price: string;
}

const REASONS: [string, string][] = [
  ["PAID_LEAVE", tr("Платено отсуство")], ["SICK_LEAVE", tr("Боледување")], ["MATERNITY_LEAVE", tr("Породилно")],
  ["FUNERAL_LEAVE", tr("Погреб")], ["UNPAID_LEAVE", tr("Неплатено")], ["UNANNOUNCED", tr("Неоправдано")],
];

/** Without a department: 08:00–16:00 (reference Department.normal_start_time / normal_end_time). */
const DEFAULT_IN = "08:00";
const DEFAULT_OUT = "16:00";

function SaveBar({ dirty, saving, onSave, children, className }: { dirty: boolean; saving: boolean; onSave: () => void; children?: React.ReactNode; className?: string }) {
  return (
    <div className={`save-bar${className ? ` ${className}` : ""}`} style={{ margin: 0, borderRadius: "0 0 var(--ea-r-card) var(--ea-r-card)" }}>
      {dirty ? <span className="dirty">{t.unsaved}</span> : <span className="xs muted">{tr("Сите промени се зачувани")}</span>}
      {children}
      <span className="spacer" />
      <Button variant="primary" icon={Save} busy={saving} disabled={!dirty} onClick={onSave}>{t.save}</Button>
    </div>
  );
}

export function AttendanceDay() {
  const [date, setDate] = useState(todayISO());
  const [rows, setRows] = useState<DayRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useQuery({
    queryKey: ["attendance-day", date],
    queryFn: () => api.get<{ rows: DayRow[] }>("/hr/attendance/day/", { date }),
  });
  useEffect(() => { if (q.data) { setRows(q.data.rows); setDirty(false); } }, [q.data]);
  const update = (i: number, patch: Partial<DayRow>) => { setRows((list) => list.map((r, j) => (j === i ? attendanceRow(r, patch, r) : r))); setDirty(true); };
  // each employee's department hours (07:00 or 08:00 – 16:00)
  const fillDefaults = () => {
    setRows((list) => list.map((r) => (r.from_leave || r.is_missing || r.check_in || r.check_out ? r
      : attendanceRow(r, { check_in: r.default_check_in || DEFAULT_IN, check_out: r.default_check_out || DEFAULT_OUT }, r))));
    setDirty(true);
  };
  const changeDate = async (next: string) => {
    if (next === date) return;
    if (dirty && !(await confirm({ title: t.leaveTitle, text: t.leaveText, confirmLabel: t.leave, danger: true }))) return;
    setDate(next);
  };
  const go = (days: number) => void changeDate(addDays(date, days));

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const payload = rows.filter((r) => !r.from_leave).map((r) => ({
        employee: r.employee, check_in: r.is_missing ? null : r.check_in || null, check_out: r.is_missing ? null : r.check_out || null,
        is_missing: r.is_missing, missing_reason: r.is_missing ? r.missing_reason || null : null,
        meal_amount: r.meal_amount || null, project: r.project, disciplinary_action: r.disciplinary_action || null,
      }));
      const res = await api.post<{ saved: number; deleted: number; skipped_leave: number }>("/hr/attendance/day/", { date, rows: payload });
      toast(tr("Присуството за {0} е зачувано", formatDate(date)), "success", { description: tr("{0} зачувани · {1} отстранети", res.saved, res.deleted) });
      setDirty(false);
      void q.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const present = rows.filter((r) => !r.is_missing && !r.from_leave && (r.check_in || r.check_out)).length;
  const absent = rows.filter((r) => r.is_missing).length;
  const leave = rows.filter((r) => r.from_leave).length;
  const empty = rows.length - present - absent - leave;
  const weekday = weekdayName(new Date(`${date}T12:00:00`));
  // phones and tablets: a list of employees with touch-size fields instead of the 8-column table
  const touch = useMedia(TOUCH_LAYOUT);
  const phone = useMedia(PHONE);

  return (
    <Page title={tr("Присуство по ден")}>
      {dialog}
      <PageHeader title={tr("Присуство по ден")} subtitle={`${weekday}, ${formatDate(date)}`}
        controls={<div className="ea-field am-date"><span className="label">{t.date}</span>
          <div className="row-tight">
            <IconButton label={tr("Претходен ден")} icon={ChevronLeft} variant="default" onClick={() => go(-1)} />
            <DateInput className="w-date" aria-label={t.date} value={date} onChange={(v) => { if (v) void changeDate(v); }} />
            <IconButton label={tr("Следен ден")} icon={ChevronRight} variant="default" onClick={() => go(1)} />
            <Button onClick={() => void changeDate(todayISO())}>{t.today}</Button>
          </div>
        </div>} />
      <div className="am-figs"><Kpis>
        <Kpi label={tr("Присутни")} value={formatNumber(present, 0)} />
        <Kpi label={tr("Отсутни")} value={formatNumber(absent, 0)} tone={rows.some((r) => r.is_missing && r.missing_reason === "UNANNOUNCED") ? "alarm" : undefined} />
        <Kpi label={tr("На отсуство (одобрено)")} value={formatNumber(leave, 0)} />
        <Kpi label={tr("Без внес")} value={formatNumber(empty, 0)} tone={empty ? "attention" : undefined} />
      </Kpis></div>
      {error ? <Alert tone="danger" title={tr("Присуството не е зачувано")}>{error}</Alert> : null}
      <Panel flush title={tr("Вработени")} sub={tr("Вработените на одобрено отсуство се пополнуваат автоматски")}
        actions={<div className="am-tools"><Button size={touch ? undefined : "sm"} icon={Clock} disabled={!empty} onClick={fillDefaults}>{tr("Стандардни часови за")}{" "}{empty}{" "}{tr("без внес")}</Button></div>}>
        {q.isLoading ? <SkeletonRows rows={10} cols={touch ? 2 : 6} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !rows.length ? (
          <EmptyState title={tr("Нема активни вработени")} />
        ) : touch ? (
          <DayPeopleList key={date} rows={rows} update={update} phone={phone} />
        ) : (
          <div className="table-responsive table-wrap" style={{ maxHeight: "calc(100vh - 420px)" }}>
            <table className="table ea-table compact">
              <thead>
                <tr><th className="sticky-col">{tr("Вработен")}</th><th>{tr("Доаѓање")}</th><th>{tr("Заминување")}</th><th>{tr("Отсутен")}</th><th>{tr("Причина")}</th><th>{tr("Мерка")}</th><th>{tr("Проект")}</th><th className="num">{tr("Оброк")}</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.employee} className={r.from_leave ? "on-leave" : undefined}>
                    <td className="sticky-col nowrap">{r.employee_name}{r.from_leave ? <div className="xs muted">{tr("на отсуство")}</div> : null}</td>
                    <td><input type="time" className="form-control sm" disabled={r.from_leave || r.is_missing} value={r.check_in?.slice(0, 5) ?? ""}
                      onChange={(e) => update(i, { check_in: e.target.value })} aria-label={tr("{0}: доаѓање", r.employee_name)} /></td>
                    <td><input type="time" className="form-control sm" disabled={r.from_leave || r.is_missing} value={r.check_out?.slice(0, 5) ?? ""}
                      onChange={(e) => update(i, { check_out: e.target.value })} aria-label={tr("{0}: заминување", r.employee_name)} /></td>
                    <td className="center-text"><input type="checkbox" disabled={r.from_leave} checked={r.is_missing}
                      onChange={(e) => update(i, { is_missing: e.target.checked })} aria-label={tr("{0}: отсутен", r.employee_name)} /></td>
                    <td>
                      <select className="form-control sm" disabled={r.from_leave || !r.is_missing} value={r.missing_reason}
                        onChange={(e) => update(i, { missing_reason: e.target.value })} aria-label={tr("{0}: причина", r.employee_name)}>
                        <option value="">{t.none}</option>
                        {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </td>
                    <td>
                      {r.is_missing && r.missing_reason === "UNANNOUNCED" ? (
                        <select className="form-control sm" value={r.disciplinary_action ?? ""} aria-label={tr("{0}: дисциплинска мерка", r.employee_name)}
                          onChange={(e) => update(i, { disciplinary_action: e.target.value })}>
                          <option value="">{t.none}</option>
                          {r.disciplinary_actions.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                        </select>
                      ) : null}
                    </td>
                    <td className="min-field">
                      <RelatedSelect related={{ endpoint: `${API_BASE}/projects/projects/` }} value={r.project}
                        disabled={r.from_leave || r.is_missing} onChange={(v) => update(i, { project: v })} />
                    </td>
                    <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} disabled={r.from_leave || r.is_missing}
                      value={r.meal_amount ?? ""} onChange={(e) => update(i, { meal_amount: e.target.value })} aria-label={tr("{0}: оброк", r.employee_name)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} className={touch ? "am-save" : undefined} />
      </Panel>
    </Page>
  );
}

interface MonthDay {
  date: string;
  day_name: string;
  is_working_day: boolean;
  is_holiday: boolean;
  check_in: string | null;
  check_out: string | null;
  is_missing: boolean;
  missing_reason: string;
  meal_amount: string | null;
  project: number | null;
  from_leave: boolean;
}

function monthValue(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** "08:00" → minutes after midnight; null when not a time. */
function minutesOf(time: string | null): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Worked time between arrival and departure: "8 ч", "7 ч 30 мин"; empty when either is missing. */
function workedTime(d: { check_in: string | null; check_out: string | null }): string {
  const a = minutesOf(d.check_in);
  const b = minutesOf(d.check_out);
  if (a === null || b === null || b <= a) return "";
  const h = Math.floor((b - a) / 60);
  const m = (b - a) % 60;
  return m ? tr("{0} ч {1} мин", h, m) : tr("{0} ч", h);
}

const reasonLabel = (code: string) => REASONS.find(([v]) => v === code)?.[1] ?? "";

/** The fields one attendance entry has, by day (one employee's month) or by employee (one day). */
interface Entry {
  check_in: string | null;
  check_out: string | null;
  is_missing: boolean;
  missing_reason: string;
  meal_amount: string | null;
  project: number | null;
  from_leave: boolean;
  disciplinary_action?: string;
  disciplinary_actions?: { value: string; label: string }[];
}

/** One attendance entry on phones and tablets (html.touch-page): a head line with the day or the person, the entry's state
 * in words, and the fields at touch size. Phones open an entry to edit it; tablets show the fields of every entry that
 * can be edited. Approved leave stays one line, read-only. */
function EntryItem({ row, index, editId, label, lead, name, tags, off, offText, today, collapsible, open, onToggle, update }: {
  row: Entry; index: number; editId: string;
  /** What the entry is, for screen readers ("01.12.2026", "Марко Петровски"). */
  label: string;
  /** The calendar numeral of a day; none for a person. */
  lead?: ReactNode;
  name: ReactNode;
  tags?: ReactNode;
  /** A day off: on the grey band, its words in place of "Без внес". */
  off?: boolean;
  offText?: string;
  today?: boolean;
  collapsible: boolean; open: boolean; onToggle: () => void;
  update: (i: number, patch: Partial<Entry>) => void;
}) {
  const present = !row.is_missing && Boolean(row.check_in || row.check_out);
  const state = row.from_leave ? "leave" : row.is_missing ? "absent" : present ? "present" : off ? "off" : "empty";
  const editable = !row.from_leave;
  const showEdit = editable && (!collapsible || open);
  const span = row.check_in || row.check_out ? `${row.check_in?.slice(0, 5) || "…"} – ${row.check_out?.slice(0, 5) || "…"}` : "";
  const worked = workedTime(row);
  const summary = state === "present" ? (showEdit && collapsible ? worked : [span, worked].filter(Boolean).join(" · "))
    : state === "absent" ? (showEdit ? "" : reasonLabel(row.missing_reason)) : state === "leave" ? reasonLabel(row.missing_reason)
    : state === "off" ? offText ?? "" : "";
  const chip = state === "empty" ? <Badge tone="caution">{tr("Без внес")}</Badge>
    : state === "absent" ? <Badge tone={row.missing_reason === "UNANNOUNCED" ? "stop" : "neutral"}>{tr("Отсутен")}</Badge>
    : state === "leave" ? <Badge tone="info">{tr("На отсуство")}</Badge> : null;
  // an unannounced absence takes a disciplinary step where the screen offers one (the day sheet)
  const measure = row.is_missing && row.missing_reason === "UNANNOUNCED" && row.disciplinary_actions;
  const headBody = (
    <>
      {lead !== undefined ? <span className="am-num" aria-hidden>{lead}</span> : null}
      <span className="am-title">
        <span className="am-dname">{name}{tags}{today ? <span className="am-tag is-today">{t.today}</span> : null}</span>
        {summary ? <span className="am-sum">{summary}</span> : null}
      </span>
      {chip ? <span className="am-state">{chip}</span> : null}
      {collapsible && editable ? <ChevronDown className="am-chev" aria-hidden /> : null}
    </>
  );
  return (
    <li className={`am-day is-${state}${off ? " is-off" : ""}${today ? " is-today" : ""}${showEdit ? " is-open" : ""}`}>
      {collapsible && editable ? (
        <button type="button" className="am-head" aria-expanded={open} aria-controls={editId} onClick={onToggle}>{headBody}</button>
      ) : <div className="am-head">{headBody}</div>}
      {showEdit ? (
        <div className={`am-edit${row.is_missing ? " is-absent" : ""}${measure ? " has-measure" : ""}`} id={editId} role="group" aria-label={label}>
          <div className="am-f am-seg-f">
            <span className="am-l" id={`${editId}-s`}>{tr("Присуство")}</span>
            <div className="am-seg" role="group" aria-labelledby={`${editId}-s`}>
              <button type="button" aria-pressed={!row.is_missing} onClick={() => { if (row.is_missing) update(index, { is_missing: false }); }}>{tr("Присутен")}</button>
              <button type="button" aria-pressed={row.is_missing} onClick={() => { if (!row.is_missing) update(index, { is_missing: true }); }}>{tr("Отсутен")}</button>
            </div>
          </div>
          {row.is_missing ? (
            <>
              <label className="am-f am-reason">
                <span className="am-l">{tr("Причина")}</span>
                <select className="form-control" value={row.missing_reason} onChange={(e) => update(index, { missing_reason: e.target.value })}>
                  <option value="">{t.none}</option>
                  {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              {measure ? (
                <label className="am-f am-measure">
                  <span className="am-l">{tr("Мерка")}</span>
                  <select className="form-control" value={row.disciplinary_action ?? ""} onChange={(e) => update(index, { disciplinary_action: e.target.value })}>
                    <option value="">{t.none}</option>
                    {measure.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                  </select>
                </label>
              ) : null}
            </>
          ) : (
            <>
              <label className="am-f am-in">
                <span className="am-l">{tr("Доаѓање")}</span>
                <input type="time" className="form-control am-time" value={row.check_in?.slice(0, 5) ?? ""}
                  onChange={(e) => update(index, { check_in: e.target.value })} />
              </label>
              <label className="am-f am-out">
                <span className="am-l">{tr("Заминување")}</span>
                <input type="time" className="form-control am-time" value={row.check_out?.slice(0, 5) ?? ""}
                  onChange={(e) => update(index, { check_out: e.target.value })} />
              </label>
              <div className="am-f am-proj">
                <label className="am-l" htmlFor={`${editId}-p`}>{tr("Проект")}</label>
                <RelatedSelect id={`${editId}-p`} related={{ endpoint: `${API_BASE}/projects/projects/` }} value={row.project}
                  onChange={(v) => update(index, { project: v })} />
              </div>
              <label className="am-f am-meal">
                <span className="am-l">{tr("Оброк")}</span>
                <DecimalInput value={row.meal_amount} unit="MKD" onChange={(v) => update(index, { meal_amount: v })} />
              </label>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** Which entries a phone has opened (by key). */
function useOpened() {
  const [opened, setOpened] = useState<Set<string | number>>(() => new Set());
  const toggle = (key: string | number) => setOpened((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  return [opened, toggle] as const;
}

/** The month as a list of days (phones and tablets): the date as a calendar numeral; days off on the grey band, one
 * line until opened, so the working month reads at a glance. */
function MonthDayList({ days, update, phone }: { days: MonthDay[]; update: (i: number, patch: Partial<MonthDay>) => void; phone: boolean }) {
  const [opened, toggle] = useOpened();
  const today = todayISO();
  return (
    <ol className="am-days is-month">
      {days.map((d, i) => {
        const off = !d.is_working_day || d.is_holiday;
        // a day off with a record opens like a working day: its entry is shown, not hidden behind a tap
        const collapsible = phone || (off && !d.is_missing && !d.check_in && !d.check_out);
        const label = formatDate(d.date);
        return <EntryItem key={d.date} row={d} index={i} editId={`am-edit-${d.date}`} label={label} lead={Number(d.date.slice(8, 10))}
          name={<><span className="sr-only">{label}, </span>{d.day_name}</>}
          tags={d.is_holiday && (d.is_missing || d.check_in || d.check_out || d.from_leave) ? <span className="am-tag">{tr("Празник")}</span> : null}
          off={off} offText={d.is_holiday ? tr("Празник") : tr("Неработен ден")} today={d.date === today}
          collapsible={collapsible} open={opened.has(d.date)} onToggle={() => toggle(d.date)} update={update} />;
      })}
    </ol>
  );
}

/** The day as a list of employees (phones and tablets). */
function DayPeopleList({ rows, update, phone }: { rows: DayRow[]; update: (i: number, patch: Partial<DayRow>) => void; phone: boolean }) {
  const [opened, toggle] = useOpened();
  return (
    <ol className="am-days is-people">
      {rows.map((r, i) => (
        <EntryItem key={r.employee} row={r} index={i} editId={`ad-edit-${r.employee}`} label={r.employee_name} name={r.employee_name}
          collapsible={phone} open={opened.has(r.employee)} onToggle={() => toggle(r.employee)} update={update} />
      ))}
    </ol>
  );
}

export function AttendanceMonth() {
  const now = new Date();
  const [employee, setEmployee] = useState<number | null>(null);
  const [ym, setYm] = useState(monthValue(now.getFullYear(), now.getMonth() + 1));
  const [year, month] = ym.split("-").map(Number);
  const [days, setDays] = useState<MonthDay[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const guard = async () => !dirty || confirm({ title: t.leaveTitle, text: t.leaveText, confirmLabel: t.leave, danger: true });
  const q = useQuery({
    queryKey: ["attendance-month", employee, year, month],
    queryFn: () => api.get<{ days: MonthDay[] } & Schedule>("/hr/attendance/month/", { employee, year, month }),
    enabled: employee !== null && Boolean(year && month),
  });
  useEffect(() => { if (q.data) { setDays(q.data.days); setDirty(false); } }, [q.data]);
  const schedule = q.data;
  const [meal, setMeal] = useState("");
  useEffect(() => { if (q.data) setMeal(num(q.data.meal_price) > 0 ? num(q.data.meal_price).toFixed(2) : ""); }, [q.data]);
  const update = (i: number, patch: Partial<MonthDay>) => { setDays((list) => list.map((d, j) => (j === i ? attendanceRow(d, patch, schedule) : d))); setDirty(true); };
  // the department's hours on every working day without a record (reference "apply to all")
  const fillWorkdays = () => {
    setDays((list) => list.map((d) => (!d.is_working_day || d.is_holiday || d.from_leave || d.is_missing || d.check_in || d.check_out ? d
      : attendanceRow(d, { check_in: schedule?.default_check_in || DEFAULT_IN, check_out: schedule?.default_check_out || DEFAULT_OUT }, schedule))));
    setDirty(true);
  };
  // one meal amount on every day with attendance (reference "apply meal to all")
  const withAttendance = days.filter((d) => !d.from_leave && !d.is_missing && (d.check_in || d.check_out)).length;
  const applyMeal = () => {
    const amount = num(meal);
    if (!(amount >= 0) || meal.trim() === "") return;
    setDays((list) => list.map((d) => (!d.from_leave && !d.is_missing && (d.check_in || d.check_out) ? { ...d, meal_amount: amount.toFixed(2) } : d)));
    setDirty(true);
    toast(tr("Оброк од {0} MKD применет на {1} дена", formatMoney(amount), withAttendance), "success");
  };
  const shift = async (delta: number) => {
    if (!(await guard())) return;
    const idx = year * 12 + month - 1 + delta;
    setYm(monthValue(Math.floor(idx / 12), (idx % 12) + 1));
  };
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const payload = days.filter((d) => !d.from_leave).map((d) => ({
        date: d.date, check_in: d.is_missing ? null : d.check_in || null, check_out: d.is_missing ? null : d.check_out || null,
        is_missing: d.is_missing, missing_reason: d.is_missing ? d.missing_reason || null : null,
        meal_amount: d.meal_amount || null, project: d.project,
      }));
      const res = await api.post<{ saved: number; deleted: number }>("/hr/attendance/month/", { employee, year, month, days: payload });
      toast(tr("Присуството за {0} е зачувано", MONTHS[month - 1].toLowerCase()), "success", { description: tr("{0} дена", res.saved) });
      setDirty(false);
      void q.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };
  const worked = days.filter((d) => !d.is_missing && (d.check_in || d.check_out)).length;
  const workdays = days.filter((d) => d.is_working_day && !d.is_holiday).length;
  const missing = days.filter((d) => d.is_missing).length;
  const unfilled = days.filter((d) => d.is_working_day && !d.is_holiday && !d.from_leave && !d.is_missing && !d.check_in && !d.check_out).length;
  // phones and tablets: a list of days with touch-size fields instead of the 8-column table
  const touch = useMedia(TOUCH_LAYOUT);
  const phone = useMedia(PHONE);
  return (
    <Page title={tr("Присуство по месец")}>
      {dialog}
      <PageHeader title={tr("Присуство по месец")} subtitle={tr("Целиот месец за еден вработен")}
        controls={<>
          <div className="min-field-lg am-emp">
            <Field label={tr("Вработен")} htmlFor="am-emp">
              <RelatedSelect id="am-emp" related={{ endpoint: `${API_BASE}/people/employees/` }} value={employee} onChange={async (v) => { if (await guard()) setEmployee(v); }} placeholder={tr("Изберете вработен")} />
            </Field>
          </div>
          <Field label={t.month} htmlFor="am-month" className="am-month">
            <div className="row-tight">
              <IconButton label={tr("Претходен месец")} icon={ChevronLeft} variant="default" onClick={() => void shift(-1)} />
              <MonthInput id="am-month" label={t.month} value={ym} onChange={async (v) => { if (await guard()) setYm(v); }} />
              <IconButton label={tr("Следен месец")} icon={ChevronRight} variant="default" onClick={() => void shift(1)} />
            </div>
          </Field>
        </>} />
      {error ? <Alert tone="danger" title={tr("Присуството не е зачувано")}>{error}</Alert> : null}
      {employee === null ? (
        <Panel><EmptyState title={tr("Изберете вработен")}>{tr("Ќе се прикаже секој ден од месецот за внес или поправка.")}</EmptyState></Panel>
      ) : (
        <>
          <div className="am-figs"><Kpis>
            <Kpi label={tr("Работни денови")} value={formatNumber(workdays, 0)} sub={touch ? undefined : `${MONTHS[month - 1]} ${year}`} />
            <Kpi label={tr("Одработени")} value={formatNumber(worked, 0)} />
            <Kpi label={tr("Отсуства")} value={formatNumber(missing, 0)} />
            <Kpi label={tr("Без внес")} value={formatNumber(unfilled, 0)} tone={unfilled ? "attention" : undefined} />
          </Kpis></div>
          <Panel flush title={`${MONTHS[month - 1]} ${year}`}
            actions={<div className="am-tools">
              <Button size={touch ? undefined : "sm"} icon={Clock} disabled={!unfilled} onClick={fillWorkdays}>
                {tr("Стандардни часови")}{" "}{schedule?.default_check_in || DEFAULT_IN}–{schedule?.default_check_out || DEFAULT_OUT}{" "}{tr("за")}{" "}{unfilled}{" "}{tr("работни дена")}
              </Button>
              <span className="am-meal-tool">
                <input className={`form-control num${touch ? "" : " sm"}`} inputMode="decimal" style={touch ? undefined : { width: 90 }} value={meal}
                  onChange={(e) => setMeal(e.target.value.replace(",", "."))} aria-label={tr("Износ за оброк")} placeholder={tr("Оброк")} />
                <Button size={touch ? undefined : "sm"} disabled={!withAttendance || meal.trim() === ""} onClick={applyMeal}>{tr("Оброк на сите денови со евиденција")}</Button>
              </span>
            </div>}>
            {q.isLoading ? <SkeletonRows rows={10} cols={touch ? 2 : 6} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : touch ? (
              <MonthDayList key={`${employee}-${ym}`} days={days} update={update} phone={phone} />
            ) : (
              <div className="table-responsive table-wrap" style={{ maxHeight: "calc(100vh - 420px)" }}>
                <table className="table ea-table compact">
                  <thead><tr><th>{tr("Датум")}</th><th>{tr("Ден")}</th><th>{tr("Доаѓање")}</th><th>{tr("Заминување")}</th><th>{tr("Отсутен")}</th><th>{tr("Причина")}</th><th>{tr("Проект")}</th><th className="num">{tr("Оброк")}</th></tr></thead>
                  <tbody>
                    {days.map((d, i) => {
                      const off = !d.is_working_day || d.is_holiday;
                      return (
                        <tr key={d.date} className={[off ? "off-day" : "", d.from_leave ? "on-leave" : ""].join(" ").trim() || undefined}>
                          <td className="nowrap num">{formatDate(d.date)}</td>
                          <td className="small">{d.day_name}{d.is_holiday ? <span className="tone-warning">{" "}{tr("· празник")}</span> : null}{d.from_leave ? <span className="muted">{" "}{tr("· отсуство")}</span> : null}</td>
                          <td><input type="time" className="form-control sm" disabled={d.from_leave || d.is_missing} value={d.check_in?.slice(0, 5) ?? ""}
                            onChange={(e) => update(i, { check_in: e.target.value })} aria-label={tr("{0}: доаѓање", formatDate(d.date))} /></td>
                          <td><input type="time" className="form-control sm" disabled={d.from_leave || d.is_missing} value={d.check_out?.slice(0, 5) ?? ""}
                            onChange={(e) => update(i, { check_out: e.target.value })} aria-label={tr("{0}: заминување", formatDate(d.date))} /></td>
                          <td className="center-text"><input type="checkbox" disabled={d.from_leave} checked={d.is_missing}
                            onChange={(e) => update(i, { is_missing: e.target.checked })} aria-label={tr("{0}: отсутен", formatDate(d.date))} /></td>
                          <td>
                            <select className="form-control sm" disabled={d.from_leave || !d.is_missing} value={d.missing_reason}
                              onChange={(e) => update(i, { missing_reason: e.target.value })} aria-label={tr("{0}: причина", formatDate(d.date))}>
                              <option value="">{t.none}</option>
                              {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                            </select>
                          </td>
                          <td className="min-field">
                            <RelatedSelect related={{ endpoint: `${API_BASE}/projects/projects/` }} value={d.project}
                              disabled={d.from_leave || d.is_missing} onChange={(v) => update(i, { project: v })} />
                          </td>
                          <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} disabled={d.from_leave || d.is_missing}
                            value={d.meal_amount ?? ""} onChange={(e) => update(i, { meal_amount: e.target.value })} aria-label={tr("{0}: оброк", formatDate(d.date))} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} className={touch ? "am-save" : undefined} />
          </Panel>
        </>
      )}
    </Page>
  );
}

interface KpiRow {
  employee: number;
  employee_name: string;
  expected_working_days: number;
  actual_working_days: number;
  attendance_percentage: string;
  missing_days: number;
  total_overtime_hours: string;
  approved_overtime_hours: string;
  total_late_hours: string;
  total_early_leave_hours: string;
}

const KPI_COLS: [keyof KpiRow, string][] = [
  ["expected_working_days", tr("Работни дена")], ["actual_working_days", tr("Одработени")], ["attendance_percentage", tr("Присуство")],
  ["missing_days", tr("Отсуства")], ["total_overtime_hours", tr("Прекувремено (ч)")], ["approved_overtime_hours", tr("Одобрено (ч)")],
  ["total_late_hours", tr("Доцнење (ч)")], ["total_early_leave_hours", tr("Порано заминување (ч)")],
];

const BANDS: [string, (p: number) => boolean][] = [
  [tr("100% и повеќе"), (p) => p >= 100], ["95–99%", (p) => p >= 95 && p < 100], ["90–94%", (p) => p >= 90 && p < 95],
  ["80–89%", (p) => p >= 80 && p < 90], [tr("Под 80%"), (p) => p < 80],
];

/** Live KPIs of a month for everyone (v1 KPI dashboard): sortable, low attendance marked, store a row. */
export function KpiMonth() {
  const now = new Date();
  const [ym, setYm] = useState(monthValue(now.getFullYear(), now.getMonth() + 1));
  const [year, month] = ym.split("-").map(Number);
  const [department, setDepartment] = useState<number | null>(null);
  const [sort, setSort] = useState<{ key: keyof KpiRow; desc: boolean }>({ key: "employee_name", desc: false });
  const [storing, setStoring] = useState<number | null>(null);
  const toast = useToast();
  const q = useQuery({
    queryKey: ["kpi-month", year, month, department],
    queryFn: () => api.get<{ rows: KpiRow[] }>("/hr/kpi/month/", { year, month, department }),
    placeholderData: (prev) => prev,
  });
  const rows = useMemo(() => [...(q.data?.rows ?? [])].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key];
    const cmp = typeof x === "string" && isNaN(Number(x)) ? String(x).localeCompare(String(y), "mk") : Number(x) - Number(y);
    return sort.desc ? -cmp : cmp;
  }), [q.data, sort]);
  const avg = (key: keyof KpiRow) => (rows.length ? rows.reduce((s, r) => s + Number(r[key]), 0) / rows.length : 0);
  const sum = (key: keyof KpiRow) => rows.reduce((s, r) => s + Number(r[key]), 0);
  const header = (key: keyof KpiRow, label: string, isNum = true) => (
    <th className={`sortable ${isNum ? "num" : ""}`} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"} tabIndex={0}
      onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : isNum }))}
      onKeyDown={(e) => { if (e.key === "Enter") setSort((s) => ({ key, desc: s.key === key ? !s.desc : isNum })); }}>
      {label}{sort.key === key ? (sort.desc ? " ↓" : " ↑") : ""}
    </th>
  );
  const store = async (employee: number, name: string) => {
    setStoring(employee);
    try {
      await api.post("/hr/kpi/calculate/", { employee, year, month });
      toast(tr("Показателите за {0} се зачувани", name), "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    } finally {
      setStoring(null);
    }
  };
  const low = rows.filter((r) => num(r.attendance_percentage) < 90);
  return (
    <Page title={tr("Показатели по месец")}>
      <PageHeader title={tr("Показатели по месец")} subtitle={tr("Пресметано од присуството во живо; „Зачувај“ го запишува месецот во показателите")}
        controls={<>
          <Field label={t.month} htmlFor="kpi-month"><MonthInput id="kpi-month" label={t.month} value={ym} onChange={setYm} /></Field>
          <div style={{ minWidth: 220 }}>
            <Field label={tr("Оддел")} htmlFor="kpi-dept">
              <RelatedSelect id="kpi-dept" related={{ endpoint: `${API_BASE}/org/departments/` }} value={department} onChange={(v) => setDepartment(v)} placeholder={tr("Сите оддели")} />
            </Field>
          </div>
        </>} />
      {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {rows.length ? (
        <>
          <Kpis>
            <Kpi label={tr("Просечно присуство")} value={formatNumber(avg("attendance_percentage"), 1)} unit="%" sub={tr("{0} вработени", rows.length)} />
            <Kpi label={tr("Под 90% присуство")} value={formatNumber(low.length, 0)} tone={low.length ? "attention" : undefined} />
            <Kpi label={tr("Прекувремено")} value={formatNumber(sum("total_overtime_hours"), 0)} unit={tr("ч")} sub={tr("одобрено {0} ч", formatNumber(sum("approved_overtime_hours"), 0))} />
            <Kpi label={tr("Доцнење")} value={formatNumber(sum("total_late_hours"), 0)} unit={tr("ч")} />
          </Kpis>
          <Panel title={tr("Распределба на присуството")} sub={tr("Број на вработени по процент на присуство")}>
            <HBars unit="number" rows={BANDS.map(([label, test]) => ({ key: label, label, value: rows.filter((r) => test(num(r.attendance_percentage))).length,
              over: label === tr("Под 80%") }))} />
          </Panel>
        </>
      ) : null}
      <Panel flush title={tr("Вработени")}>
        {q.isLoading ? <SkeletonRows rows={10} cols={7} /> : !rows.length ? <EmptyState title={tr("Нема активни вработени")} /> : (
          <div className="table-responsive table-wrap" style={{ maxHeight: "calc(100vh - 300px)" }}>
            <table className="table ea-table">
              <thead>
                <tr>{header("employee_name", tr("Вработен"), false)}{KPI_COLS.map(([k, label]) => <React.Fragment key={k}>{header(k, label)}</React.Fragment>)}<th /></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employee}>
                    <td><Link to={`/people/employees/${r.employee}`}>{r.employee_name}</Link></td>
                    {KPI_COLS.map(([k]) => (
                      <td key={k} className={`num${k === "attendance_percentage" && num(r[k]) < 90 ? " tone-danger strong" : ""}`}>
                        {k === "attendance_percentage" ? `${formatNumber(r[k], 1)} %` : formatNumber(r[k], k.endsWith("days") ? 0 : 2)}
                      </td>
                    ))}
                    <td className="right"><Button size="sm" busy={storing === r.employee} onClick={() => void store(r.employee, r.employee_name)}
                      title={tr("Пресметај и зачувај го месецот")}>{tr("Зачувај")}</Button></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>{tr("Вкупно / просек (")}{rows.length})</td>
                  {KPI_COLS.map(([k]) => (
                    <td key={k} className="num">{k === "attendance_percentage" ? `${formatNumber(avg(k), 1)} %` : formatNumber(sum(k), k.endsWith("days") ? 0 : 2)}</td>
                  ))}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Panel>
    </Page>
  );
}
