/** Bill of quantities edited in place (reference predmer editor, used for a project and for an offer): sections
 * with subtotals and the grand total; a new item at the end of a section numbered after its last one, a new
 * section after the last; double-click a row to change it; Enter saves, Esc cancels; N adds an item to the last
 * section used, S a section; quantity × price shown while typing; a ticked section ticks its rows; delete ticked. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "@/components/icons";

import { api, ApiError } from "@/api/client";
import type { Page, Row } from "@/api/types";
import { Alert, Button, EmptyState, Kbd, Panel, SkeletonRows, useConfirm, useToast } from "@/components/ui";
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
}

type BoqRow = Row & { row_type: "SECTION" | "ITEM"; number: string; title: string; unit?: string; quantity?: string | null;
  unit_price?: string | null; unit_cost?: string | null };

const UNITS = ["м", "м²", "м³", "т", "кг", "ком", "пар", "л", "час", "ден", "пауш."];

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

const inSection = (row: BoqRow, section: BoqRow) => row.number === section.number || row.number.startsWith(`${section.number}.`);
const lineTotal = (r: { quantity?: unknown; unit_price?: unknown }) => num(r.quantity) * num(r.unit_price);

interface Draft { id?: number; row_type: "SECTION" | "ITEM"; number: string; title: string; unit: string; quantity: string;
  unit_price: string; unit_cost: string; section?: BoqRow }

export function BoqEditor({ config }: { config: BoqConfig }) {
  const qc = useQueryClient();
  const key = ["boq-editor", config.endpoint, config.linkId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<Page<BoqRow>>(config.endpoint, { [config.link]: config.linkId, page_size: 1000 }),
  });
  const rows = useMemo(() => [...(q.data?.results ?? [])].sort((a, b) => naturalKey(a.number).localeCompare(naturalKey(b.number))), [q.data]);
  const sections = rows.filter((r) => r.row_type === "SECTION");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lastSection, setLastSection] = useState<BoqRow | undefined>();
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const firstInput = useRef<HTMLInputElement>(null);
  useEffect(() => { firstInput.current?.focus(); }, [draft?.id, draft?.number]);

  const reload = () => qc.invalidateQueries({ queryKey: key });
  const sectionOf = (r: BoqRow) => [...sections].reverse().find((s) => r !== s && r.number.startsWith(`${s.number}.`));
  const addItem = (section?: BoqRow) => {
    const s = section ?? lastSection ?? sections[sections.length - 1];
    setLastSection(s);
    setDraft({ row_type: "ITEM", number: nextItemNumber(s?.number ?? "", rows.map((r) => r.number)), title: "", unit: "",
      quantity: "", unit_price: "", unit_cost: "", section: s });
  };
  const addSection = () => setDraft({ row_type: "SECTION", number: nextSectionNumber(sections.map((s) => s.number)), title: "",
    unit: "", quantity: "", unit_price: "", unit_cost: "" });
  const edit = (r: BoqRow) => {
    if (!config.canEdit) return;
    setDraft({ id: r.id as number, row_type: r.row_type, number: r.number, title: r.title, unit: r.unit ?? "",
      quantity: r.quantity ?? "", unit_price: r.unit_price ?? "", unit_cost: r.unit_cost ?? "", section: sectionOf(r) });
  };

  const save = async () => {
    if (!draft || busy) return;
    if (!draft.number.trim() || !draft.title.trim()) { setError(tr("Внесете број и назив.")); return; }
    setBusy(true);
    setError("");
    const body: Record<string, unknown> = { [config.link]: config.linkId, row_type: draft.row_type, number: draft.number.trim(), title: draft.title.trim() };
    if (draft.row_type === "ITEM") {
      Object.assign(body, { unit: draft.unit, quantity: draft.quantity || null, unit_price: draft.unit_price || null });
      if (config.withCost) body.unit_cost = draft.unit_cost || null;
      if (config.parentField) body[config.parentField] = draft.section?.id ?? null;
    }
    try {
      if (draft.id) {
        const current = rows.find((r) => r.id === draft.id);
        await api.patch(`${config.endpoint}${draft.id}/`, body, config.versioned ? (current?.version as number) : undefined);
      } else {
        await api.post(config.endpoint, body);
      }
      const wasNew = !draft.id;
      const section = draft.section;
      setDraft(null);
      await reload();
      // keep entering items in the same section (reference: the ghost row stays under the section)
      if (wasNew && draft.row_type === "ITEM") window.setTimeout(() => addItem(section), 0);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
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
  const removeChecked = async () => {
    const ids = [...checked];
    if (!ids.length || !(await confirm({ title: tr("Да се избришат {0} редови?", ids.length), text: tr("Избришаните ставки не можат да се вратат."), danger: true, confirmLabel: tr("Избриши") }))) return;
    try {
      const res = await api.post<{ failed?: { id: number; error: string }[] }>(`${config.endpoint}bulk/`, { action: "delete", ids });
      if (res.failed?.length) toast(res.failed.map((f) => f.error).join("; "), "danger");
      setChecked(new Set());
      await reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), "danger");
    }
  };

  // N: new item in the last section used, S: new section (not while typing)
  useEffect(() => {
    if (!config.canEdit) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("[role=dialog]")) return;
      if (e.key === "n" || e.key === "N") { e.preventDefault(); addItem(); }
      if (e.key === "s" || e.key === "S") { e.preventDefault(); addSection(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const keys = (e: KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); void save(); }
    if (e.key === "Escape") { e.preventDefault(); setDraft(null); setError(""); }
  };
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const cols = config.withCost ? 8 : 7;

  const editorRow = (d: Draft) => (
    <tr key={`draft-${d.id ?? "new"}`} className="is-editing" onKeyDown={keys}>
      <td />
      <td><input ref={firstInput} className="form-control sm" style={{ width: 80 }} aria-label={tr("Број")} value={d.number} onChange={(e) => set({ number: e.target.value })} /></td>
      <td colSpan={d.row_type === "SECTION" ? cols - 2 : 1}>
        <input className="form-control sm" aria-label={tr("Назив")} value={d.title} placeholder={d.row_type === "SECTION" ? tr("Назив на секција") : tr("Назив / опис")}
          onChange={(e) => set({ title: e.target.value })} />
      </td>
      {d.row_type === "ITEM" ? (
        <>
          <td><input className="form-control sm" list="boq-units" style={{ width: 70 }} aria-label={tr("Единица")} value={d.unit} onChange={(e) => set({ unit: e.target.value })} /></td>
          <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} aria-label={tr("Количина")} value={d.quantity} onChange={(e) => set({ quantity: e.target.value.replace(",", ".") })} /></td>
          {config.withCost ? <td><input className="form-control sm num" inputMode="decimal" style={{ width: 90 }} aria-label={tr("Трошок/ед.")} value={d.unit_cost} onChange={(e) => set({ unit_cost: e.target.value.replace(",", ".") })} /></td> : null}
          <td><input className="form-control sm num" inputMode="decimal" style={{ width: 100 }} aria-label={tr("Цена/ед.")} value={d.unit_price} onChange={(e) => set({ unit_price: e.target.value.replace(",", ".") })} /></td>
          <td className="num strong">{formatMoney(lineTotal(d))}</td>
        </>
      ) : null}
      <td className="nowrap">
        <Button size="sm" variant="primary" busy={busy} onClick={() => void save()}>{tr("Зачувај")}</Button>
        <Button size="sm" variant="ghost" onClick={() => { setDraft(null); setError(""); }}>{tr("Откажи")}</Button>
      </td>
    </tr>
  );

  const body: ReactNode[] = [];
  rows.forEach((r, i) => {
    if (draft?.id === r.id) { body.push(editorRow(draft)); }
    else if (r.row_type === "SECTION") {
      const subtotal = rows.filter((x) => x.row_type === "ITEM" && inSection(x, r)).reduce((s, x) => s + lineTotal(x), 0);
      body.push(
        <tr key={r.id as number} className="boq-section" onDoubleClick={() => edit(r)}>
          {config.canEdit ? <td><input type="checkbox" aria-label={tr("Избери {0}", r.number)} checked={checked.has(r.id as number)} onChange={(e) => toggle(r, e.target.checked)} /></td> : <td />}
          <td className="strong nowrap">{r.number}</td>
          <td className="strong" colSpan={cols - 3}>{r.title}</td>
          <td className="num strong">{formatMoney(subtotal)}</td>
          <td />
        </tr>,
      );
    } else {
      body.push(
        <tr key={r.id as number} onDoubleClick={() => edit(r)}>
          {config.canEdit ? <td><input type="checkbox" aria-label={tr("Избери {0}", r.number)} checked={checked.has(r.id as number)} onChange={(e) => toggle(r, e.target.checked)} /></td> : <td />}
          <td className="nowrap">{r.number}</td><td className="wrap">{r.title}</td><td>{r.unit}</td>
          <td className="num">{r.quantity ? formatMoney(r.quantity) : ""}</td>
          {config.withCost ? <td className="num">{r.unit_cost ? formatMoney(r.unit_cost) : ""}</td> : null}
          <td className="num">{r.unit_price ? formatMoney(r.unit_price) : ""}</td>
          <td className="num">{formatMoney(lineTotal(r))}</td>
          <td />
        </tr>,
      );
    }
    // the end of a section: the new item goes here (reference ghost row)
    const section = r.row_type === "SECTION" ? r : sectionOf(r);
    const next = rows[i + 1];
    if (config.canEdit && section && (!next || !inSection(next, section))) {
      if (draft && !draft.id && draft.row_type === "ITEM" && draft.section?.id === section.id) body.push(editorRow(draft));
      else body.push(
        <tr key={`ghost-${section.id as number}`} className="boq-ghost">
          <td /><td colSpan={cols}><button type="button" className="btn btn-ghost btn-sm" onClick={() => addItem(section)}><Plus aria-hidden />{tr("Ставка во {0}", section.number)}</button></td>
        </tr>,
      );
    }
  });
  if (draft && !draft.id && (draft.row_type === "SECTION" || !draft.section)) body.push(editorRow(draft));

  const total = rows.filter((r) => r.row_type === "ITEM").reduce((s, r) => s + lineTotal(r), 0);
  return (
    <Panel flush title={config.title ?? tr("Предмер")} sub={tr("Вкупно {0} MKD", formatMoney(total))}
      actions={config.canEdit ? (
        <div className="row-tight">
          {checked.size ? <Button size="sm" variant="danger" icon={Trash2} onClick={() => void removeChecked()}>{tr("Избриши ({0})", checked.size)}</Button> : null}
          <Button size="sm" icon={Plus} onClick={addSection}>{tr("Секција")} <Kbd>S</Kbd></Button>
          <Button size="sm" icon={Plus} disabled={!sections.length} onClick={() => addItem()}>{tr("Ставка")} <Kbd>N</Kbd></Button>
        </div>
      ) : null}>
      {dialog}
      {error ? <div style={{ padding: "0 16px" }}><Alert tone="danger">{error}</Alert></div> : null}
      <datalist id="boq-units">{[...new Set([...UNITS, ...rows.map((r) => r.unit).filter(Boolean) as string[]])].map((u) => <option key={u} value={u} />)}</datalist>
      {q.isLoading ? <SkeletonRows rows={8} cols={6} /> : !rows.length && !draft ? (
        <EmptyState compact title={tr("Предмерот е празен")}>{config.canEdit ? tr("Започнете со секција (S).") : undefined}</EmptyState>
      ) : (
        <div className="table-responsive table-wrap" style={{ maxHeight: 640 }}>
          <table className="table ea-table compact">
            <thead><tr>
              <th style={{ width: 28 }} /><th>{tr("Бр.")}</th><th>{tr("Назив / опис")}</th><th>{tr("Ед.")}</th><th className="num">{tr("Количина")}</th>
              {config.withCost ? <th className="num">{tr("Трошок/ед.")}</th> : null}
              <th className="num">{tr("Цена/ед. (ден.)")}</th><th className="num">{tr("Вкупно (ден.)")}</th><th style={{ width: 150 }} />
            </tr></thead>
            <tbody>{body}</tbody>
            <tfoot><tr><td /><td colSpan={cols - 2}><strong>{tr("Вкупно")}</strong></td><td className="num"><strong>{formatMoney(total)}</strong></td><td /></tr></tfoot>
          </table>
        </div>
      )}
      {config.canEdit ? <p className="xs muted" style={{ padding: "8px 16px" }}>{tr("Двоен клик на ред за измена · Enter зачувува · Esc откажува")}</p> : null}
    </Panel>
  );
}
