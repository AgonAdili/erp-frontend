/** Bill of quantities (предмер) entered as in the reference editor (fleet_hr projects/predmer.html), for a project
 * and for an offer: the header with Rename; a toolbar (new section, new item, select all, delete selected, Excel
 * import, the grand total); rows sorted by number, a section with its description and Add item / Edit / Delete, an
 * item with Edit / Delete (or a double click); rapid entry in place: a new item opens with the next number of its
 * section and the cursor in the description, Tab through unit, quantity and price, Enter saves and opens the next
 * one, Esc cancels; N adds an item to the last section used, S a section; a click on a row ticks it, a ticked
 * section ticks its rows. */
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, Trash2, Upload, X } from "@/components/icons";

import { api, ApiError } from "@/api/client";
import type { Page, Row } from "@/api/types";
import { Button, Field, IconButton, Kbd, Modal, Panel, SkeletonRows, useConfirm, useToast } from "@/components/ui";
import { formatMoney, num } from "@/lib/format";
import { tr } from "@/i18n";

export interface BoqConfig {
  /** List / create endpoint of the rows, under /api/v1. */
  endpoint: string;
  /** Field linking a row to its BOQ and the BOQ's id. */
  link: string;
  linkId: number;
  /** Rows point at their section (projects) instead of by number only (offers). */
  parentField?: string;
  /** Offer rows carry a unit cost. */
  withCost?: boolean;
  /** Rows carry a version (If-Match). */
  versioned?: boolean;
  canEdit: boolean;
  title?: string;
  /** A project's BOQ: its record (title, description, file) to rename, and the project to import Excel into. */
  boq?: { id: number; projectId: number; projectName: string };
}

type BoqRow = Row & { row_type: "SECTION" | "ITEM"; number: string; title: string; description?: string; unit?: string;
  quantity?: string | null; unit_price?: string | null; unit_cost?: string | null; parent?: number | null };
interface BoqHeader { id: number; title: string; description: string; version?: number;
  source_file?: { id: number; name: string; url?: string | null } | number | null; source_file_label?: string }

/** Units offered while typing (the reference datalist); any other can be typed. */
export const UNITS = ["м1", "м2", "м3", "кг", "т", "ком", "парче", "пар", "комплет", "паушал", "час", "ден"];

/** Sort key of "II.3.10": numbers and Roman numerals by value, letters as text (reference naturalKey). */
export function naturalKey(num: string): string {
  const R: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  return (num || "").split(".").map((p0) => {
    const p = p0.trim();
    const n = parseInt(p, 10);
    if (!Number.isNaN(n)) return String(n).padStart(6, "0");
    const u = p.toUpperCase();
    if (u && [...u].every((c) => c in R)) {
      let t = 0, prev = 0;
      for (const c of [...u].reverse()) { const v = R[c]; t += v >= prev ? v : -v; prev = v; }
      if (t > 0) return String(t).padStart(6, "0");
    }
    return u;
  }).join(".");
}

/** Next item under a section: one more than the highest first part after the section's number. */
export function nextItemNumber(section: string, numbers: string[]): string {
  let max = 0;
  for (const n of numbers) {
    if (n.startsWith(`${section}.`)) {
      const first = parseInt(n.slice(section.length + 1).split(".")[0], 10);
      if (!Number.isNaN(first) && first > max) max = first;
    }
  }
  return section ? `${section}.${max + 1}` : String(max + 1);
}

export function nextSectionNumber(sections: string[]): string {
  const max = sections.reduce((m, s) => Math.max(m, parseInt(s.split(".")[0], 10) || 0), 0);
  return String(max + 1);
}

const sortRows = (rows: BoqRow[]) => [...rows].sort((a, b) => naturalKey(a.number).localeCompare(naturalKey(b.number)));
const inSection = (row: BoqRow, section: BoqRow) => row.number === section.number || row.number.startsWith(`${section.number}.`);
/** quantity × price, or none while either is missing (the reference total). */
const lineTotal = (r: { quantity?: unknown; unit_price?: unknown }) =>
  r.quantity === null || r.quantity === undefined || r.quantity === "" || r.unit_price === null || r.unit_price === undefined || r.unit_price === ""
    ? null : num(r.quantity) * num(r.unit_price);
