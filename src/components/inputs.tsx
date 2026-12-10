/** Inputs chosen by field metadata type, plus the related-record and file pickers. Dates show and accept
 * dd.mm.yyyy and are picked on EACore's own calendar (never the browser's date picker); amounts are right-aligned and formatted on leaving the field
 * (branding_rules/03 "Fields", 07 §5). */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Calendar, ChevronLeft, ChevronRight, FileText, Paperclip, Upload, X } from "@/components/icons";

import { api, type Query } from "@/api/client";
import type { FieldMeta, Page, RelatedRef, Row } from "@/api/types";
import { MONTHS, t } from "@/i18n/mk";
import { formatNumber, isoLocal } from "@/lib/format";

import { Switch } from "./ui";
import { tr } from "@/i18n";

// ── dates: dd.mm.yyyy ─────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

/** "14.10.2026" / "14102026" / "2026-10-14" (and "… 14:30" with time) → ISO; null when incomplete or invalid. */
export function parseDate(text: string, withTime = false): string | null {
  const s = text.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  let y: number, mo: number, d: number, hh = 0, mm = 0;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; hh = +(m[4] ?? 0); mm = +(m[5] ?? 0); }
  else {
    m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(s);
    if (!m) return null;
    d = +m[1]; mo = +m[2]; y = +m[3]; hh = +(m[4] ?? 0); mm = +(m[5] ?? 0);
  }
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || hh > 23 || mm > 59) return null;
  const iso = `${y}-${pad(mo)}-${pad(d)}`;
  return withTime ? `${iso}T${pad(hh)}:${pad(mm)}` : iso;
}

/** ISO → "14.10.2026" (or "14.10.2026 14:30"). */
export function showDate(value: unknown, withTime = false): string {
  if (!value) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(value));
  if (!m) return String(value);
  const date = `${m[3]}.${m[2]}.${m[1]}`;
  return withTime ? `${date} ${m[4] ?? "00"}:${m[5] ?? "00"}` : date;
}

/** Typing digits only: the dots (and the space before the time) are put in for you. */
function autoFormat(raw: string, withTime: boolean): string {
  if (/[-/]/.test(raw)) return raw;
  const digits = raw.replace(/\D/g, "").slice(0, withTime ? 12 : 8);
  let out = digits.slice(0, 2);
  if (digits.length > 2) out += `.${digits.slice(2, 4)}`;
  if (digits.length > 4) out += `.${digits.slice(4, 8)}`;
  if (withTime && digits.length > 8) out += ` ${digits.slice(8, 10)}`;
  if (withTime && digits.length > 10) out += `:${digits.slice(10, 12)}`;
  return out;
}

