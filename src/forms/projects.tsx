/** Project documents as the reference app fills them in: a diary page numbered after the last one, shift hours
 * worked out from the times (with the standard shifts one click away), the worked BOQ items of the project with
 * their own titles for the print; a construction-book page whose BOQ items follow the chosen section, filled from
 * the item (ordinal, agreed quantity, unit, price, description) with the quantity carried over from earlier pages,
 * value and running total, and its content as formatted text; a certificate started from the project. */
import { Button } from "@/components/ui";
import { formatMoney, formatNumber } from "@/lib/format";
import { tr } from "@/i18n";

import { blank, idOf, n, type FormBehaviour, type FormContext, type Values } from "./behaviour";

const bookProject = (ctx: FormContext) => idOf((ctx.data.book as Values | undefined)?.project);
const bookLookup = (endpoint: string) => ({
  name: "book", url: (v: Values) => (idOf(v.book) ? `/projects/${endpoint}/${idOf(v.book)}/` : null),
});
const nextPage = (endpoint: string) => ({
  name: "next",
  url: (v: Values, ctx: FormContext) => (ctx.creating && idOf(v.book) ? `/projects/${endpoint}/next-page/` : null),
  query: (v: Values) => ({ book: idOf(v.book) }),
  apply: (data: unknown, v: Values) => (blank(v.page) ? { page: (data as { page: number }).page } : undefined),
});

/** Hours of a shift on one day; none when the end is not after the start (as the server). */
export function shiftHours(from: unknown, to: unknown): string | null {
  if (!from || !to) return null;
  const [fh, fm] = String(from).split(":").map(Number);
  const [th, tm] = String(to).split(":").map(Number);
  const mins = th * 60 + tm - (fh * 60 + fm);
  return mins > 0 ? (mins / 60).toFixed(2) : null;
}

const SHIFTS: [number, string, string][] = [[1, "08:00", "16:00"], [2, "16:00", "00:00"], [3, "00:00", "08:00"]];

interface BoqRow { id: number; number: string; title: string }

function ItemTitles({ v, ctx }: { v: Values; ctx: FormContext }) {
  const chosen = (Array.isArray(v.worked_items) ? v.worked_items : []).map(idOf).filter((x): x is number => x !== null);
  if (!chosen.length) return null;
  const items = new Map(((ctx.data.items as { results: BoqRow[] } | undefined)?.results ?? []).map((i) => [i.id, i]));
  const titles = (v.item_titles as Record<string, string> | undefined) ?? {};
  return (
    <div className="stack-sm">
      <p className="small muted">{tr("Наслов за печатење на секоја работена ставка (може да се скрати или прилагоди).")}</p>
      {chosen.map((id) => {
        const item = items.get(id);
        return (
          <div key={id} className="row-tight" style={{ alignItems: "flex-start" }}>
            <span className="num strong" style={{ minWidth: 48 }}>{item?.number ?? `#${id}`}</span>
            <textarea className="form-control" rows={2} aria-label={tr("Наслов за {0}", item?.number ?? id)}
              value={titles[String(id)] ?? item?.title ?? ""}
              onChange={(e) => ctx.set?.({ item_titles: { ...titles, [String(id)]: e.target.value } })} />
          </div>
        );
      })}
    </div>
  );
}

const diaryEntry: FormBehaviour = {
  sections: [
    { title: tr("Страна"), fields: ["book", "page", "date", "weather", "temp_min", "temp_max"] },
    { title: tr("Смени"), fields: ["shift1_from", "shift1_to", "shift1_hours", "shift2_from", "shift2_to", "shift2_hours",
      "shift3_from", "shift3_to", "shift3_hours"] },
    { title: tr("Броила"), fields: ["electricity_meter", "water_meter"] },
    { title: tr("Работени ставки"), fields: ["worked_items"] },
    { title: tr("Белешка"), fields: ["note"] },
  ],
  defaults: () => ({ date: new Date().toISOString().slice(0, 10) }),
  lookups: [
    bookLookup("diary-books"), nextPage("diary-entries"),
    {
      name: "items",
      url: (_v, ctx) => (bookProject(ctx) ? "/projects/boq-items/" : null),
      query: (_v, ctx) => ({ boq__project: bookProject(ctx)!, row_type: "ITEM", page_size: 500 }),
    },
  ],
  show: ["shift1_hours", "shift2_hours", "shift3_hours"],
  derive: (v, changed) => {
    const out: Values = {};
    for (const [i] of SHIFTS) {
      if (changed.length === 0 || changed.includes(`shift${i}_from`) || changed.includes(`shift${i}_to`)) {
        out[`shift${i}_hours`] = shiftHours(v[`shift${i}_from`], v[`shift${i}_to`]);
      }
    }
    return out;
  },
  hidden: (name) => name === "item_titles",
  filters: (name, _v, ctx) => (name === "worked_items" && bookProject(ctx) ? { boq__project: bookProject(ctx)!, row_type: "ITEM" } : undefined),
  panels: [
    {
      after: tr("Смени"),
      render: (_v, ctx) => (
        <div className="row-tight">
          {SHIFTS.map(([i, from, to]) => (
            <Button key={i} size="sm" onClick={() => ctx.set?.({ [`shift${i}_from`]: from, [`shift${i}_to`]: to })}>
              {tr("{0}. смена {1}–{2}", i, from, to)}
            </Button>
          ))}
        </div>
      ),
    },
    { after: tr("Работени ставки"), render: (v, ctx) => <ItemTitles v={v} ctx={ctx} /> },
  ],
};

