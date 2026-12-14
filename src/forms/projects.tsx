/** Project documents as the reference app fills them in: a diary page numbered after the last one, shift hours
 * worked out from the times (with the standard shifts one click away), the worked BOQ items of the project with
 * their own titles for the print; a construction-book page whose BOQ items follow the chosen section, filled from
 * the item (ordinal, agreed quantity, unit, price, description) with the quantity carried over from earlier pages,
 * value and running total, and its content as formatted text; a certificate started from the project. */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { DecimalInput } from "@/components/inputs";
import { Plus, X } from "@/components/icons";
import { Button, Field, IconButton } from "@/components/ui";
import { formatMoney, formatNumber, todayISO } from "@/lib/format";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";

import { blank, idOf, n, type FormBehaviour, type FormContext, type Values } from "./behaviour";

// ---------- shared: the book a page belongs to, its project's header and bill of quantities ----------

const bookOf = (ctx: FormContext) => ctx.data.book as { project?: unknown; number?: number; name?: string } | undefined;
const bookProject = (ctx: FormContext) => idOf(bookOf(ctx)?.project);
const bookLookup = (endpoint: string) => ({
  name: "book", url: (v: Values) => (idOf(v.book) ? `/projects/${endpoint}/${idOf(v.book)}/` : null),
});
const nextPage = (endpoint: string) => ({
  name: "next",
  url: (v: Values, ctx: FormContext) => (ctx.creating && idOf(v.book) ? `/projects/${endpoint}/next-page/` : null),
  query: (v: Values) => ({ book: idOf(v.book) }),
  apply: (data: unknown, v: Values) => (blank(v.page) ? { page: (data as { page: number }).page } : undefined),
});
/** The project's header as printed on its pages (name, investor, location, contractor, supervisor, start date). */
const infoLookup = (project: (v: Values, ctx: FormContext) => number | null) => ({
  name: "info", url: (v: Values, ctx: FormContext) => (project(v, ctx) ? `/projects/projects/${project(v, ctx)}/document-info/` : null),
});
const boqLookup = (project: (v: Values, ctx: FormContext) => number | null) => ({
  name: "boq", url: (v: Values, ctx: FormContext) => (project(v, ctx) ? `/projects/projects/${project(v, ctx)}/boq/` : null),
});
interface DocInfo { name: string; investor: string; location: string; contractor: string; supervisor: string; start_date: string | null }
const infoOf = (ctx: FormContext) => ctx.data.info as DocInfo | undefined;

interface BoqRow {
  id: number; number: string; title: string; unit: string; row_type: "SECTION" | "ITEM"; parent: number | null;
  depth: number; quantity: string | null; unit_price: string | null;
}
const boqRows = (ctx: FormContext) => (ctx.data.boq as { rows: BoqRow[] } | undefined)?.rows;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const ddmmyyyy = (iso: string) => iso.split("-").reverse().join(".");

/** The link to the parent is not asked for when the form is opened from the parent (a page added to its book). */
const fromParent = (name: string, ctx: FormContext) => Boolean(ctx.linked?.has(name));

// ---------- Градежен дневник: a diary page, as the reference form enters it ----------

/** Hours of a shift on one day; none when the end is not after the start (as the server). */
export function shiftHours(from: unknown, to: unknown): string | null {
  if (!from || !to) return null;
  const [fh, fm] = String(from).split(":").map(Number);
  const [th, tm] = String(to).split(":").map(Number);
  const mins = th * 60 + tm - (fh * 60 + fm);
  return mins > 0 ? (mins / 60).toFixed(2) : null;
}

const SHIFTS: [number, string, string][] = [[1, "08:00", "16:00"], [2, "16:00", "00:00"], [3, "00:00", "08:00"]];
const SHIFT_FIELDS = SHIFTS.flatMap(([i]) => [`shift${i}_from`, `shift${i}_to`, `shift${i}_hours`]);