export function DateInput({ value, onChange, id, invalid, disabled, withTime, className, ...rest }: {
  value: unknown; onChange: (iso: string | null) => void; id?: string; invalid?: boolean; disabled?: boolean; withTime?: boolean;
  className?: string; "aria-label"?: string; "aria-describedby"?: string; name?: string;
}) {
  const [text, setText] = useState(() => showDate(value, withTime));
  const [bad, setBad] = useState(false);
  const [open, setOpen] = useState<false | "pointer" | "keyboard">(false);
  const focused = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const calRef = useRef<HTMLDivElement>(null);
  const calId = useId();
  const floating = useFloatingList(Boolean(open) && !disabled, wrapRef, CALENDAR_BOX);
  useEffect(() => {
    if (!focused.current) setText(showDate(value, withTime));
  }, [value, withTime]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || calRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const typed = parseDate(text, withTime);
  const selected = (typed ?? (typeof value === "string" ? value : ""))?.slice(0, 10) || null;
  const close = (refocus = true) => { setOpen(false); if (refocus) inputRef.current?.focus(); };
  const pick = (day: string | null) => {
    if (!day) { setText(""); setBad(false); onChange(null); close(); return; }
    // with a time: keep the one already there, else the current time to five minutes
    let iso = day;
    if (withTime) {
      const kept = /T(\d{2}:\d{2})/.exec(typed ?? String(value ?? ""))?.[1];
      const now = new Date();
      iso = `${day}T${kept ?? `${pad(now.getHours())}:${pad(Math.floor(now.getMinutes() / 5) * 5)}`}`;
    }
    setText(showDate(iso, withTime));
    setBad(false);
    onChange(iso);
    close();
  };

  return (
    <div className="date-field" ref={wrapRef}>
      <input ref={inputRef} id={id} className={`form-control${invalid || bad ? " invalid" : ""}${className ? ` ${className}` : ""}`}
        inputMode="numeric" autoComplete="off" spellCheck={false} placeholder={withTime ? tr("дд.мм.гггг чч:мм") : t.dateFormat} value={text}
        disabled={disabled} aria-invalid={invalid || bad || undefined} aria-haspopup="dialog" aria-expanded={Boolean(open)}
        aria-controls={open ? calId : undefined} {...rest}
        onFocus={() => { focused.current = true; }}
        onClick={() => { if (!open) setOpen("pointer"); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && (e.altKey || !open)) { setOpen("keyboard"); e.preventDefault(); }
          else if (e.key === "ArrowDown" && open) { calRef.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus(); e.preventDefault(); }
          else if (e.key === "Escape" && open) { setOpen(false); e.stopPropagation(); }
          else if (e.key === "Tab" || e.key === "Enter") setOpen(false);
        }}
        onChange={(e) => {
          const grew = e.target.value.length > text.length;
          const next = grew ? autoFormat(e.target.value, Boolean(withTime)) : e.target.value;
          setText(next);
          setBad(false);
          if (!next.trim()) onChange(null);
          else { const iso = parseDate(next, withTime); if (iso) onChange(iso); }
        }}
        onBlur={() => {
          focused.current = false;
          const s = text.trim();
          if (!s) { setBad(false); return; }
          const iso = parseDate(s, withTime);
          if (iso) { setText(showDate(iso, withTime)); setBad(false); } else setBad(true);
        }} />
      {!disabled ? (
        <button type="button" className="date-btn" tabIndex={-1} aria-label={tr("Избери датум")} aria-expanded={Boolean(open)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { if (open) setOpen(false); else { inputRef.current?.focus(); setOpen("keyboard"); } }}>
          <Calendar aria-hidden />
        </button>
      ) : null}
      {open && floating ? createPortal(
        <CalendarPanel id={calId} panelRef={calRef} style={floating.style} selected={selected} focusOnOpen={open === "keyboard"}
          onPick={pick} onClose={() => close()} />,
        floating.host,
      ) : null}
    </div>
  );
}

const CALENDAR_BOX = { width: 304, height: 360 } as const;
const WEEKDAYS_SHORT = [tr("пон"), tr("вто"), tr("сре"), tr("чет"), tr("пет"), tr("саб"), tr("нед")];

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoLocal(new Date(y, m - 1, d + days));
}
function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  return isoLocal(new Date(y, m - 1 + months, Math.min(d, last)));
}

/** A month of days, Monday first: arrows move a day or a week, Page Up / Down a month (with Shift a year), Home / End
 * the week's ends, Enter picks, Esc closes. Month and year are chosen from lists for far dates (a birth date). */
