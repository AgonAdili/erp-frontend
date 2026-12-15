/** Create / edit form for any resource, from its metadata (shown in a dialog, as every form is): fields grouped into
 * titled sections with the required ones first, the required note at the top, an error summary on a failed save that
 * links to each field, Ctrl+S, and "Имате незачувани промени" before leaving. Server validation errors land on their
 * fields; a version conflict (409) offers the latest version. */
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { Link, UNSAFE_DataRouterContext, useBlocker, useNavigate } from "react-router-dom";

import { api, ApiError } from "@/api/client";
import type { FieldMeta, ResourceMeta, Row } from "@/api/types";
import { FieldInput } from "@/components/inputs";
import { RowsEditor, rowsPayload } from "@/components/rows";
import { useSession } from "@/auth/session";
import { useEntity } from "@/app/prefs";
import { Alert, Button, Field, Kbd, Modal, useConfirm, useToast } from "@/components/ui";
import { t } from "@/i18n/mk";
import { formatNumber } from "@/lib/format";
import { routeFor, useSave } from "@/meta/hooks";

import { FORM_BEHAVIOURS } from "@/forms";
import { RichText } from "@/forms/RichText";
import { AvatarInput } from "@/forms/Avatar";
import { virtualMeta, type FormContext, type Patch, type Values } from "@/forms/behaviour";

import { AllocationEditor, ALLOCATIONS } from "./allocations";
import { tr } from "@/i18n";

const HIDDEN = new Set(["id", "version", "created_at", "updated_at", "created_by", "updated_by", "_label"]);

export function editableFields(meta: ResourceMeta): FieldMeta[] {
  const fields = meta.fields.filter((f) => !HIDDEN.has(f.name) && !f.read_only);
  // nested rows (lines, allocations) after the header fields, whatever the serializer order
  return [...fields.filter((f) => f.type !== "rows"), ...fields.filter((f) => f.type === "rows")];
}

function widthOf(f: FieldMeta): string {
  switch (f.type) {
    case "text": case "json": case "m2m": case "rows": return "w-12";
    case "multichoice": return "w-6";
    case "date": case "time": case "integer": case "decimal": return "w-3";
    case "datetime": return "w-3";
    case "boolean": return "w-3";
    case "file": case "upload": return "w-6";
    case "string": return (f.max_length ?? 0) > 200 ? "w-8" : "";
    default: return "";
  }
}

type SectionKey = "main" | "dates" | "amounts" | "options" | "files" | "notes";
const SECTION_TITLES: Record<SectionKey, string> = {
  main: tr("Основни податоци"), dates: tr("Датуми и рокови"), amounts: tr("Износи и количини"), options: tr("Опции"), files: tr("Документи"), notes: tr("Опис и белешки"),
};

function sectionOf(f: FieldMeta): SectionKey {
  if (f.required && !["text", "json", "file", "upload", "boolean"].includes(f.type)) return "main";
  if (f.type === "date" || f.type === "datetime" || f.type === "time") return "dates";
  if (f.type === "decimal" || f.type === "integer") return "amounts";
  if (f.type === "boolean") return "options";
  if (f.type === "file" || f.type === "upload") return "files";
  if (f.type === "text" || f.type === "json") return "notes";
  return "main";
}

function initialValues(fields: FieldMeta[], row?: Row): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const f of fields) {
    if (row && f.name in row) values[f.name] = row[f.name];
    else if (f.default !== undefined) values[f.name] = f.default;
    else if (f.type === "boolean") values[f.name] = false;
    else if (f.type === "m2m" || f.type === "rows" || f.type === "multichoice") values[f.name] = [];
    else values[f.name] = null;
  }
  return values;
}

function toPayload(fields: FieldMeta[], values: Record<string, unknown>, touched: Set<string>, creating: boolean) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (!creating && !touched.has(f.name)) continue;
    let v = values[f.name];
    if (v && typeof v === "object" && !Array.isArray(v) && f.type === "file") v = (v as { id: number }).id;
    if (f.type === "rows") v = rowsPayload(f, (v as Record<string, unknown>[]) ?? []);
    if (v === "" && (f.nullable || ["date", "datetime", "time", "decimal", "integer", "fk"].includes(f.type))) v = null;
    if (creating && (v === null || v === undefined) && !f.required) continue;
    out[f.name] = v;
  }
  return out;
}