/** One row per shift: from — to, its hours, and the standard times one click away. */
function Shifts({ v, ctx }: { v: Values; ctx: FormContext }) {
  const time = (x: unknown) => (x ? String(x).slice(0, 5) : "");
  return (
    <div className="ea-shifts">
      {SHIFTS.map(([i, from, to]) => {
        const hours = shiftHours(v[`shift${i}_from`], v[`shift${i}_to`]);
        return (
          <div key={i} className="ea-shift" role="group" aria-label={tr("{0}. Смена", i)}>
            <span className="form-label ea-shift-name">{tr("{0}. Смена", i)}</span>
            <label className="ea-field">
              <span className="form-label">{tr("Од")}</span>
              <input type="time" className="form-control" aria-label={tr("{0}. Смена од", i)} value={time(v[`shift${i}_from`])}
                onChange={(e) => ctx.set?.({ [`shift${i}_from`]: e.target.value || null })} />
            </label>
            <span className="ea-shift-dash" aria-hidden>—</span>
            <label className="ea-field">
              <span className="form-label">{tr("До")}</span>
              <input type="time" className="form-control" aria-label={tr("{0}. Смена до", i)} value={time(v[`shift${i}_to`])}
                onChange={(e) => ctx.set?.({ [`shift${i}_to`]: e.target.value || null })} />
            </label>
            <div className="ea-field">
              <span className="form-label">{tr("Вк. часа")}</span>
              <output className="ea-shift-hours" aria-label={tr("{0}. Смена вкупно часа", i)}>
                {hours ? `${formatNumber(hours, 2)} ${tr("ч.")}` : "—"}
              </output>
            </div>
            <Button size="sm" onClick={() => ctx.set?.({ [`shift${i}_from`]: from, [`shift${i}_to`]: to })}>{`${from} – ${to}`}</Button>
          </div>
        );
      })}
    </div>
  );
}

interface CountRow { classification?: string; count?: number | null }