function CalendarPanel({ id, panelRef, style, selected, focusOnOpen, onPick, onClose }: {
  id: string; panelRef: RefObject<HTMLDivElement | null>; style: CSSProperties; selected: string | null; focusOnOpen: boolean;
  onPick: (iso: string | null) => void; onClose: () => void;
}) {
  const today = isoLocal(new Date());
  const [cursor, setCursor] = useState(selected ?? today);
  const moved = useRef(focusOnOpen);
  // a date typed while the calendar is open: show its month
  useEffect(() => { if (selected) setCursor(selected); }, [selected]);
  useEffect(() => {
    if (!moved.current) return;
    panelRef.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus();
  }, [cursor, panelRef]);

  const [cy, cm] = cursor.split("-").map(Number);
  const first = new Date(cy, cm - 1, 1);
  const start = isoLocal(new Date(cy, cm - 1, 1 - ((first.getDay() + 6) % 7)));
  const days = Array.from({ length: 42 }, (_, i) => addDaysIso(start, i));
  const thisYear = new Date().getFullYear();
  const years: number[] = [];
  for (let y = Math.min(1930, cy); y <= Math.max(thisYear + 10, cy); y += 1) years.push(y);
  const go = (iso: string) => { moved.current = true; setCursor(iso); };
  const goMonth = (y: number, m: number) => {
    const last = new Date(y, m, 0).getDate();
    setCursor(`${y}-${pad(m)}-${pad(Math.min(Number(cursor.slice(8, 10)), last))}`);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const step: Record<string, () => string> = {
      ArrowLeft: () => addDaysIso(cursor, -1), ArrowRight: () => addDaysIso(cursor, 1),
      ArrowUp: () => addDaysIso(cursor, -7), ArrowDown: () => addDaysIso(cursor, 7),
      PageUp: () => addMonthsIso(cursor, e.shiftKey ? -12 : -1), PageDown: () => addMonthsIso(cursor, e.shiftKey ? 12 : 1),
      Home: () => addDaysIso(cursor, -((new Date(cy, cm - 1, Number(cursor.slice(8))).getDay() + 6) % 7)),
      End: () => addDaysIso(cursor, 6 - ((new Date(cy, cm - 1, Number(cursor.slice(8))).getDay() + 6) % 7)),
    };
    if (step[e.key]) { go(step[e.key]()); e.preventDefault(); }
    else if (e.key === "Escape") { onClose(); e.preventDefault(); e.stopPropagation(); }
  };

  return (
    <div ref={panelRef} id={id} className="ea-dp" role="dialog" aria-label={tr("Избери датум")} style={style}>
      <div className="ea-dp-head">
        <button type="button" className="ea-dp-nav" aria-label={tr("Претходен месец")} onClick={() => goMonth(cm === 1 ? cy - 1 : cy, cm === 1 ? 12 : cm - 1)}>
          <ChevronLeft aria-hidden />
        </button>
        <select className="ea-dp-sel" aria-label={tr("Месец")} value={cm} onChange={(e) => goMonth(cy, Number(e.target.value))}>
          {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
        </select>
        <select className="ea-dp-sel" aria-label={tr("Година")} value={cy} onChange={(e) => goMonth(Number(e.target.value), cm)}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button type="button" className="ea-dp-nav" aria-label={tr("Следен месец")} onClick={() => goMonth(cm === 12 ? cy + 1 : cy, cm === 12 ? 1 : cm + 1)}>
          <ChevronRight aria-hidden />
        </button>
      </div>
      <div className="ea-dp-grid" role="grid" aria-label={`${MONTHS[cm - 1]} ${cy}`} onKeyDown={onKey}>
        <div role="row" className="ea-dp-week">
          {WEEKDAYS_SHORT.map((w) => <span key={w} role="columnheader" className="ea-dp-wd">{w}</span>)}
        </div>
        {Array.from({ length: 6 }, (_, r) => (
          <div role="row" className="ea-dp-week" key={r}>
            {days.slice(r * 7, r * 7 + 7).map((d) => {
              const outside = Number(d.slice(5, 7)) !== cm;
              const cls = ["ea-dp-day", outside ? "is-out" : "", d === today ? "is-today" : "", d === selected ? "is-sel" : ""].filter(Boolean).join(" ");
              return (
                <span role="gridcell" key={d} aria-selected={d === selected}>
                  <button type="button" className={cls} tabIndex={d === cursor ? 0 : -1} aria-current={d === today ? "date" : undefined}
                    aria-label={showDate(d)} onClick={() => onPick(d)} onFocus={() => { if (d !== cursor) setCursor(d); }}>
                    {Number(d.slice(8, 10))}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <div className="ea-dp-foot">
        <button type="button" className="ea-dp-link" onClick={() => onPick(today)}>{tr("Денес")}</button>
        {selected ? <button type="button" className="ea-dp-link" onClick={() => onPick(null)}>{tr("Исчисти")}</button> : null}
      </div>
    </div>
  );
}

// ── month: "2026-11" as the month's name and the year ────────────────────────

export function MonthInput({ value, onChange, id, label }: { value: string; onChange: (ym: string) => void; id?: string; label: string }) {
  const [y, m] = value.split("-").map(Number);
  const set = (yy: number, mm: number) => onChange(`${yy}-${String(mm).padStart(2, "0")}`);
  return (
    <div className="row-tight" role="group" aria-label={label}>
      <select id={id} className="form-control" aria-label={`${label}: ${tr("месец")}`} value={m} onChange={(e) => set(y, Number(e.target.value))}>
        {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
      </select>
      <input className="form-control num w-num" inputMode="numeric" aria-label={`${label}: ${tr("година")}`} value={y}
        onChange={(e) => { const v = Number(e.target.value.replace(/\D/g, "")); if (v > 1999 && v < 2100) set(v, m); }} />
    </div>
  );
}

// ── amounts: 1.234,50 and 1234.50 both accepted, shown back as 1.234,50 ───────

/** "1.234,50" / "1234.50" / "1 234,5" → "1234.50"; null when empty, undefined when not a number. */
export function parseDecimal(text: string): string | null | undefined {
  let s = text.trim().replace(/[\s ]/g, "").replace("−", "-");
  if (!s) return null;
  if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".");
  else if (s.includes(",")) s = s.replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return /^-?\d*\.?\d*$/.test(s) && s !== "-" && s !== "." ? s : undefined;
}

export function DecimalInput({ value, onChange, id, invalid, disabled, places = 2, unit, className, ...rest }: {
  value: unknown; onChange: (v: string | null) => void; id?: string; invalid?: boolean; disabled?: boolean; places?: number;
  unit?: string; className?: string; "aria-label"?: string; name?: string; placeholder?: string;
}) {
  const shown = (v: unknown) => (v === null || v === undefined || v === "" ? "" : formatNumber(v, places));
  const [text, setText] = useState(() => shown(value));
  const [bad, setBad] = useState(false);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(shown(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const input = (
    <input id={id} className={`form-control num${invalid || bad ? " invalid" : ""}${className ? ` ${className}` : ""}`} inputMode="decimal"
      autoComplete="off" spellCheck={false} value={text} disabled={disabled} aria-invalid={invalid || bad || undefined} {...rest}
      onFocus={() => { focused.current = true; }}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseDecimal(e.target.value);
        setBad(v === undefined);
        if (v !== undefined) onChange(v);
      }}
      onBlur={() => {
        focused.current = false;
        const v = parseDecimal(text);
        if (v !== undefined) setText(shown(v));
      }} />
  );
  return unit ? <span className="input-unit">{input}<span className="unit">{unit}</span></span> : input;
}

export interface StoredFileRef {
  id: number;
  name: string;
  size?: number;
  url?: string | null;
  inline_url?: string | null;
  is_image?: boolean;
}

type Value = unknown;

export function FieldInput({
  field, value, onChange, invalid, id, initialLabel, filters, disabled: locked, placeholder,
}: {
  field: FieldMeta;
  value: Value;
  onChange: (v: Value, row?: Row) => void;
  invalid?: boolean;
  id?: string;
  initialLabel?: string;
  /** Extra list filters for a related picker (dependent fields). */
  filters?: Query;
  /** Locked by another field of the form. */
  disabled?: boolean;
  /** Text shown while empty (a select's empty option). */
  placeholder?: string;
}) {
  const cls = `form-control${invalid ? " invalid" : ""}`;
  const disabled = field.read_only || Boolean(locked);
  const str = value === null || value === undefined ? "" : String(value);
  const aria = { "aria-invalid": invalid || undefined };
  switch (field.type) {
    case "boolean":
      return <Switch id={id} checked={Boolean(value)} disabled={disabled} onChange={(v) => onChange(v)} label={field.label} />;
    case "text":
      return <textarea id={id} className={cls} value={str} disabled={disabled} maxLength={field.max_length} placeholder={placeholder} {...aria}
        onChange={(e) => onChange(e.target.value)} />;
    case "integer":
      return <input id={id} className={`${cls} num`} inputMode="numeric" autoComplete="off" spellCheck={false} value={str} disabled={disabled} placeholder={placeholder} {...aria}
        onChange={(e) => { const d = e.target.value.replace(/[^\d-]/g, ""); onChange(d === "" ? null : Number(d)); }} />;
    case "decimal":
      return <DecimalInput id={id} value={value} invalid={invalid} disabled={disabled} places={field.decimal_places ?? 2} placeholder={placeholder} onChange={onChange} />;
    case "date":
      return <DateInput id={id} value={value} invalid={invalid} disabled={disabled} onChange={onChange} />;
    case "datetime":
      return <DateInput id={id} value={value} invalid={invalid} disabled={disabled} withTime onChange={onChange} />;
    case "time":
      return <input id={id} className={cls} type="time" value={str.slice(0, 5)} disabled={disabled} {...aria}
        onChange={(e) => onChange(e.target.value || null)} />;
    case "choice":
      return (
        <select id={id} className={cls} value={str} disabled={disabled} {...aria}
          onChange={(e) => onChange(e.target.value === "" ? (field.nullable ? null : "") : e.target.value)}>
          {!field.required || field.nullable || str === "" ? <option value="">{placeholder ?? t.choose}</option> : null}
          {(field.choices ?? []).map((c) => (
            <option key={String(c.value)} value={String(c.value)}>{c.label}</option>
          ))}
        </select>
      );
    case "multichoice": {
      // several codes from a fixed set (e.g. licence categories): each option toggles on or off; the value
      // keeps the order of the options; the options sit in two even rows, so the field is as wide as its neighbours
      const picked = Array.isArray(value) ? value.map(String) : [];
      const options = (field.choices ?? []).map((c) => ({ value: String(c.value), label: c.label, hint: c.hint }));
      return (
        <div id={id} className={`ea-seg is-pick is-multi${invalid ? " invalid" : ""}`} role="group" aria-label={field.label}
          style={{ "--ea-multi-cols": Math.max(1, Math.ceil(options.length / 2)) } as CSSProperties}>
          {options.map((o) => {
            const on = picked.includes(o.value);
            return (
              <button key={o.value} type="button" aria-pressed={on} disabled={disabled} title={o.hint}
                aria-label={o.hint ? `${o.label} — ${o.hint}` : undefined}
                onClick={() => onChange(options.map((x) => x.value).filter((x) => (x === o.value ? !on : picked.includes(x))))}>
                {o.label}
              </button>
            );
          })}
        </div>
      );
    }
    case "fk":
      return <RelatedSelect id={id} related={field.related} value={value as number | null} disabled={disabled}
        initialLabel={initialLabel} onChange={onChange} invalid={invalid} filters={filters} />;
    case "m2m":
      return <RelatedMulti related={field.related} value={(value as number[]) ?? []} disabled={disabled} onChange={onChange} id={id} filters={filters} />;
    case "file":
      return <FileInput value={value as StoredFileRef | number | null} disabled={disabled} onChange={onChange} image={field.image} id={id} />;
    case "upload":
      return <LocalFileInput id={id} value={value instanceof File ? value : null} disabled={disabled} onChange={onChange} />;
    case "json":
      return <textarea id={id} className={`${cls} mono`} value={typeof value === "string" ? value : JSON.stringify(value ?? null, null, 2)}
        disabled={disabled} {...aria} onChange={(e) => {
          try { onChange(JSON.parse(e.target.value)); } catch { onChange(e.target.value); }
        }} />;
    case "email":
      return <input id={id} className={cls} type="email" value={str} disabled={disabled} maxLength={field.max_length} {...aria}
        autoComplete="email" onChange={(e) => onChange(e.target.value)} />;
    case "url":
      return <input id={id} className={cls} type="url" value={str} disabled={disabled} maxLength={field.max_length} {...aria}
        onChange={(e) => onChange(e.target.value)} />;
    default:
      return <input id={id} className={cls} value={str} disabled={disabled} maxLength={field.max_length} placeholder={placeholder} {...aria}
        onChange={(e) => onChange(e.target.value)} />;
  }
}

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(h);
  }, [value, ms]);
  return v;
}

export function rowLabel(row: Row): string {
  return String(row._label ?? row.name ?? row.title ?? row.code ?? row.id);
}

/** Where an open picker list is drawn: on top of the page, so nothing after the field covers it and no scrolling
 * box (a table, a dialog's body) cuts it off. In a dialog it goes into the dialog's own element (a click there is
 * inside the dialog), otherwise into the body. Under the field, or above it when there is no room below. */
function useFloatingList(open: boolean, anchor: RefObject<HTMLElement | null>, fixed?: { width: number; height: number }) {
  const [box, setBox] = useState<{ host: HTMLElement; style: CSSProperties } | null>(null);
  useLayoutEffect(() => {
    const el = anchor.current;
    if (!open || !el) { setBox(null); return; }
    const host = el.closest<HTMLElement>("[role=dialog]") ?? document.body;
    const place = () => {
      const r = el.getBoundingClientRect();
      // in the body: fixed to the window; in a dialog: absolute in the dialog (it is the list's containing block)
      const inBody = host === document.body;
      const hr = inBody ? { top: 0, left: 0 } : host.getBoundingClientRect();
      const dx = inBody ? 0 : hr.left + host.clientLeft;
      const dy = inBody ? 0 : hr.top + host.clientTop;
      const below = window.innerHeight - r.bottom;
      const up = below < (fixed?.height ?? 220) && r.top > below;
      // a fixed-size panel (the calendar) keeps its size and stays inside the window
      const width = fixed ? fixed.width : Math.max(r.width, 220);
      const left = fixed ? Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) : r.left;
      setBox({ host, style: {
        position: inBody ? "fixed" : "absolute", left: left - dx, width,
        ...(fixed ? {} : { maxHeight: Math.max(120, Math.min(280, (up ? r.top : below) - 12)) }),
        ...(up ? { top: r.top - dy - 4, transform: "translateY(-100%)" } : { top: r.bottom - dy + 4 }),
      } });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open, anchor, fixed]);
  return box;
}

/** Search-as-you-type picker over the related resource's list endpoint (?search=). */
export function RelatedSelect({
  related, value, onChange, disabled, initialLabel, invalid, id, placeholder, filters, selectOnTab,
}: {
  related?: RelatedRef;
  value: number | null;
  onChange: (v: number | null, row?: Row) => void;
  disabled?: boolean;
  initialLabel?: string;
  invalid?: boolean;
  id?: string;
  placeholder?: string;
  filters?: Query;
  /** Tab takes the highlighted option of a typed search (fast grid entry: type the code, Tab on), once the list
   * shows the results of what was typed. */
  selectOnTab?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [label, setLabel] = useState(initialLabel ?? "");
  const [highlight, setHighlight] = useState(0);
  const search = useDebounced(text);
  const endpoint = related?.endpoint;
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const floating = useFloatingList(open && !disabled && Boolean(endpoint), ref);

  useEffect(() => setLabel(initialLabel ?? ""), [initialLabel]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const options = useQuery({
    queryKey: ["options", endpoint, search, filters],
    queryFn: ({ signal }) => api.get<Page<Row>>(endpoint as string, { ...filters, search, page_size: 20 }, signal),
    enabled: open && Boolean(endpoint),
    staleTime: 30_000,
  });
  // a value set without a label (prefill) → fetch the record once for its text
  const current = useQuery({
    queryKey: ["record", endpoint, String(value)],
    queryFn: () => api.get<Row>(`${endpoint}${value}/`),
    enabled: Boolean(endpoint) && value !== null && value !== undefined && !label,
    staleTime: 60_000,
  });
  const shown = value === null || value === undefined ? "" : label || (current.data ? rowLabel(current.data) : `#${value}`);
  const rows = options.data?.results ?? [];

  if (!endpoint) {
    return <input id={id} className="form-control" value={value ?? ""} disabled={disabled}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} />;
  }
  const pick = (row: Row | null) => {
    onChange(row ? row.id : null, row ?? undefined);
    setLabel(row ? rowLabel(row) : "");
    setText("");
    setOpen(false);
  };
  return (
    <div className="combo" ref={ref}>
      <div className="combo-control">
        <input
          id={id}
          className={`form-control${invalid ? " invalid" : ""}`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-invalid={invalid || undefined}
          aria-activedescendant={open && rows[highlight] ? `${listId}-${rows[highlight].id}` : undefined}
          autoComplete="off"
          disabled={disabled}
          value={open ? text : shown}
          placeholder={open ? shown || placeholder || t.searchPlaceholder : placeholder ?? t.choose}
          // the list opens on a click, typing or ↓, not on focus alone: a dialog that focuses its first field, or
          // tabbing through a form, must not drop a list over the fields below
          onClick={() => setOpen(true)}
          onChange={(e) => { setText(e.target.value); setOpen(true); setHighlight(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              if (!open) { setOpen(true); setHighlight(0); } else setHighlight((h) => Math.min(h + 1, rows.length - 1));
              e.preventDefault();
            }
            if (e.key === "ArrowUp") { setHighlight((h) => Math.max(h - 1, 0)); e.preventDefault(); }
            if (e.key === "Enter" && open && rows[highlight]) { pick(rows[highlight]); e.preventDefault(); }
            if (e.key === "Escape" && open) { setOpen(false); e.stopPropagation(); }
            if (e.key === "Tab") {
              const current = selectOnTab && open && text && search === text && !options.isFetching ? rows[highlight] : undefined;
              if (current) pick(current); else setOpen(false);
            }
          }}
        />
        {value && !disabled ? (
          <button type="button" className="combo-clear" aria-label={`${t.remove}: ${shown}`} onClick={() => pick(null)}><X aria-hidden /></button>
        ) : null}
      </div>
      {open && !disabled && floating ? createPortal(
        <div ref={listRef} className="combo-list" role="listbox" id={listId} style={floating.style}>
          {options.isLoading ? <div className="hint">{t.loading}</div> : null}
          {rows.map((row, i) => (
            <button key={row.id} id={`${listId}-${row.id}`} type="button" role="option" aria-selected={row.id === value}
              className={i === highlight ? "hl" : ""} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setHighlight(i)}
              onClick={() => pick(row)}>
              {rowLabel(row)}
            </button>
          ))}
          {!options.isLoading && rows.length === 0 ? <div className="hint">{search ? tr("Ништо за „{0}“.", search) : t.noResults}</div> : null}
          {options.data && options.data.count > rows.length ? <div className="hint">{tr("Уште")}{" "}{options.data.count - rows.length}{" "}{tr("— пребарајте подетално.")}</div> : null}
        </div>,
        floating.host,
      ) : null}
    </div>
  );
}

function ChipLabel({ endpoint, id, known }: { endpoint?: string; id: number; known?: string }) {
  const q = useQuery({
    queryKey: ["record", endpoint, String(id)],
    queryFn: () => api.get<Row>(`${endpoint}${id}/`),
    enabled: Boolean(endpoint) && !known,
    staleTime: 60_000,
  });
  return <>{known ?? (q.data ? rowLabel(q.data) : `#${id}`)}</>;
}

export function RelatedMulti({ related, value, onChange, disabled, id, filters }: {
  related?: RelatedRef; value: number[]; onChange: (v: number[]) => void; disabled?: boolean; id?: string; filters?: Query;
}) {
  const [labels, setLabels] = useState<Record<number, string>>({});
  return (
    <div className="stack-sm">
      {!disabled ? (
        <RelatedSelect id={id} related={related} value={null} placeholder={`${t.add}…`} filters={filters} onChange={(next, row) => {
          if (next && !value.includes(next)) {
            onChange([...value, next]);
            if (row) setLabels((l) => ({ ...l, [next]: rowLabel(row) }));
          }
        }} />
      ) : null}
      {value.length ? (
        <div className="chips">
          {value.map((v) => (
            <span key={v} className="chip">
              <span className="truncate"><ChipLabel endpoint={related?.endpoint} id={v} known={labels[v]} /></span>
              {!disabled ? <button type="button" aria-label={t.remove} onClick={() => onChange(value.filter((x) => x !== v))}><X aria-hidden /></button> : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function fileSize(n?: number) {
  if (!n) return "";
  return n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** A drop zone: drag a file in or click to pick one. */
export function DropZone({ onFile, busy, accept, id, label = t.uploadHint }: {
  onFile: (f: File) => void; busy?: boolean; accept?: string; id?: string; label?: string;
}) {
  const inputId = useId();
  const [over, setOver] = useState(false);
  return (
    <label htmlFor={id ?? inputId} className={`file-drop${over ? " over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}>
      {busy ? <span className="spinner" aria-hidden /> : <Upload aria-hidden />}
      <span>{busy ? t.loading : label}</span>
      <input id={id ?? inputId} type="file" accept={accept} disabled={busy}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
    </label>
  );
}

/** A file kept in the browser and sent with the form (multipart). */
function LocalFileInput({ id, value, onChange, disabled }: { id?: string; value: File | null; onChange: (f: File | null) => void; disabled?: boolean }) {
  if (value) {
    return (
      <div className="row-tight file-ref">
        <Paperclip aria-hidden /><span className="truncate">{value.name}</span><span className="xs muted">{fileSize(value.size)}</span>
        {!disabled ? <button type="button" className="combo-clear" style={{ position: "static", translate: "none" }} aria-label={t.remove} onClick={() => onChange(null)}><X aria-hidden /></button> : null}
      </div>
    );
  }
  return disabled ? <span className="muted">{t.none}</span> : <DropZone id={id} onFile={onChange} />;
}

/** Uploads to /api/v1/files/ and keeps the returned reference; the form sends its id. */
export function FileInput({ value, onChange, disabled, image, id }: {
  value: StoredFileRef | number | null;
  onChange: (v: StoredFileRef | null) => void;
  disabled?: boolean;
  image?: boolean;
  id?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = value && typeof value === "object" ? value : null;
  const upload = async (f: File) => {
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", f);
      if (image) form.append("kind", "image");
      onChange(await api.post<StoredFileRef>("/files/", form));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack-sm">
      {file ? (
        <div className="row-tight file-ref">
          <FileText aria-hidden />
          {file.url ? <a href={file.inline_url ?? file.url} target="_blank" rel="noreferrer" className="truncate">{file.name}</a> : <span className="truncate">{file.name}</span>}
          <span className="xs muted">{fileSize(file.size)}</span>
          {!disabled ? <button type="button" className="combo-clear" style={{ position: "static", translate: "none" }} aria-label={`${t.remove}: ${file.name}`} onClick={() => onChange(null)}><X aria-hidden /></button> : null}
        </div>
      ) : typeof value === "number" ? <span className="muted">#{value}</span> : null}
      {!disabled && !file ? <DropZone id={id} onFile={(f) => void upload(f)} busy={busy} accept={image ? "image/*" : undefined} /> : null}
      {error ? <span className="ea-field"><span className="error">{error}</span></span> : null}
    </div>
  );
}