/** Multipart body for records sent with a file (DMS registration); objects and lists as JSON strings. */
function toFormData(payload: Record<string, unknown>): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(payload)) {
    if (v === null || v === undefined) continue;
    if (v instanceof File) form.append(k, v);
    else if (Array.isArray(v)) v.forEach((x) => form.append(k, String(x)));
    else if (typeof v === "object") form.append(k, JSON.stringify(v));
    else form.append(k, String(v));
  }
  return form;
}

/** List filters of a dependent picker from the current form values (legal entity falls back to the default). */
export function dependentFilters(f: FieldMeta, values: Record<string, unknown>, defaultEntity?: number | null) {
  if (!f.depends_on) return undefined;
  const out: Record<string, string | number> = {};
  for (const [param, source] of Object.entries(f.depends_on)) {
    const v = values[source] ?? (source === "legal_entity" ? defaultEntity : null);
    if (v !== null && v !== undefined && v !== "") out[param] = typeof v === "object" ? (v as { id: number }).id : (v as string | number);
  }
  return out;
}

/** "Имате незачувани промени" with [Остани] [Отфрли промени] (needs the data router; skipped in isolated tests). */
function LeaveGuard({ when }: { when: boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!when) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [when]);
  if (blocker.state !== "blocked") return null;
  return (
    <Modal size="sm" title={t.leaveTitle} onClose={() => blocker.reset?.()}
      footer={<>
        <Button autoFocus onClick={() => blocker.reset?.()}>{t.stay}</Button>
        <Button variant="danger-solid" onClick={() => blocker.proceed?.()}>{t.leave}</Button>
      </>}>
      <p style={{ color: "var(--ea-text-2)" }}>{t.leaveText}</p>
    </Modal>
  );
}

/** Every record is added and edited in a dialog, as the employee is: a large dialog over the page with the form's
 * sections; closing it with something typed asks first. Saved, it calls `onSaved` (which closes it) or else `onClose`. */
export function ResourceFormDialog({ title, onClose, onSaved, ...form }: Omit<Parameters<typeof ResourceForm>[0], "compact" | "onCancel" | "onDirtyChange" | "onSaved"> & {
  title: ReactNode;
  onClose: () => void;
  onSaved?: (row: Row) => void;
}) {
  const { confirm, dialog } = useConfirm();
  const dirty = useRef(false);
  const close = async (force = false) => {
    if (!force && dirty.current && !(await confirm({ title: t.leaveTitle, text: t.leaveText, confirmLabel: t.leave, danger: true }))) return;
    dirty.current = false;
    onClose();
  };
  return (
    <>
      <Modal size="lg" title={title} onClose={() => void close()}>
        <ResourceForm {...form} compact onCancel={() => void close()} onDirtyChange={(d) => { dirty.current = d; }}
          onSaved={(saved) => { dirty.current = false; if (onSaved) onSaved(saved); else onClose(); }} />
      </Modal>
      {dialog}
    </>
  );
}