interface Item { id: number; number: string; title: string; description: string; unit: string; unit_price: string | null; quantity: string | null }

const measurementPage: FormBehaviour = {
  sections: [
    { title: tr("Страна"), fields: ["book", "page", "month", "year"] },
    { title: tr("Ставка"), fields: ["section", "boq_item", "ordinal", "item_description", "agreed_quantity", "unit",
      "unit_price", "quantity", "value", "carried", "cumulative"] },
    { title: tr("Пресметка"), fields: ["content", "attachment"] },
  ],
  defaults: () => {
    const d = new Date();
    return { month: d.getMonth() + 1, year: d.getFullYear() };
  },
  lookups: [
    bookLookup("measurement-books"), nextPage("measurement-pages"),
    {
      name: "carry",
      url: (_v, ctx) => (bookProject(ctx) ? `/projects/projects/${bookProject(ctx)}/measurement-carry-over/` : null),
      query: (_v, ctx) => (ctx.row ? { exclude_page: Number(ctx.row.id) } : undefined),
    },
    {
      name: "item",
      url: (v) => (idOf(v.boq_item) ? `/projects/boq-items/${idOf(v.boq_item)}/` : null),
      // the chosen item fills the page (reference stavkaSelect change)
      apply: (data, v, ctx) => {
        if (!ctx.touched.has("boq_item")) return undefined;
        const i = data as Item;
        return { ordinal: i.number, agreed_quantity: i.quantity, unit: i.unit, unit_price: i.unit_price,
          ...(blank(v.item_description) ? { item_description: i.description || i.title } : {}) };
      },
    },
  ],
  derive: (_v, changed) => (changed.includes("section") ? { boq_item: null } : undefined),
  filters: (name, v, ctx) => {
    const project = bookProject(ctx);
    if (!project) return undefined;
    if (name === "section") return { boq__project: project, row_type: "SECTION" };
    if (name === "boq_item") return idOf(v.section) ? { parent: idOf(v.section)!, row_type: "ITEM" } : { boq__project: project, row_type: "ITEM" };
    return undefined;
  },
  virtual: [
    { name: "value", label: tr("Вредност"), compute: (v) => formatMoney(n(v.quantity) * n(v.unit_price)) },
    { name: "carried", label: tr("Пренос од претходни страни"),
      compute: (v, ctx) => formatNumber((ctx.data.carry as Record<string, string> | undefined)?.[String(idOf(v.boq_item))] ?? 0, 3) },
    { name: "cumulative", label: tr("Вкупно со пренос"),
      compute: (v, ctx) => formatNumber(n((ctx.data.carry as Record<string, string> | undefined)?.[String(idOf(v.boq_item))]) + n(v.quantity), 3) },
  ],
  rich: ["content"],
  hints: (v) => (n(v.agreed_quantity) > 0 && n(v.quantity) > n(v.agreed_quantity)
    ? { quantity: { tone: "warning", text: tr("Поголемо од договорената количина.") } } : {}),
};

interface CertDefaults { number: number; contractor_name: string; director: string; vat_number: string; bank_account: string;
  engineers: { id: number; name: string }[] }

const certificate: FormBehaviour = {
  defaults: () => ({ date: new Date().toISOString().slice(0, 10) }),
  lookups: [{
    name: "defaults",
    url: (v, ctx) => (ctx.creating && idOf(v.project) ? `/projects/projects/${idOf(v.project)}/certificate-defaults/` : null),
    // number after the last certificate, the company's name, director, VAT number and bank (reference situacija_create)
    apply: (data, v) => {
      const d = data as CertDefaults;
      const out: Values = { number: d.number };
      for (const f of ["contractor_name", "director", "vat_number", "bank_account"] as const) if (blank(v[f]) && d[f]) out[f] = d[f];
      if (blank(v.representative) && d.engineers.length) out.representative = d.engineers[0].name;
      return out;
    },
  }],
  filters: (name, v) => (name === "measurement_book" && idOf(v.project) ? { project: idOf(v.project)! } : undefined),
};

export const PROJECT_FORMS: Record<string, FormBehaviour> = {
  "projects.diary_entries": diaryEntry,
  "projects.measurement_pages": measurementPage,
  "projects.certificates": certificate,
};