const money = (v: unknown) => (v === null || v === undefined || v === "" ? <span className="muted">—</span> : formatMoney(v));
const decimalText = (v: string) => v.replace(",", ".").replace(/[^\d.-]/g, "");

interface Draft {
  id?: number; kind: "SECTION" | "ITEM"; number: string; title: string; unit: string; quantity: string; unit_price: string;
  unit_cost: string;
  /** The section a new item goes into (none: an item on its own, at the end). */
  section: BoqRow | null;
}

export function BoqEditor({ config }: { config: BoqConfig }) {
  const qc = useQueryClient();
  const key = useMemo(() => ["boq-editor", config.endpoint, config.linkId], [config.endpoint, config.linkId]);
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<Page<BoqRow>>(config.endpoint, { [config.link]: config.linkId, page_size: 1000 }),
  });
  const header = useQuery({
    queryKey: ["boq-header", config.boq?.id],
    queryFn: () => api.get<BoqHeader>(`/projects/boqs/${config.boq!.id}/`),
    enabled: Boolean(config.boq),
  });
  const rows = useMemo(() => sortRows(q.data?.results ?? []), [q.data]);
  const sections = rows.filter((r) => r.row_type === "SECTION");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [lastSection, setLastSection] = useState<BoqRow | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [editingSection, setEditingSection] = useState<BoqRow | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [importing, setImporting] = useState(false);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const numberInput = useRef<HTMLInputElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);

  // where the cursor goes: a new item → its description (the number is filled in); a new section → its number;
  // a row being changed → its description, selected
  const focusKey = draft ? `${draft.kind}-${draft.id ?? "new"}-${draft.section?.id ?? "none"}-${rows.length}` : "";
  useEffect(() => {
    if (!draft) return;
    if (draft.kind === "SECTION" && !draft.id) { numberInput.current?.focus(); numberInput.current?.select(); return; }
    titleInput.current?.focus();
    if (draft.id) titleInput.current?.select();
  }, [focusKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const putRows = (fn: (list: BoqRow[]) => BoqRow[]) =>
    qc.setQueryData<Page<BoqRow>>(key, (old) => (old ? { ...old, results: fn(old.results), count: fn(old.results).length } : old));
  const reload = () => qc.invalidateQueries({ queryKey: key });
  /** The deepest section whose number this number continues. */
  const sectionFor = (number: string, list: BoqRow[] = rows) =>
    [...list].filter((s) => s.row_type === "SECTION" && s.number !== number && number.startsWith(`${s.number}.`))
      .sort((a, b) => b.number.length - a.number.length)[0] ?? null;

  const cancel = () => { setDraft(null); setInvalid(new Set()); };
  const openItem = (section: BoqRow | null, list: BoqRow[] = rows) => {
    setLastSection(section);
    setInvalid(new Set());
    setDraft({ kind: "ITEM", number: section ? nextItemNumber(section.number, list.map((r) => r.number)) : "", title: "", unit: "",
      quantity: "", unit_price: "", unit_cost: "", section });
  };
  const openSection = () => {
    setInvalid(new Set());
    setDraft({ kind: "SECTION", number: nextSectionNumber(sections.map((s) => s.number)), title: "", unit: "", quantity: "",
      unit_price: "", unit_cost: "", section: null });
  };
  const openEdit = (r: BoqRow) => {
    if (!config.canEdit) return;
    setInvalid(new Set());
    setDraft({ id: r.id as number, kind: "ITEM", number: r.number, title: r.title, unit: r.unit ?? "", quantity: r.quantity ?? "",
      unit_price: r.unit_price ?? "", unit_cost: r.unit_cost ?? "", section: sectionFor(r.number) });
  };

  const save = async () => {
    if (!draft || busy) return;
    const missing = new Set<string>();
    if (!draft.number.trim()) missing.add("number");
    if (!draft.title.trim()) missing.add("title");
    setInvalid(missing);
    if (missing.size) return;
    const body: Record<string, unknown> = { [config.link]: config.linkId, row_type: draft.kind, number: draft.number.trim(),
      title: draft.title.trim() };
    if (draft.kind === "ITEM") {
      Object.assign(body, { unit: draft.unit.trim(), quantity: draft.quantity || null, unit_price: draft.unit_price || null });
      if (config.withCost) body.unit_cost = draft.unit_cost || null;
      if (config.parentField) {
        const current = rows.find((r) => r.id === draft.id);
        // a new item belongs to its section; a changed number moves it under the section it now continues
        if (!draft.id) body[config.parentField] = draft.section?.id ?? null;
        else if (current && current.number !== body.number) body[config.parentField] = sectionFor(String(body.number))?.id ?? null;
      }
    }
    setBusy(true);
    try {
      if (draft.id) {
        const current = rows.find((r) => r.id === draft.id);
        const saved = await api.patch<BoqRow>(`${config.endpoint}${draft.id}/`, body, config.versioned ? (current?.version as number) : undefined);
        putRows((list) => list.map((r) => (r.id === saved.id ? saved : r)));
        cancel();
      } else {
        const saved = await api.post<BoqRow>(config.endpoint, body);
        const next = sortRows([...rows, saved]);
        putRows((list) => [...list, saved]);
        if (draft.kind === "ITEM") {
          // rapid entry: the next item of the same section opens at once
          const section = draft.section ?? lastSection;
          if (section) openItem(section, next); else cancel();
        } else {
          setLastSection(saved);
          cancel();
        }
      }
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), "danger");
    } finally {
      setBusy(false);
    }
  };

  const toggle = (r: BoqRow, on: boolean) => setChecked((s) => {
    const n = new Set(s);
    const affected = r.row_type === "SECTION" ? rows.filter((x) => inSection(x, r)) : [r];
    affected.forEach((x) => (on ? n.add(x.id as number) : n.delete(x.id as number)));
    return n;
  });
  const allChecked = rows.length > 0 && rows.every((r) => checked.has(r.id as number));
  const toggleAll = () => setChecked(allChecked ? new Set() : new Set(rows.map((r) => r.id as number)));
  /** A click on a row (not on its buttons or fields) ticks it. */
  const rowClick = (r: BoqRow) => (e: MouseEvent) => {
    if (!config.canEdit || (e.target as HTMLElement).closest("button, a, input, label, textarea, select")) return;
    toggle(r, !checked.has(r.id as number));
  };

  const removeIds = async (ids: number[]) => {
    const res = await api.post<{ failed?: { id: number; error: string }[] }>(`${config.endpoint}bulk/`, { action: "delete", ids });
    if (res.failed?.length) toast(res.failed.map((f) => f.error).join("; "), "danger");
    setChecked((s) => { const n = new Set(s); ids.forEach((id) => n.delete(id)); return n; });
    await reload();
  };
  const removeChecked = async () => {
    const ids = [...checked];
    if (!ids.length) { toast(tr("Нема избрани ставки.")); return; }
    if (!(await confirm({ title: tr("Да се избришат {0} избрани ставки?", ids.length), text: tr("Ако избравте секција, ќе се избришат и нејзините ставки."),
      danger: true, confirmLabel: tr("Избриши") }))) return;
    try { await removeIds(ids); } catch (e) { toast(e instanceof ApiError ? e.message : String(e), "danger"); }
  };
  const removeRow = async (r: BoqRow) => {
    const section = r.row_type === "SECTION";
    const ok = await confirm({
      title: section ? tr("Избриши секција") : tr("Избриши ставка"),
      text: section ? tr("Избришете ја секцијата „{0}“ и сите нејзини ставки?", r.title) : tr("Избришете ја ставката „{0}“?", r.title),
      danger: true, confirmLabel: tr("Избриши"),
    });
    if (!ok) return;
    try { await removeIds(section ? rows.filter((x) => inSection(x, r)).map((x) => x.id as number) : [r.id as number]); }
    catch (e) { toast(e instanceof ApiError ? e.message : String(e), "danger"); }
  };

  // N: a new item in the last section used, S: a new section, Esc: cancel (not while typing or in a dialog)
  useEffect(() => {
    if (!config.canEdit) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("[role=dialog]")) return;
      if (e.key === "n" || e.key === "N") { e.preventDefault(); openItem(lastSection && rows.some((r) => r.id === lastSection.id) ? lastSection : null); }
      if (e.key === "s" || e.key === "S") { e.preventDefault(); openSection(); }
      if (e.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const keys = (e: KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); void save(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
  };
  const set = (patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setInvalid((s) => { const n = new Set(s); Object.keys(patch).forEach((k) => n.delete(k)); return n; });
  };
  const cols = config.withCost ? 9 : 8;
  const cls = (name: string) => `form-control sm${invalid.has(name) ? " invalid" : ""}`;

  const editorRow = (d: Draft) => (
    <tr key={`draft-${d.id ?? "new"}`} className="boq-inline" onKeyDown={keys}>
      <td />
      <td><input ref={numberInput} className={cls("number")} style={{ width: 70 }} aria-label={tr("Број")} placeholder={tr("Бр.")}
        aria-invalid={invalid.has("number") || undefined} value={d.number} onChange={(e) => set({ number: e.target.value })} /></td>
      {d.kind === "SECTION" ? (
        <td colSpan={cols - 3}>
          <input ref={titleInput} className={cls("title")} aria-label={tr("Назив")} placeholder={tr("Назив на секцијата…")}
            aria-invalid={invalid.has("title") || undefined} value={d.title} onChange={(e) => set({ title: e.target.value })} />
        </td>
      ) : (
        <>
          <td><input ref={titleInput} className={cls("title")} style={{ minWidth: 200 }} aria-label={tr("Опис / Назив")}
            placeholder={tr("Опис / Назив на ставката…")} aria-invalid={invalid.has("title") || undefined} value={d.title}
            onChange={(e) => set({ title: e.target.value })} /></td>
          <td><input className="form-control sm" list="boq-units" style={{ width: 70 }} aria-label={tr("Единица")} placeholder="м2"
            value={d.unit} onChange={(e) => set({ unit: e.target.value })} /></td>
          <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} aria-label={tr("Количина")} placeholder="0.00"
            value={d.quantity} onChange={(e) => set({ quantity: decimalText(e.target.value) })} /></td>
          {config.withCost ? <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} aria-label={tr("Трошок/ед.")}
            placeholder="0.00" value={d.unit_cost} onChange={(e) => set({ unit_cost: decimalText(e.target.value) })} /></td> : null}
          <td><input className="form-control sm num" inputMode="decimal" style={{ width: 100 }} aria-label={tr("Цена/ед.")} placeholder="0.00"
            value={d.unit_price} onChange={(e) => set({ unit_price: decimalText(e.target.value) })} /></td>
          <td className="num strong" aria-live="polite">{money(lineTotal(d))}</td>
        </>
      )}
      <td className="nowrap boq-actions">
        <IconButton label={tr("Зачувај")} icon={Check} size="sm" variant="primary" busy={busy} onClick={() => void save()} />
        <IconButton label={tr("Откажи")} icon={X} size="sm" onClick={cancel} />
      </td>
    </tr>
  );

  const ghost = (s: BoqRow) => (
    <tr key={`ghost-${s.id as number}`} className="boq-ghost">
      <td />
      <td colSpan={cols - 1}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => openItem(s)}>
          <Plus aria-hidden />{tr("Ставка во {0}", s.number)} <Kbd>N</Kbd>
        </button>
      </td>
    </tr>
  );
  const tick = (r: BoqRow) => (config.canEdit
    ? <td><input type="checkbox" aria-label={tr("Избери {0}", r.number)} checked={checked.has(r.id as number)} onChange={(e) => toggle(r, e.target.checked)} /></td>
    : <td />);

  const body: ReactNode[] = [];
  rows.forEach((r, i) => {
    const on = checked.has(r.id as number) ? " is-checked" : "";
    if (draft?.id === r.id && r.row_type === "ITEM") body.push(editorRow(draft));
    else if (r.row_type === "SECTION") {
      body.push(
        <tr key={r.id as number} className={`boq-section${on}`} onClick={rowClick(r)}>
          {tick(r)}
          <td colSpan={cols - 1}>
            <div className="boq-section-cell">
              <span className="boq-section-no">{r.number}</span>
              <span className="boq-section-text">
                <strong>{r.title}</strong>
                {r.description ? <span className="boq-section-desc">{r.description}</span> : null}
              </span>
              {config.canEdit ? (
                <span className="row-tight boq-section-actions">
                  <Button size="sm" icon={Plus} onClick={() => openItem(r)}>{tr("Додај ставка")}</Button>
                  <Button size="sm" icon={Pencil} onClick={() => setEditingSection(r)}>{tr("Уреди")}</Button>
                  <Button size="sm" variant="danger" icon={Trash2} onClick={() => void removeRow(r)}>{tr("Избриши")}</Button>
                </span>
              ) : null}
            </div>
          </td>
        </tr>,
      );
    } else {
      body.push(
        <tr key={r.id as number} className={`boq-item${on}`} onClick={rowClick(r)} onDoubleClick={() => openEdit(r)}>
          {tick(r)}
          <td className="nowrap mono">{r.number}</td>
          <td className="wrap">{r.title}</td>
          <td>{r.unit ? <span className="boq-unit">{r.unit}</span> : <span className="muted">—</span>}</td>
          <td className="num">{money(r.quantity)}</td>
          {config.withCost ? <td className="num">{money(r.unit_cost)}</td> : null}
          <td className="num">{money(r.unit_price)}</td>
          <td className="num strong">{money(lineTotal(r))}</td>
          <td className="nowrap boq-actions">
            {config.canEdit ? (
              <>
                <IconButton label={tr("Уреди (или двоен клик на редот)")} icon={Pencil} size="sm" onClick={() => openEdit(r)} />
                <IconButton label={tr("Избриши")} icon={Trash2} size="sm" onClick={() => void removeRow(r)} />
              </>
            ) : null}
          </td>
        </tr>,
      );
    }
    // after the last row of each section: its new item (being typed) and the row to add one, deepest section first
    if (!config.canEdit) return;
    const next = rows[i + 1];
    const ending = sections.filter((s) => inSection(r, s) && (!next || !inSection(next, s)))
      .sort((a, b) => b.number.length - a.number.length);
    for (const s of ending) {
      if (draft && !draft.id && draft.kind === "ITEM" && draft.section?.id === s.id) body.push(editorRow(draft));
      body.push(ghost(s));
    }
  });
  if (draft && !draft.id && (draft.kind === "SECTION" || !draft.section)) body.push(editorRow(draft));

  const total = rows.reduce((s, r) => s + (r.row_type === "ITEM" ? lineTotal(r) ?? 0 : 0), 0);
  const head = header.data;
  const title = config.boq ? tr("Предмер за работите за {0}", head?.title ?? config.boq.projectName) : config.title ?? tr("Предмер");
  const sub = config.boq ? [config.boq.projectName, head?.description].filter(Boolean).join(" · ") : undefined;

  return (
    <Panel flush title={title} sub={sub}
      actions={config.canEdit && config.boq ? <Button size="sm" icon={Pencil} disabled={!head} onClick={() => setRenaming(true)}>{tr("Преименувај")}</Button> : null}>
      {dialog}
      <datalist id="boq-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      <div className="boq-toolbar">
        {config.canEdit ? (
          <>
            <span className="boq-toolbar-label">{tr("Додај:")}</span>
            <Button size="sm" variant="primary" icon={Plus} onClick={openSection}>{tr("Нова секција")} <Kbd>S</Kbd></Button>
            <Button size="sm" icon={Plus} onClick={() => openItem(null)}>{tr("Нова ставка")} <Kbd>N</Kbd></Button>
            <Button size="sm" onClick={toggleAll} disabled={!rows.length}>{allChecked ? tr("Одбери сите") : tr("Избери сите")}</Button>
            <Button size="sm" variant="danger" icon={Trash2} onClick={() => void removeChecked()}>
              {checked.size ? tr("Избриши избрани ({0})", checked.size) : tr("Избриши избрани")}
            </Button>
            {config.boq ? <Button size="sm" icon={Upload} onClick={() => setImporting(true)}>{tr("Увези Excel")}</Button> : null}
          </>
        ) : null}
        <span className="boq-total" aria-live="polite">{tr("Вкупно:")} <strong>{formatMoney(total)}</strong> {tr("ден.")}</span>
      </div>
      {q.isLoading ? <SkeletonRows rows={8} cols={6} /> : (
        <div className="table-responsive table-wrap boq-table">
          <table className="table ea-table compact">
            <thead><tr>
              <th style={{ width: 28 }} aria-label={tr("Избери")} /><th>{tr("Бр.")}</th><th>{tr("Назив / Опис")}</th><th>{tr("Ед.")}</th>
              <th className="num">{tr("Количина")}</th>
              {config.withCost ? <th className="num">{tr("Трошок/ед.")}</th> : null}
              <th className="num">{tr("Цена/ед. (ден.)")}</th><th className="num">{tr("Вкупно (ден.)")}</th><th style={{ width: 84 }} aria-label={tr("Акции")} />
            </tr></thead>
            <tbody>
              {!rows.length && !draft ? (
                <tr><td colSpan={cols}>
                  <div className="boq-empty">
                    <strong>{tr("Предмерот е празен")}</strong>
                    {config.canEdit ? <span>{tr("Притиснете")} <Kbd>S</Kbd> {tr("или кликнете „+ Нова секција“ за да започнете")}</span> : null}
                  </div>
                </td></tr>
              ) : null}
              {body}
              {config.canEdit ? (
                <tr className="boq-ghost is-section">
                  <td colSpan={cols}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={openSection}><Plus aria-hidden />{tr("Нова секција")} <Kbd>S</Kbd></button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
      {config.canEdit ? <p className="xs muted" style={{ padding: "8px 16px" }}>{tr("Enter зачувува и ја отвора следната ставка · Tab до следното поле · Esc откажува · двоен клик на ред за измена")}</p> : null}
      {editingSection ? (
        <SectionDialog row={editingSection} onClose={() => setEditingSection(null)} onSave={async (patch) => {
          const saved = await api.patch<BoqRow>(`${config.endpoint}${editingSection.id}/`, patch,
            config.versioned ? (editingSection.version as number) : undefined);
          putRows((list) => list.map((r) => (r.id === saved.id ? saved : r)));
          setEditingSection(null);
        }} />
      ) : null}
      {renaming && head ? (
        <RenameDialog head={head} onClose={() => setRenaming(false)} onSaved={() => { setRenaming(false); void header.refetch(); }} />
      ) : null}
      {importing && config.boq ? (
        <ImportDialog projectId={config.boq.projectId} attached={head} onClose={() => setImporting(false)}
          onDone={(message) => { setImporting(false); toast(message, "success"); void reload(); void header.refetch(); }} />
      ) : null}
    </Panel>
  );
}

/** A section's number, name and description (the reference edit modal of a section). */
function SectionDialog({ row, onClose, onSave }: { row: BoqRow; onClose: () => void; onSave: (patch: Record<string, unknown>) => Promise<void> }) {
  const [v, setV] = useState({ number: row.number, title: row.title, description: row.description ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (!v.number.trim() || !v.title.trim()) { setError(tr("Бројот и називот се задолжителни.")); return; }
    setBusy(true);
    try { await onSave({ number: v.number.trim(), title: v.title.trim(), description: v.description.trim() }); }
    catch (e) { setError(e instanceof ApiError ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal title={tr("Уреди ставка")} onClose={onClose}
      footer={<><Button onClick={onClose}>{tr("Откажи")}</Button><Button variant="primary" busy={busy} onClick={() => void submit()}>{tr("Зачувај")}</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="w-4"><Field label={tr("Број")} htmlFor="sec-number" required error={error && !v.number.trim() ? error : undefined}>
          <input id="sec-number" className="form-control" placeholder={tr("пр. 1, 2.3, 2.3.1")} value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} />
        </Field></div>
        <div className="w-8"><Field label={tr("Назив")} htmlFor="sec-title" required error={error && !v.title.trim() ? error : undefined}>
          <input id="sec-title" className="form-control" placeholder={tr("пр. Земјени работи")} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        </Field></div>
        <div className="w-12"><Field label={tr("Опис (опционален)")} htmlFor="sec-desc">
          <textarea id="sec-desc" className="form-control" rows={2} placeholder={tr("Општи напомени за оваа секција...")} value={v.description}
            onChange={(e) => setV({ ...v, description: e.target.value })} />
        </Field></div>
        {error && v.number.trim() && v.title.trim() ? <p className="w-12 error" role="alert">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** The BOQ's title and description (the reference "Преименувај предмер"). */
function RenameDialog({ head, onClose, onSaved }: { head: BoqHeader; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ title: head.title, description: head.description ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (!v.title.trim()) { setError(tr("Насловот е задолжителен.")); return; }
    setBusy(true);
    try { await api.patch(`/projects/boqs/${head.id}/`, { title: v.title.trim(), description: v.description.trim() }, head.version); onSaved(); }
    catch (e) { setError(e instanceof ApiError ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal title={tr("Преименувај предмер")} onClose={onClose}
      footer={<><Button onClick={onClose}>{tr("Откажи")}</Button><Button variant="primary" busy={busy} onClick={() => void submit()}>{tr("Зачувај")}</Button></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label={tr("Наслов")} htmlFor="boq-title" required error={error || undefined}>
          <input id="boq-title" className="form-control" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        </Field>
        <Field label={tr("Опис (опционален)")} htmlFor="boq-desc">
          <textarea id="boq-desc" className="form-control" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** An .xlsx предмер added to the BOQ (or replacing its rows), dropped or chosen (the reference import modal). */
function ImportDialog({ projectId, attached, onClose, onDone }: {
  projectId: number; attached?: BoqHeader; onClose: () => void; onDone: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [replace, setReplace] = useState(false);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const run = async () => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const stored = await api.post<{ id: number }>("/files/", form);
      const res = await api.post<{ message: string }>(`/projects/projects/${projectId}/import-boq/`, { file: stored.id, replace });
      onDone(res.message);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      setBusy(false);
    }
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); };
  const source = attached?.source_file;
  const attachedName = source && typeof source === "object" ? source.name : attached?.source_file_label;
  return (
    <Modal title={tr("Увези Excel предмер")} description={tr("Прикачи .xlsx фајл. Ставките ќе се додадат кон постоечкиот предмер.")} onClose={onClose}
      footer={<><Button onClick={onClose}>{tr("Откажи")}</Button><Button variant="primary" icon={Upload} busy={busy} disabled={!file} onClick={() => void run()}>{tr("Увези")}</Button></>}>
      <div className="stack">
        <button type="button" className={`boq-drop${over ? " is-over" : ""}`} onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
          <Upload aria-hidden />
          <strong>{tr("Повлечи и пушти .xlsx фајл овде")}</strong>
          <span className="small muted">{tr("или кликни за да избереш фајл")}</span>
          {file ? <span className="boq-drop-file">{file.name}</span> : null}
        </button>
        <input ref={input} type="file" accept=".xlsx" hidden aria-label={tr("Excel фајл")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {attachedName ? <p className="small muted">{tr("Прикачен: {0}", attachedName)}</p> : null}
        <label className="row-tight small">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          {tr("Избриши ги постоечките ставки пред увоз")}
        </label>
        {error ? <p className="error" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}