export function ResourceForm({
  meta, row, onSaved, onCancel, defaults, compact, submitTo, locked, submitLabel, onDirtyChange, hideFields,
}: {
  meta: ResourceMeta;
  row?: Row;
  onSaved?: (row: Row) => void;
  onCancel?: () => void;
  defaults?: Record<string, unknown>;
  /** In a dialog or drawer: no sticky bar, two fields to a row. */
  compact?: boolean;
  /** Send the form somewhere else than the resource (an action that creates this record, e.g. closing a travel
   * order creates its daily report). */
  submitTo?: (data: Record<string, unknown>) => Promise<Row>;
  /** Fields shown but not editable (set by the page). */
  locked?: string[];
  submitLabel?: string;
  /** Told when the form gets / loses unsaved changes (a dialog asks before closing). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Fields the context sets (a parent record): sent, not shown. */
  hideFields?: string[];
}) {
  const creating = !row;
  const behaviour = FORM_BEHAVIOURS[meta.key];
  const fields = useMemo(() => editableFields(meta), [meta]);
  // read-only fields the behaviour shows live (worked out on the page, saved by the server)
  const shown = useMemo(() => meta.fields.filter((f) => f.read_only && behaviour?.show?.includes(f.name)), [meta, behaviour]);
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const start: Values = { ...initialValues(fields, row), ...initialValues(shown, row) };
    const ctx0: FormContext = { creating, row, data: {}, touched: new Set(Object.keys(defaults ?? {})), linked: new Set(Object.keys(defaults ?? {})) };
    const first = { ...start, ...(creating ? behaviour?.defaults?.(ctx0) : undefined), ...defaults };
    return { ...first, ...(behaviour?.derive?.(first, [], ctx0) ?? {}) };
  });
  const [touched, setTouched] = useState<Set<string>>(() => new Set(Object.keys(defaults ?? {})));
  const [dirty, setDirty] = useState(false);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError] = useState<ApiError | null>(null);
  const save = useSave(meta.endpoint);
  const [posting, setPosting] = useState(false);
  const pending = save.isPending || posting;
  const { session } = useSession();
  const myEntities = session?.access?.entities ?? [];
  // the company chosen in the top bar owns every record made or edited here (the server takes it from the
  // request); a picker for another company would only be refused
  const activeEntity = useEntity();
  const pickEntity = myEntities.length > 1 && activeEntity === null;
  const navigate = useNavigate();
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const dataRouter = useContext(UNSAFE_DataRouterContext);

  // server look-ups of the behaviour (vehicle meters, payroll preview …), loaded again when their inputs change
  const lookups = behaviour?.lookups ?? [];
  // look-ups may use what other look-ups returned on the previous render (a work order's date for a conflict check)
  const lastData = useRef<Record<string, unknown>>({});
  const linked = useMemo(() => new Set(Object.keys(defaults ?? {})), []); // eslint-disable-line react-hooks/exhaustive-deps
  const baseCtx: FormContext = { creating, row, data: lastData.current, touched, linked };
  const lookupKeys = lookups.map((l) => {
    const url = l.url(values, baseCtx);
    return url ? { url, query: l.query?.(values, baseCtx) } : null;
  });
  const results = useQueries({
    queries: lookups.map((l, i) => ({
      queryKey: ["form-lookup", l.name, lookupKeys[i]],
      queryFn: () => api.get<unknown>(lookupKeys[i]!.url, lookupKeys[i]!.query),
      enabled: Boolean(lookupKeys[i]),
      staleTime: 15_000,
    })),
  });
  const data: Record<string, unknown> = {};
  lookups.forEach((l, i) => { data[l.name] = lookupKeys[i] ? results[i].data : undefined; });
  lastData.current = data;
  const ctx: FormContext = { ...baseCtx, data, set: (patch) => apply(patch, true) };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const valuesRef = useRef(values);
  valuesRef.current = values;

  /** Set values (a person's change or an auto-fill), then let the behaviour work out what follows. */
  const apply = (next: Patch, byPerson: boolean) => {
    const merged = { ...valuesRef.current, ...next };
    const derived = behaviour?.derive?.(merged, Object.keys(next), ctxRef.current) ?? {};
    const all = { ...next, ...derived };
    const changed = Object.keys(all).filter((k) => valuesRef.current[k] !== all[k]);
    if (!changed.length) return;
    const out = { ...valuesRef.current, ...all };
    valuesRef.current = out;
    setValues(out);
    setTouched((s) => { const n = new Set(s); changed.forEach((k) => n.add(k)); return n; });
    if (byPerson || !creating) setDirty(true);
  };

  // each look-up result is applied once (auto-fill); a result can also change what `derive` works out
  const appliedRef = useRef<Record<string, string>>({});
  useEffect(() => {
    lookups.forEach((l, i) => {
      const key = JSON.stringify(lookupKeys[i]);
      const d = results[i]?.data;
      if (!lookupKeys[i] || d === undefined || appliedRef.current[l.name] === key) return;
      appliedRef.current[l.name] = key;
      apply(l.apply?.(d, valuesRef.current, ctxRef.current) ?? {}, false);
    });
  });

  /** Set a field; clear the pickers that depend on it; copy `fills` from the picked row. */
  const change = (f: FieldMeta, v: unknown, picked?: Row) => {
    const next: Record<string, unknown> = { [f.name]: v };
    for (const other of fields) {
      if (other !== f && Object.values(other.depends_on ?? {}).includes(f.name) && values[other.name] != null) next[other.name] = null;
    }
    if (picked) for (const [target, attr] of Object.entries(f.fills ?? {})) {
      if (picked[attr] !== undefined && picked[attr] !== null && picked[attr] !== "") next[target] = picked[attr];
    }
    apply(next, true);
  };
  const setRows = (name: string, v: unknown) => apply({ [name]: v }, true);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (pending) return;
    setError(null);
    const blocking = Object.entries(behaviour?.hints?.(values, ctx) ?? {})
      .filter(([name, h]) => h?.block && !behaviour?.hidden?.(name, values, ctx));
    if (blocking.length) {
      toast(tr("Поправете ги означените полиња."), "danger");
      formRef.current?.querySelector<HTMLElement>(`#fld-${blocking[0][0]}`)?.focus();
      return;
    }
    try {
      const payload = toPayload(fields, values, touched, creating);
      let saved: Row;
      if (submitTo) {
        setPosting(true);
        try { saved = await submitTo(payload); } finally { setPosting(false); }
      } else {
        saved = await save.mutateAsync({
          id: row?.id,
          data: Object.values(payload).some((v) => v instanceof File) ? toFormData(payload) : payload,
          version: row?.version,
        });
      }
      setDirty(false);
      const name = String(saved._label ?? "");
      toast(creating ? tr("Записот е зачуван.") : tr("Промените се зачувани."), "success", name ? { description: name } : undefined);
      // let the guard see the clean state before the caller navigates
      window.setTimeout(() => {
        if (onSaved) onSaved(saved);
        else navigate(`${routeFor(meta.endpoint)}/${saved.id}`, { replace: true });
      }, 0);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err);
        window.setTimeout(() => {
          summaryRef.current?.focus();
          summaryRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        }, 30);
      } else {
        toast(String(err), "danger");
      }
    }
  };

  // Ctrl/Cmd+S saves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (!formRef.current?.isConnected) return;
        e.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // a field the person can see carries its own error; any other error (a field hidden by the form, the company
  // when there is nothing to choose, the photo, a non-field rule) is spelled out in the alert with its label
  const hide = new Set(hideFields ?? []);
  const visible = (f: FieldMeta) => !f.hidden && !hide.has(f.name) && !behaviour?.hidden?.(f.name, values, ctx)
    && !(f.name === "legal_entity" && f.type === "fk" && !pickEntity) && f.name !== behaviour?.avatar?.field;
  const fieldErrorNames = new Set(Object.keys(error?.errors ?? {}).filter((k) => fields.some((f) => f.name === k && visible(f))));
  const generalErrors = error
    ? Object.entries(error.errors).filter(([k]) => !fieldErrorNames.has(k)).flatMap(([k, v]) => {
      const f = fields.find((x) => x.name === k);
      const msgs = (Array.isArray(v) ? v : [v]).map((m) => (typeof m === "string" ? m : JSON.stringify(m)));
      return f ? msgs.map((m) => `${f.label}: ${m}`) : msgs;
    })
    : [];
  // listed in the summary with a link to the field
  const fieldErrors = fields.filter((f) => fieldErrorNames.has(f.name));
  const hasRequired = fields.some((f) => visible(f) && f.required && !f.nullable);

  const hints = behaviour?.hints?.(values, ctx) ?? {};
  const widths = (typeof behaviour?.widths === "function" ? behaviour.widths(values, ctx) : behaviour?.widths) ?? {};
  const virtuals = new Map((behaviour?.virtual ?? []).map((v) => [v.name, v]));

  const renderField = (f0: FieldMeta): ReactNode => {
    if (behaviour?.hidden?.(f0.name, values, ctx)) return null;
    const mustFill = Boolean(behaviour?.required?.(f0.name, values, ctx));
    // a choice list from the form (a text field becomes a picker of server values, e.g. BOQ positions)
    const narrowed = f0.type === "choice" || f0.type === "string" || f0.type === "fk" ? behaviour?.choices?.(f0.name, values, ctx) : undefined;
    // descriptions of the options, from the form (a copy: the field metadata is shared)
    const decorate = behaviour?.options?.[f0.name];
    // help "" from the form removes the server's description
    const fm: FieldMeta = behaviour?.labels?.[f0.name] || behaviour?.help?.[f0.name] !== undefined || mustFill || narrowed || decorate
      ? { ...f0, label: behaviour?.labels?.[f0.name] ?? f0.label, help_text: behaviour?.help?.[f0.name] ?? f0.help_text,
        required: f0.required || mustFill, nullable: mustFill ? false : f0.nullable,
        choices: (narrowed ?? f0.choices)?.map((c) => (decorate ? { ...c, ...decorate[String(c.value)] } : c)),
        type: narrowed ? "choice" : f0.type }
      : f0;
    // a retired option is offered only when it is already the value
    const f: FieldMeta = fm.choices?.some((c) => c.retired)
      ? { ...fm, choices: fm.choices.filter((c) => !c.retired || String(c.value) === String(values[f0.name] ?? "")) }
      : fm;
    const id = `fld-${f.name}`;
    const hint = hints[f.name];
    const err = error?.fieldError(f.name) ?? (hint && (hint.tone === "danger" || hint.block) ? hint.text as string : undefined);
    const helpNode: ReactNode = hint && !(hint.tone === "danger" || hint.block)
      ? <span className={hint.tone === "warning" ? "tone-warning" : undefined}>{hint.text}</span>
      : f.help_text || undefined;
    const virtual = virtuals.get(f.name);
    if (virtual) {
      const raw = virtual.compute(values, ctx);
      const text = raw === null || raw === undefined || raw === ""
        ? "" : `${typeof raw === "number" ? formatNumber(raw, virtual.places ?? 2) : String(raw)}${virtual.suffix ? ` ${virtual.suffix}` : ""}`;
      const numeric = (virtual.type ?? "decimal") === "decimal" || virtual.type === "integer";
      return (
        <div key={f.name} className={widths[f.name] ?? (compact ? "w-6" : widthOf(f))}>
          <Field label={f.label} help={helpNode} htmlFor={id}>
            <input id={id} className={`form-control${numeric ? " num" : ""}`} readOnly tabIndex={-1} value={text}
              placeholder={virtual.placeholder} />
          </Field>
        </div>
      );
    }
    if (f.name === "legal_entity" && f.type === "fk") {
      // no company yet: say so where the field would be (a record cannot be saved without one)
      if (!myEntities.length) {
        return (
          <div key={f.name} className="w-12">
            <Alert tone="warning" title={f.label}>
              {tr("Нема внесено правно лице (компанија), а секој запис мора да припаѓа на едно.")}{" "}
              <Link to="/org/legal-entities/new">{tr("Внесете го правното лице")}</Link>
            </Alert>
          </div>
        );
      }
      // the user's own companies; with one there is nothing to choose (the server applies the default)
      if (!pickEntity) return null;
      return (
        <div key={f.name} className={compact ? "w-6" : widthOf(f)}>
          <Field label={f.label} htmlFor={id} error={err} required>
            <select id={id} name={f.name} className="form-control" value={String(values[f.name] ?? session?.access?.default_entity_id ?? "")}
              onChange={(e) => change(f, Number(e.target.value))}>
              {myEntities.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
        </div>
      );
    }
    const rowErrors = (error?.errors as Record<string, unknown> | undefined)?.[f.name];
    if (f.type === "rows" && f.name === "allocations" && ALLOCATIONS[meta.key]) {
      return (
        <div key={f.name}>
          <AllocationEditor spec={ALLOCATIONS[meta.key]} values={values} value={(values[f.name] as Record<string, unknown>[]) ?? []}
            errors={rowErrors} onChange={(v) => setRows(f.name, v)} />
        </div>
      );
    }
    if (f.type === "rows") {
      return (
        <div key={f.name} className="w-12">
          {f.help_text ? <p className="small muted" style={{ marginBottom: 8 }}>{f.help_text}</p> : null}
          <RowsEditor field={f} value={(values[f.name] as Record<string, unknown>[]) ?? []}
            errors={(error?.errors as Record<string, unknown> | undefined)?.[f.name]}
            derive={behaviour?.rows?.[f.name]} show={behaviour?.show}
            filters={(col) => behaviour?.filters?.(`${f.name}.${col}`, values, ctx)}
            onChange={(v) => setRows(f.name, v)} />
          {typeof (error?.errors as Record<string, unknown> | undefined)?.[f.name] === "string" || (Array.isArray(error?.errors?.[f.name]) && typeof error?.errors?.[f.name]?.[0] === "string")
            ? <div className="ea-field"><span className="error">{String(error?.errors?.[f.name]?.[0] ?? error?.errors?.[f.name])}</span></div> : null}
        </div>
      );
    }
    const input = behaviour?.rich?.includes(f.name) ? (
      <RichText id={id} value={values[f.name]} disabled={f.read_only} onChange={(v) => change(f, v)} />
    ) : (
      <FieldInput id={id} field={f} value={values[f.name]} invalid={fieldErrorNames.has(f.name)}
        initialLabel={row ? (row[`${f.name}_label`] as string | undefined) : undefined}
        filters={{ ...dependentFilters(f, values, activeEntity ?? session?.access?.default_entity_id), ...behaviour?.filters?.(f.name, values, ctx) }}
        disabled={locked?.includes(f.name) || behaviour?.disabled?.(f.name, values, ctx)}
        placeholder={behaviour?.placeholders?.(f.name, values, ctx)}
        // a link field offered as a list sends its id as a number, as the picker does
        onChange={(v, picked) => change(f, f0.type === "fk" && narrowed && v !== null && v !== "" ? Number(v) : v, picked)} />
    );
    const width = widths[f.name] ?? (compact ? (["text", "json", "m2m", "file", "upload"].includes(f.type) ? "w-12" : "w-6") : widthOf(f));
    return (
      <div key={f.name} className={width}>
        {f.type === "boolean" ? (
          // an empty label line and a row as tall as an input: the switch sits level with the inputs beside it,
          // its help text below, in a page or a dialog alike; a switch alone on its row has nothing to line up with
          <div className="ea-field">
            {width === "w-12" ? null : <span className="form-label" aria-hidden>&nbsp;</span>}
            <div className="ea-switch-row">{input}</div>
            {err ? <span className="error" role="alert">{err}</span> : helpNode ? <span className="help">{helpNode}</span> : null}
          </div>
        ) : (
          <Field label={f.label} required={f.required && !f.nullable} help={helpNode} error={err} htmlFor={id}>
            {input}
          </Field>
        )}
      </div>
    );
  };

  // `hidden` fields are API helpers (filled from picked rows): sent, never shown
  const avatarField = behaviour?.avatar ? fields.find((f) => f.name === behaviour.avatar!.field) : undefined;
  const header = [...fields, ...shown, ...(behaviour?.virtual ?? []).map(virtualMeta)]
    .filter((f) => f.type !== "rows" && !f.hidden && !hide.has(f.name) && f !== avatarField);
  const nested = fields.filter((f) => f.type === "rows" && !f.hidden && !hide.has(f.name) && !behaviour?.hidden?.(f.name, values, ctx));
  let sections: [string, FieldMeta[], ReactNode?][];
  let useSections: boolean;
  if (behaviour?.sections) {
    // grouped by topic as the reference form does; anything not placed follows
    const byName = new Map(header.map((f) => [f.name, f]));
    const placed = new Set(behaviour.sections.flatMap((s) => s.fields));
    sections = behaviour.sections.map((s) => [s.title, s.fields.map((x) => byName.get(x)).filter(Boolean) as FieldMeta[], s.note] as [string, FieldMeta[], ReactNode?]);
    const rest = header.filter((f) => !placed.has(f.name));
    if (rest.length) sections.push([tr("Останати податоци"), rest]);
    const withPanel = new Set((behaviour.panels ?? []).map((p) => p.after));
    sections = sections.filter(([title, l]) => withPanel.has(title) || l.some((f) => !behaviour.hidden?.(f.name, values, ctx)));
    useSections = sections.length > 1;
  } else {
    // required fields first, then the rest
    const ordered = [...header.filter((f) => f.required), ...header.filter((f) => !f.required)];
    useSections = header.length > 6;
    sections = useSections
      ? (Object.keys(SECTION_TITLES) as SectionKey[]).map((k) => [SECTION_TITLES[k], ordered.filter((f) => sectionOf(f) === k)] as [string, FieldMeta[]]).filter(([, l]) => l.length)
      : [[SECTION_TITLES.main, ordered]];
  }
  const panelsAfter = (title?: string) => (behaviour?.panels ?? []).filter((p) => p.after === title)
    .map((p, i) => <div key={`panel-${title ?? "end"}-${i}`}>{p.render(values, ctx)}</div>);

  return (
    <form ref={formRef} className="form" onSubmit={submit} noValidate>
      {dataRouter && !compact ? <LeaveGuard when={dirty && !pending} /> : null}
      {hasRequired ? <p className="required-note">{t.requiredNote}</p> : null}
      {error?.status === 409 ? (
        <Alert tone="warning" title={tr("Записот е изменет во меѓувреме")}
          action={onCancel ? <Button size="sm" onClick={onCancel}>{tr("Прикажи ја најновата верзија")}</Button> : undefined}>
          {t.conflict}
        </Alert>
      ) : error ? (
        <div className="error-summary" role="alert" tabIndex={-1} ref={summaryRef}>
          <strong>{t.errorSummary}</strong>
          {fieldErrors.length || generalErrors.length ? (
            <ul>
              {generalErrors.map((g, i) => <li key={`g${i}`}>{g}</li>)}
              {fieldErrors.map((f) => <li key={f.name}><a href={`#fld-${f.name}`}>{f.label}: {error.fieldError(f.name)}</a></li>)}
            </ul>
          ) : <div>{error.message}</div>}
        </div>
      ) : null}
      {avatarField ? (
        <AvatarInput label={avatarField.label} value={values[avatarField.name]} name={behaviour!.avatar!.name(values)}
          disabled={avatarField.read_only} onChange={(v) => change(avatarField, v)} />
      ) : null}
      {sections.map(([title, list, note]) => (
        <section key={title} className="form-section" aria-label={useSections ? title : undefined}>
          {useSections ? <h3 className="section-title">{title}</h3> : null}
          {note ? <p className="small muted">{note}</p> : null}
          {list.some((f) => !behaviour?.hidden?.(f.name, values, ctx)) ? <div className="form-grid">{list.map(renderField)}</div> : null}
          {panelsAfter(title)}
        </section>
      ))}
      {nested.map((f) => (
        <section key={f.name} className="form-section">
          <h3 className="section-title">{f.label}</h3>
          <div className="form-grid">{renderField(f)}</div>
          {panelsAfter(f.name)}
        </section>
      ))}
      {panelsAfter(undefined)}
      <div className={compact ? "row form-actions" : "save-bar"} style={compact ? { justifyContent: "flex-end" } : undefined}>
        {!compact && dirty ? <span className="dirty">{t.unsaved}</span> : null}
        {!compact ? <span className="xs muted kbd-hint" style={{ marginLeft: dirty ? 8 : 0 }}><Kbd>Ctrl</Kbd> <Kbd>S</Kbd></span> : null}
        <span className="spacer" />
        <Button onClick={() => (onCancel ? onCancel() : navigate(-1))}>{t.cancel}</Button>
        <Button type="submit" variant="primary" busy={pending}>{submitLabel ?? behaviour?.submitLabel?.(ctx) ?? (creating ? t.save : t.saveChanges)}</Button>
      </div>
    </form>
  );
}