/** Workforce / transport / machinery: classification and count, one empty row to start with, rows added and removed. */
function CountTable({ name, example, v, ctx }: { name: string; example: string; v: Values; ctx: FormContext }) {
  const stored = (Array.isArray(v[name]) ? v[name] : []) as CountRow[];
  const rows = stored.length ? stored : [{ classification: "", count: null }];
  const [focusRow, setFocusRow] = useState<number | null>(null);
  const firstCells = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    if (focusRow !== null) { firstCells.current[focusRow]?.focus(); setFocusRow(null); }
  }, [focusRow]);
  const put = (next: CountRow[]) => ctx.set?.({ [name]: next });
  const edit = (i: number, patch: CountRow) => put(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // the last row is emptied rather than removed (the reference delRow)
  const remove = (i: number) => put(rows.length > 1 ? rows.filter((_, j) => j !== i) : []);
  return (
    <div className="stack-sm">
      <table className="ea-counts">
        <thead><tr><th style={{ width: "70%" }}>{tr("Класификација")}</th><th>{tr("Број")}</th><th aria-label={t.actions} /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>
                <input ref={(el) => { firstCells.current[i] = el; }} className="form-control" aria-label={`${tr("Класификација")} ${i + 1}`}
                  placeholder={i === 0 ? example : tr("Класификација…")} maxLength={100} value={r.classification ?? ""}
                  onChange={(e) => edit(i, { classification: e.target.value })} />
              </td>
              <td>
                <input className="form-control num" inputMode="numeric" aria-label={`${tr("Број")} ${i + 1}`} placeholder="0"
                  value={r.count ?? ""} onChange={(e) => {
                    const d = e.target.value.replace(/\D/g, "");
                    edit(i, { count: d === "" ? null : Number(d) });
                  }} />
              </td>
              <td><IconButton label={`${t.remove} ${i + 1}`} icon={X} size="sm" onClick={() => remove(i)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <Button size="sm" icon={Plus} onClick={() => { put([...rows, { classification: "", count: null }]); setFocusRow(rows.length); }}>
          {tr("Додај ред")}
        </Button>
      </div>
    </div>
  );
}

/** The project's BOQ rows to click on (searchable), and the chosen ones each with its title for the print. */
function WorkedItems({ v, ctx }: { v: Values; ctx: FormContext }) {
  const [query, setQuery] = useState("");
  const rows = boqRows(ctx);
  const project = bookProject(ctx);
  if (!project) return null;
  if (!rows) return <p className="small muted">{t.loading}</p>;
  if (!rows.length) {
    return (
      <p className="small muted">
        {tr("Нема ставки во Предмерот.")} <Link to={`/projects/projects/${project}`}>{tr("Отвори Предмер →")}</Link>
      </p>
    );
  }
  const chosen = (Array.isArray(v.worked_items) ? v.worked_items : []).map(idOf).filter((x): x is number => x !== null);
  const picked = new Set(chosen);
  const titles = (v.item_titles as Record<string, string> | undefined) ?? {};
  const byId = new Map(rows.map((r) => [r.id, r]));
  const q = query.trim().toLowerCase();
  const toggle = (id: number) => {
    if (picked.has(id)) {
      const { [String(id)]: _gone, ...rest } = titles;
      ctx.set?.({ worked_items: chosen.filter((x) => x !== id), item_titles: rest });
    } else {
      ctx.set?.({ worked_items: [...chosen, id] });
    }
  };
  return (
    <div className="stack-sm">
      <input type="search" className="form-control" placeholder={tr("Пребарај ставки…")} aria-label={tr("Пребарај ставки…")}
        value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="ea-picker">
        <div>
          <p className="ea-picker-label">{tr("Сите ставки — клик за избор")}</p>
          <ul className="ea-picker-list" aria-label={tr("Сите ставки")}>
            {rows.filter((r) => !q || `${r.number} ${r.title}`.toLowerCase().includes(q)).map((r) => (
              <li key={r.id}>
                <button type="button" role="checkbox" aria-checked={picked.has(r.id)}
                  className={`ea-picker-row${r.row_type === "SECTION" ? " is-section" : ""}`}
                  style={{ paddingLeft: `calc(${r.depth}em + var(--ea-sp-3))` }} onClick={() => toggle(r.id)}>
                  <span className="ea-picker-check" aria-hidden />
                  <span className="ea-picker-num">{r.number}</span>
                  <span className="ea-picker-title">{cut(r.title, 80)}</span>
                  {r.row_type === "ITEM" && r.unit ? <span className="ea-picker-unit">{r.unit}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="ea-picker-label">{tr("Избрани ставки")} — <strong>{chosen.length}</strong></p>
          <div className="ea-picker-list is-chosen">
            {chosen.length ? chosen.map((id) => {
              const item = byId.get(id);
              return (
                <div key={id} className="ea-picker-sel">
                  <span className="ea-picker-num">{item?.number ?? `#${id}`}</span>
                  <textarea className="form-control" rows={3} placeholder={item?.title} title={tr("Наслов за PDF — уреди за приказ во PDF")}
                    aria-label={tr("Наслов за {0}", item?.number ?? id)} value={titles[String(id)] ?? item?.title ?? ""}
                    onChange={(e) => ctx.set?.({ item_titles: { ...titles, [String(id)]: e.target.value } })} />
                  <IconButton label={tr("Отстрани {0}", item?.number ?? id)} icon={X} size="sm" onClick={() => toggle(id)} />
                </div>
              );
            }) : <p className="ea-picker-empty">{tr("Нема избрани ставки")}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

const COUNTS: [string, string, string][] = [
  ["workforce", tr("Работна сила"), tr("пр. Ѕидар, Армирачар…")],
  ["transport", tr("Транспортни средства"), tr("пр. Камион, Комбе…")],
  ["machinery", tr("Механизација (тешка)"), tr("пр. Багер, Виброплоча…")],
];

const diaryEntry: FormBehaviour = {
  // the reference page, card by card: who and when (the project's header read-only), the three shifts, the meters,
  // the weather, workforce / transport / machinery, the contractor's note, the worked BOQ items
  sections: [
    { title: tr("Идентификација"), fields: ["book", "book_no", "page", "date", "contractor", "investor", "building", "address"] },
    { title: tr("Работни смени"), fields: SHIFT_FIELDS },
    { title: tr("Состојба на мерила"), fields: ["electricity_meter", "water_meter"] },
    { title: tr("Временски услови"), fields: ["temp_min", "temp_max", "weather"] },
    ...COUNTS.map(([name, title]) => ({ title, fields: [name] })),
    { title: tr("Запис на изведувачот"), fields: ["note"] },
    { title: tr("Работени ставки (Предмер)"), fields: ["worked_items", "item_titles"] },
  ],
  widths: {
    book: "w-4", book_no: "w-4", page: "w-4", date: "w-4", contractor: "w-6", investor: "w-6", building: "w-6", address: "w-6",
    electricity_meter: "w-6", water_meter: "w-6", temp_min: "w-4", temp_max: "w-4", weather: "w-4", note: "w-12",
  },
  labels: { electricity_meter: tr("Струјомер"), water_meter: tr("Водомер") },
  help: { note: "" },
  placeholders: (name) => ({
    electricity_meter: tr("пр. 12450 kWh"), water_meter: tr("пр. 3820 m³"), temp_min: tr("пр. 8"), temp_max: tr("пр. 22"),
    weather: tr("— изберете —"), note: tr("Краток опис на извршените работи денеска…"),
  } as Record<string, string>)[name],
  defaults: () => ({ date: todayISO() }),
  lookups: [bookLookup("diary-books"), nextPage("diary-entries"), infoLookup((_v, ctx) => bookProject(ctx)), boqLookup((_v, ctx) => bookProject(ctx))],
  virtual: [
    { name: "book_no", label: tr("Книга бр."), type: "string", compute: (_v, ctx) => String(bookOf(ctx)?.number ?? "") },
    { name: "contractor", label: tr("Изведувач"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.contractor },
    { name: "investor", label: tr("Инвеститор"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.investor },
    { name: "building", label: tr("Градба"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.name },
    { name: "address", label: tr("Адреса / Локација"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.location },
  ],
  hidden: (name, _v, ctx) => SHIFT_FIELDS.includes(name) || ["workforce", "transport", "machinery", "worked_items", "item_titles"].includes(name)
    || (name === "book" && fromParent("book", ctx)) || (name === "book_no" && !fromParent("book", ctx)),
  // the page number follows the book's last page
  disabled: (name) => name === "page",
  hints: (v, ctx) => {
    const start = infoOf(ctx)?.start_date;
    return v.date && start && String(v.date) < start
      ? { date: { tone: "danger", block: true, text: tr("Датумот не може да биде пред датумот на воведување ({0}).", ddmmyyyy(start)) } }
      : {};
  },
  panels: [
    { after: tr("Работни смени"), render: (v, ctx) => <Shifts v={v} ctx={ctx} /> },
    ...COUNTS.map(([name, title, example]) => ({ after: title, render: (v: Values, ctx: FormContext) => <CountTable name={name} example={example} v={v} ctx={ctx} /> })),
    { after: tr("Работени ставки (Предмер)"), render: (v, ctx) => <WorkedItems v={v} ctx={ctx} /> },
  ],
  submitLabel: () => tr("Зачувај Дневник"),
};

// ---------- Градежна книга: a page, as the reference form enters it ----------

/** Sections of the BOQ's first level (the reference section select). */
function topSections(rows: BoqRow[]) {
  return rows.filter((r) => r.row_type === "SECTION" && r.parent === null);
}
/** Items of a section: its children, and items without a section whose number continues the section's. */
function sectionItems(rows: BoqRow[], section: number | null) {
  if (section === null) return [];
  const sec = rows.find((r) => r.id === section);
  return rows.filter((r) => r.row_type === "ITEM"
    && (r.parent === section || (r.parent === null && Boolean(sec?.number) && r.number.startsWith(`${sec!.number}.`))));
}
const carriedOf = (v: Values, ctx: FormContext) => n((ctx.data.carry as Record<string, string> | undefined)?.[String(idOf(v.boq_item))]);

const measurementPage: FormBehaviour = {
  // in halves like the employee: the book beside the page number, month beside year; the building (from the project,
  // read-only) beside its site, investor, contractor and supervisor in one row; the section beside its item, the item's
  // number, calculation and unit in one row, the BOQ's agreed quantity beside its price, then the arithmetic left to
  // right (carried + this page = total, × price = value); the description, the content and the attachment across
  sections: [
    { title: tr("Страна од книгата"), fields: ["book", "book_no", "page", "page_no", "month", "year"] },
    { title: tr("Податоци за градбата"), fields: ["building", "address", "investor", "contractor", "supervisor"] },
    { title: tr("Градежна позиција"), fields: ["section", "boq_item", "ordinal", "calc_no", "unit", "agreed_quantity", "unit_price",
      "carried", "quantity", "cumulative", "value", "item_description"] },
    { title: tr("Содржина / Пресметка"), fields: ["content"] },
    { title: tr("Прилог"), fields: ["attachment"] },
  ],
  widths: {
    book: "w-6", book_no: "w-6", page: "w-6", page_no: "w-6", month: "w-6", year: "w-6",
    building: "w-6", address: "w-6", investor: "w-4", contractor: "w-4", supervisor: "w-4",
    section: "w-6", boq_item: "w-6", ordinal: "w-4", calc_no: "w-4", unit: "w-4", agreed_quantity: "w-6", unit_price: "w-6",
    carried: "w-3", quantity: "w-3", cumulative: "w-3", value: "w-3", item_description: "w-12", content: "w-12", attachment: "w-12",
  },
  labels: {
    ordinal: tr("Реден број (од ставка)"), agreed_quantity: tr("Договорена количина (од предмер)"),
    unit_price: tr("Единечна цена (од предмер)"), item_description: tr("Опис на секција / ставка"),
  },
  defaults: () => {
    const d = new Date();
    return { month: d.getMonth() + 1, year: d.getFullYear() };
  },
  lookups: [
    bookLookup("measurement-books"), nextPage("measurement-pages"),
    infoLookup((_v, ctx) => bookProject(ctx)), boqLookup((_v, ctx) => bookProject(ctx)),
    {
      name: "carry",
      url: (_v, ctx) => (bookProject(ctx) ? `/projects/projects/${bookProject(ctx)}/measurement-carry-over/` : null),
      query: (_v, ctx) => (ctx.row ? { exclude_page: Number(ctx.row.id) } : undefined),
    },
  ],
  // a section empties the item; the chosen item fills the page (reference stavkaSelect change)
  derive: (v, changed, ctx) => {
    if (changed.includes("section")) return { boq_item: null };
    if (!changed.includes("boq_item") || !idOf(v.boq_item)) return undefined;
    const i = boqRows(ctx)?.find((r) => r.id === idOf(v.boq_item));
    if (!i) return undefined;
    return { ordinal: i.number, agreed_quantity: i.quantity ?? null, unit: i.unit ?? "", unit_price: i.unit_price ?? null,
      ...(String(v.item_description ?? "").trim() ? {} : { item_description: i.title }) };
  },
  choices: (name, v, ctx) => {
    const rows = boqRows(ctx) ?? [];
    if (name === "section") return topSections(rows).map((r) => ({ value: r.id, label: `${r.number} — ${cut(r.title, 70)}` }));
    if (name === "boq_item") return sectionItems(rows, idOf(v.section)).map((r) => ({ value: r.id, label: `${r.number} — ${cut(r.title, 72)}` }));
    return undefined;
  },
  placeholders: (name, v, ctx) => {
    if (name === "section") return tr("— Избери секција —");
    if (name === "boq_item") {
      if (!idOf(v.section)) return tr("— Прво избери секција —");
      return sectionItems(boqRows(ctx) ?? [], idOf(v.section)).length ? tr("— Избери ставка —") : tr("— Нема ставки за оваа секција —");
    }
    if (name === "quantity") return tr("Употребена количина");
    return undefined;
  },
  virtual: [
    { name: "building", label: tr("Градба"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.name },
    { name: "contractor", label: tr("Изведувач"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.contractor },
    { name: "supervisor", label: tr("Надзор"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.supervisor },
    { name: "book_no", label: tr("Книга број"), type: "string", compute: (_v, ctx) => String(bookOf(ctx)?.number ?? "") },
    { name: "page_no", label: tr("Страна број"), type: "string", compute: (v) => String(v.page ?? "") },
    { name: "investor", label: tr("Инвеститор"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.investor },
    { name: "address", label: tr("Адреса и назив на градилиште"), type: "string", compute: (_v, ctx) => infoOf(ctx)?.location },
    { name: "calc_no", label: tr("Број на пресметка"), type: "string", compute: () => "1" },
    { name: "carried", label: tr("Пренос (претходно)"), placeholder: "—",
      compute: (v, ctx) => (carriedOf(v, ctx) ? formatNumber(carriedOf(v, ctx), 3) : "") },
    { name: "cumulative", label: tr("Вкупно пренос + кол."), placeholder: "—",
      compute: (v, ctx) => (carriedOf(v, ctx) && n(v.quantity) ? formatNumber(carriedOf(v, ctx) + n(v.quantity), 3) : "") },
    { name: "value", label: tr("Вкупно (кол. × цена)"), placeholder: "—",
      compute: (v) => (n(v.quantity) && n(v.unit_price) ? formatNumber(n(v.quantity) * n(v.unit_price), 2) : "") },
  ],
  // one book and one page number: the picker or (opened from its book) the book's number; the number typed on a new
  // page, shown read-only on an existing one
  hidden: (name, _v, ctx) => (name === "page" && !ctx.creating) || (name === "page_no" && ctx.creating)
    || (name === "book" && fromParent("book", ctx)) || (name === "book_no" && !fromParent("book", ctx)),
  // from the BOQ item, not typed
  disabled: (name) => ["ordinal", "agreed_quantity", "unit_price"].includes(name),
  required: (name) => name === "quantity",
  rich: ["content"],
  help: { content: "" },
  hints: (v) => ({
    page: v.page !== null && v.page !== undefined && v.page !== "" && n(v.page) < 1
      ? { tone: "danger", block: true, text: tr("Внесете валиден број на страна.") } : undefined,
    year: v.year !== null && v.year !== undefined && v.year !== "" && (n(v.year) < 2000 || n(v.year) > 2100)
      ? { tone: "danger", block: true, text: tr("Годината мора да е меѓу 2000 и 2100.") } : undefined,
  }),
};

// ---------- Градежна ситуација: as the reference form enters it ----------

interface CertDefaults { number: number; contractor_name: string; director: string; vat_number: string; bank_account: string;
  engineers: { id: number; name: string }[] }
interface BookRow { id: number; number: number; name: string; pages_count: number }

/** The measurement book whose quantities go into the certificate, or none (the reference radio cards). */
function BookCards({ v, ctx }: { v: Values; ctx: FormContext }) {
  const books = (ctx.data.books as { results: BookRow[] } | undefined)?.results;
  if (!idOf(v.project)) return <p className="small muted">{tr("Изберете проект за да ги видите неговите градежни книги.")}</p>;
  if (!books) return <p className="small muted">{t.loading}</p>;
  if (!books.length) return <p className="small muted">{tr("Нема Градежна Книга за овој проект.")}</p>;
  const current = idOf(v.measurement_book);
  // a new certificate starts with "without a book"; an existing one keeps its quantities until a book is chosen
  const none = current === null && (ctx.creating || v.measurement_book === null);
  return (
    <div className="ea-bookcards" role="radiogroup" aria-label={tr("Избери Градежна Книга")}>
      <label className={`ea-bookcard is-none${none ? " is-on" : ""}`}>
        <input type="radio" name="measurement_book" checked={none} onChange={() => ctx.set?.({ measurement_book: null })} />
        <span className="ea-bookcard-title">{tr("Без книга (без количини)")}</span>
      </label>
      {books.map((b) => (
        <label key={b.id} className={`ea-bookcard${current === b.id ? " is-on" : ""}`}>
          <input type="radio" name="measurement_book" checked={current === b.id} onChange={() => ctx.set?.({ measurement_book: b.id })} />
          <span className="ea-bookcard-title">{tr("Книга {0}", b.number)}{b.name ? ` — ${b.name}` : ""}</span>
          <span className="ea-bookcard-sub">{tr("{0} страни", b.pages_count)}</span>
        </label>
      ))}
    </div>
  );
}

const certificate: FormBehaviour = {
  // in halves like the employee: the project across, its number and date side by side; the contractor's name across,
  // its representative and director, then its bank account and VAT number; the book below
  sections: [
    { title: tr("Општи информации"), fields: ["project", "number", "date"] },
    { title: tr("Податоци за изведувачот"), fields: ["contractor_name", "representative", "director", "bank_account", "vat_number"] },
    { title: tr("Избери Градежна Книга"), fields: ["measurement_book"] },
  ],
  widths: { project: "w-12", number: "w-6", date: "w-6", contractor_name: "w-12", representative: "w-6", director: "w-6",
    bank_account: "w-6", vat_number: "w-6" },
  labels: { number: tr("Број на ситуација") },
  defaults: () => ({ date: todayISO() }),
  lookups: [
    {
      name: "defaults",
      url: (v) => (idOf(v.project) ? `/projects/projects/${idOf(v.project)}/certificate-defaults/` : null),
      // a new one: number after the last certificate, the company's short name, director, VAT number and the
      // project's bank (reference situacija_create); the representative is picked from the project's engineers
      apply: (data, v, ctx) => {
        if (!ctx.creating) return undefined;
        const d = data as CertDefaults;
        const out: Values = { number: d.number };
        for (const f of ["contractor_name", "director", "vat_number", "bank_account"] as const) if (blank(v[f]) && d[f]) out[f] = d[f];
        return out;
      },
    },
    {
      name: "books",
      url: (v) => (idOf(v.project) ? "/projects/measurement-books/" : null),
      query: (v) => ({ project: idOf(v.project)!, ordering: "number", page_size: 200 }),
    },
  ],
  choices: (name, v, ctx) => {
    if (name !== "representative") return undefined;
    const names = ((ctx.data.defaults as CertDefaults | undefined)?.engineers ?? []).map((e) => e.name);
    if (!names.length) return undefined;
    // a name saved earlier stays selectable
    const current = String(v.representative ?? "");
    return [...(current && !names.includes(current) ? [current] : []), ...names].map((x) => ({ value: x, label: x }));
  },
  placeholders: (name, _v, ctx) => (name === "representative"
    ? ((ctx.data.defaults as CertDefaults | undefined)?.engineers.length ? tr("— Избери инженер —") : tr("Нема додадено инженери на проектот"))
    : undefined),
  hidden: (name, _v, ctx) => name === "measurement_book" || (name === "project" && fromParent("project", ctx)),
  hints: (v) => (v.number !== null && v.number !== undefined && v.number !== "" && n(v.number) < 1
    ? { number: { tone: "danger", block: true, text: tr("Бројот мора да е најмалку 1.") } } : {}),
  panels: [{ after: tr("Избери Градежна Книга"), render: (v, ctx) => <BookCards v={v} ctx={ctx} /> }],
  submitLabel: () => tr("Зачувај ситуација"),
};

// ---------- the books: numbered after the project's last one; the number stays once made ----------

const bookForm = (kind: "diary_book" | "measurement_book", widths: FormBehaviour["widths"],
  sections?: FormBehaviour["sections"]): FormBehaviour => ({
  sections,
  widths,
  lookups: [{
    name: "next",
    url: (v, ctx) => (ctx.creating && idOf(v.project) ? `/projects/projects/${idOf(v.project)}/next-numbers/` : null),
    apply: (data, v) => (blank(v.number) ? { number: (data as Record<string, number>)[kind] } : undefined),
  }],
  hidden: (name, _v, ctx) => name === "project" && fromParent("project", ctx),
  disabled: (name, _v, ctx) => name === "number" && !ctx.creating,
  hints: (v) => (v.number !== null && v.number !== undefined && v.number !== "" && n(v.number) < 1
    ? { number: { tone: "danger", block: true, text: tr("Внесете валиден број.") } } : {}),
  submitLabel: (ctx) => (ctx.creating ? tr("Создај") : t.save),
});
/** A project's BOQ is named after the project (the reference makes it with the project's name). */
const boq: FormBehaviour = {
  lookups: [{
    name: "project",
    url: (v, ctx) => (ctx.creating && idOf(v.project) ? `/projects/projects/${idOf(v.project)}/` : null),
    apply: (data, v) => (String(v.title ?? "").trim() ? undefined : { title: (data as { name?: string }).name ?? "" }),
  }],
  hidden: (name, _v, ctx) => name === "project" && fromParent("project", ctx),
};
/** A BOQ row, in halves like the employee: the BOQ beside the section it sits under; its kind, number and order in one
 * row; the title and the specification across; then, for a work item, quantity, unit and unit price in one row and
 * the catalogue item across (a section heading has no quantity or price, so they are not asked for it). */
const BOQ_ITEM_ONLY = new Set(["quantity", "unit", "unit_price", "catalog_item"]);
const boqItem: FormBehaviour = {
  sections: [
    { title: tr("Позиција"), fields: ["boq", "parent", "row_type", "number", "order", "title", "description"] },
    { title: tr("Количина и цена"), fields: ["quantity", "unit", "unit_price", "catalog_item"] },
  ],
  widths: { row_type: "w-4", number: "w-4", order: "w-4", title: "w-12", description: "w-12", quantity: "w-4", unit: "w-4",
    unit_price: "w-4", catalog_item: "w-12" },
  hidden: (name, v) => v.row_type === "SECTION" && BOQ_ITEM_ONLY.has(name),
};

// in halves like the employee: the project first (the number follows from it) across, then number and note side by side
const diaryBook = bookForm("diary_book", { project: "w-12", number: "w-6", note: "w-6" },
  [{ title: tr("Општи информации"), fields: ["project", "number", "note"] }]);
// the same: the project across, number and name side by side, the note across
const measurementBook = bookForm("measurement_book", { project: "w-12", number: "w-6", name: "w-6", description: "w-12" },
  [{ title: tr("Општи информации"), fields: ["project", "number", "name", "description"] }]);

// ---------- project budget: the total, the alert threshold and the amount per cost category ----------

const BUDGET_CATEGORIES: [string, string][] = [
  ["MATERIALS", tr("Материјали")], ["LABOR", tr("Работна сила")], ["EQUIPMENT", tr("Механизација / Возила")],
  ["SUBCONTRACTOR", tr("Подизведувачи")], ["OVERHEAD", tr("Режиски трошоци")], ["OTHER", tr("Останато")],
];

/** The amounts per category: what was typed here, else what the budget has (`lines` is sent, `category_lines` read). */
function budgetLines(v: Values, ctx: FormContext): Record<string, unknown> {
  return (v.lines as Record<string, unknown> | undefined) ?? (ctx.row?.category_lines as Record<string, unknown> | undefined) ?? {};
}

/** Six amount fields (3 × 2) in place of the JSON `{category: amount}`, with their sum against the total budget. */
function BudgetLines({ v, ctx }: { v: Values; ctx: FormContext }) {
  const lines = budgetLines(v, ctx);
  const sum = BUDGET_CATEGORIES.reduce((acc, [code]) => acc + n(lines[code]), 0);
  const total = n(v.total_budget);
  const left = total - sum;
  return (
    <div className="form-section">
      <h3 className="section-title">{tr("По категории")}</h3>
      <div className="form-grid">
        {BUDGET_CATEGORIES.map(([code, label]) => (
          <div className="w-6" key={code}>
            <Field label={label} htmlFor={`budget-${code}`}>
              <DecimalInput id={`budget-${code}`} value={lines[code] ?? ""}
                onChange={(x) => ctx.set?.({ lines: { ...lines, [code]: x ?? "0.00" } })} />
            </Field>
          </div>
        ))}
      </div>
      <p className="small muted" aria-live="polite" style={{ margin: 0 }}>
        {tr("Збир по категории")}: <strong>{formatMoney(sum)} MKD</strong>
        {total > 0 ? (
          left >= 0
            ? <> · {tr("нераспоредено")} {formatMoney(left)} MKD</>
            : <span className="tone-danger"> · {tr("над вкупниот буџет за")} {formatMoney(-left)} MKD</span>
        ) : null}
      </p>
    </div>
  );
}

const budget: FormBehaviour = {
  // in halves like the employee: the project across, its total and alert threshold side by side; the six categories
  // two to a row under it; the notes below
  sections: [
    { title: tr("Буџет"), fields: ["project", "total_budget", "alert_threshold"] },
    { title: tr("Белешки"), fields: ["notes"] },
  ],
  widths: { project: "w-12", total_budget: "w-6", alert_threshold: "w-6", notes: "w-12" },
  hidden: (name) => name === "lines",
  panels: [{ after: tr("Буџет"), render: (v, ctx) => <BudgetLines v={v} ctx={ctx} /> }],
};

export const PROJECT_FORMS: Record<string, FormBehaviour> = {
  "projects.diary_entries": diaryEntry,
  "projects.measurement_pages": measurementPage,
  "projects.boq_items": boqItem,
  "projects.certificates": certificate,
  "projects.diary_books": diaryBook,
  "projects.boqs": boq,
  "projects.measurement_books": measurementBook,
  "budget.budgets": budget,
};
