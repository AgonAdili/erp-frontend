/** What a resource's form does while it is being filled in, beyond what the metadata describes: values worked out
 * from other fields, defaults, fields shown or locked by other fields, look-ups against the server (vehicle meters,
 * payroll preview), warnings under fields and live panels (totals, instalments). Keyed by the server's resource key;
 * `ResourceForm` reads it. The rules follow the reference forms' scripts field by field. */
import type { ReactNode } from "react";

import type { Query } from "@/api/client";
import type { Choice, FieldMeta, FieldType, Row } from "@/api/types";

export type Values = Record<string, unknown>;
export type Patch = Values;

export interface FormContext {
  creating: boolean;
  row?: Row;
  /** Results of `lookups`, by lookup name (undefined until loaded). */
  data: Record<string, unknown>;
  /** Fields the person (or a link default) has set in this form. */
  touched: ReadonlySet<string>;
  /** Fields set by the page that opened the form (the book a page is added to); empty when opened on its own. */
  linked?: ReadonlySet<string>;
  /** Set values from a panel (a map pin, a button); the rules run as for a person's change. */
  set?: (patch: Patch) => void;
}

export interface Hint {
  text: ReactNode;
  tone?: "danger" | "warning" | "info";
  /** Saving is refused while this hint is shown. */
  block?: boolean;
}

export interface Lookup {
  name: string;
  /** URL to load (under /api/v1), or null while the inputs are missing. */
  url: (values: Values, ctx: FormContext) => string | null;
  query?: (values: Values, ctx: FormContext) => Query | undefined;
  /** Patch applied once per new result (auto-fill). */
  apply?: (data: unknown, values: Values, ctx: FormContext) => Patch | undefined;
}

/** A value shown in the form that is not sent (worked out on the page). */
export interface VirtualField {
  name: string;
  label: string;
  type?: FieldType;
  places?: number;
  suffix?: string;
  compute: (values: Values, ctx: FormContext) => unknown;
  help?: string;
  /** Shown while there is no value (e.g. "—"). */
  placeholder?: string;
}

export interface Section {
  title: string;
  fields: string[];
  note?: ReactNode;
}

export type Width = "w-3" | "w-4" | "w-6" | "w-8" | "w-12";

export interface FormBehaviour {
  /** Fields grouped by topic, in order; fields not listed follow in a last section. */
  sections?: Section[];
  /** Values when a record is created (link defaults from the page still win). */
  defaults?: (ctx: FormContext) => Patch;
  /** Run after every change with the names that changed; returns values to set as well. */
  derive?: (values: Values, changed: string[], ctx: FormContext) => Patch | undefined;
  lookups?: Lookup[];
  /** Read-only fields of the resource to show (their value from the record or from `derive`). */
  show?: string[];
  virtual?: VirtualField[];
  hidden?: (name: string, values: Values, ctx: FormContext) => boolean;
  disabled?: (name: string, values: Values, ctx: FormContext) => boolean;
  /** Shown with a required mark (the server decides). */
  required?: (name: string, values: Values, ctx: FormContext) => boolean;
  hints?: (values: Values, ctx: FormContext) => Record<string, Hint | undefined>;
  /** Options of a choice field narrowed by the form (undefined = all); for a text or link field, a list to pick
   * from (a plain select). */
  choices?: (name: string, values: Values, ctx: FormContext) => Choice[] | undefined;
  /** Extra list filters for related pickers. */
  filters?: (name: string, values: Values, ctx: FormContext) => Query | undefined;
  labels?: Record<string, string>;
  /** Help under a field instead of the server's; "" shows none. */
  help?: Record<string, string>;
  /** Width of a field in the form grid, in a page and in a dialog alike (otherwise chosen by its type). */
  widths?: Record<string, Width> | ((values: Values, ctx: FormContext) => Record<string, Width>);
  /** Text shown in an empty field (the empty option of a select). */
  placeholders?: (name: string, values: Values, ctx: FormContext) => string | undefined;
  /** The save button's wording (otherwise Save / Save changes). */
  submitLabel?: (ctx: FormContext) => string;
  /** A description per option of a choice field (its tooltip): field → option value → {hint}. */
  options?: Record<string, Record<string, Pick<Choice, "hint">>>;
  /** Panels placed after a section (by title) or at the end of the form; a section with a panel is shown even when
   * all its fields are hidden (a section that is only the panel). */
  panels?: { after?: string; render: (values: Values, ctx: FormContext) => ReactNode }[];
  /** The record's page shows its fields as the form's sections, each at its form width (every row full), and a
   * section holding the coordinates shows their map. */
  detailBySections?: boolean;
  /** Widths on the record's page where they differ from the form's (a field the form hides, such as the company). */
  detailWidths?: Record<string, Width>;
  /** A photo shown first in the form as a round picture; name = whose (initials until uploaded). */
  avatar?: { field: string; name: (values: Values) => string };
  /** Text fields edited as formatted text (HTML printed on documents). */
  rich?: string[];
  /** Per-row rules of nested rows (line totals): field name of the rows → derive for one row. */
  rows?: Record<string, (row: Values, changed: string) => Patch | undefined>;
}

// ---- helpers used by the module rules ----

/** Number from an input value; blank and junk are 0 (like the reference forms' toNum). */
export function n(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  const x = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(x) ? x : 0;
}

/** Decimal string with fixed places, as the inputs keep it. */
export function dec(x: number, places = 2): string {
  return (Number.isFinite(x) ? x : 0).toFixed(places);
}

/** The reference forms only auto-fill a field that is blank or zero. */
export function blank(v: unknown): boolean {
  return v === null || v === undefined || v === "" || n(v) === 0;
}

export function idOf(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object") return (v as { id?: number }).id ?? null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

export function changedAny(changed: string[], ...names: string[]): boolean {
  return names.some((x) => changed.includes(x));
}

/** A field for a virtual value (rendered read-only). */
export function virtualMeta(v: VirtualField): FieldMeta {
  return {
    name: v.name, label: v.label, type: v.type ?? "decimal", required: false, read_only: true, nullable: true,
    help_text: v.help ?? "", decimal_places: v.places,
  };
}
