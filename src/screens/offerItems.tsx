/** Offer lines editor (v1 offer form with the calculator): rows priced by the server calculator as you type,
 * saved together (PUT …/items/), after which the server recalculates totals and approval needs. */
import { useEffect, useMemo, useState } from "react";
import { Plus, Save, Trash2 } from "@/components/icons";

import { api, ApiError } from "@/api/client";
import type { FieldMeta, ResourceMeta, Row } from "@/api/types";
import { FieldInput } from "@/components/inputs";
import { Alert, Badge, Button, EmptyState, IconButton, Panel, useToast } from "@/components/ui";
import { t } from "@/i18n/mk";
import { formatMoney, formatNumber } from "@/lib/format";
import { useInvalidateResource } from "@/meta/hooks";
import { tr } from "@/i18n";

const COLUMNS = ["service_item", "description", "unit", "formula_type", "quantity", "thickness_cm", "unit_cost",
  "unit_price", "discount_percent", "minimum_charge"];

interface Calc {
  total: string;
  subtotal_after_discount: string;
  calculated_quantity: string;
  tonnage: string | null;
  approval_required: boolean;
  approval_reason: string;
  warnings: string[];
}

type Line = Record<string, unknown>;

function useCalculations(lines: Line[]) {
  const [calc, setCalc] = useState<(Calc | null)[]>([]);
  const key = JSON.stringify(lines.map((l) => [l.formula_type, l.unit, l.quantity, l.unit_price, l.thickness_cm, l.discount_percent, l.minimum_charge]));
  useEffect(() => {
    const h = window.setTimeout(async () => {
      const results = await Promise.all(lines.map((l) => api.post<Calc>("/offers/offers/calculate-line/", {
        formula_type: l.formula_type || null, unit: l.unit || null, quantity: l.quantity || 0, unit_price: l.unit_price || 0,
        thickness_cm: l.thickness_cm || null, discount_percent: l.discount_percent || 0, minimum_charge: l.minimum_charge || null,
      }).catch(() => null)));
      setCalc(results);
    }, 300);
    return () => window.clearTimeout(h);
  }, [key]);
  return calc;
}

export function OfferItems({ meta, row }: { meta: ResourceMeta; row: Row }) {
  const itemsField = meta.fields.find((f) => f.name === "items");
  const cols = useMemo<FieldMeta[]>(() => {
    const children = itemsField?.children ?? [];
    return COLUMNS.map((n) => children.find((c) => c.name === n)).filter(Boolean).map((c) => ({ ...c!, read_only: false }));
  }, [itemsField]);
  const [lines, setLines] = useState<Line[]>(() => ((row.items as Line[]) ?? []).map((l) => ({ ...l })));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const calc = useCalculations(lines);
  const toast = useToast();
  const invalidate = useInvalidateResource(meta.endpoint);
  const editable = !["ACCEPTED", "CONVERTED", "EXPIRED", "CANCELLED"].includes(String(row.status));   // server LOCKED_STATUSES
  const canEdit = editable && meta.actions.some((a) => a.name === "set_items" && a.allowed);

  useEffect(() => {
    if (!dirty) setLines(((row.items as Line[]) ?? []).map((l) => ({ ...l })));
  }, [row.items, dirty]);

  const unitChoices = cols.find((c) => c.name === "unit")?.choices?.map((c) => String(c.value));
  const update = (i: number, name: string, v: unknown, picked?: Row) => {
    setDirty(true);
    setLines((list) => list.map((l, j) => {
      if (j !== i) return l;
      const next: Line = { ...l, [name]: v };
      // a price-list service fills its name, unit, cost (minimum price) and price, discount 0 (reference setupPriceListAutoFill)
      if (name === "service_item" && picked) {
        const unit = String(picked.unit ?? "");
        Object.assign(next, {
          item_code: picked.service_code ?? next.item_code,
          description: picked.service_name_mk || picked.service_name_al || picked.service_code || next.description,
          ...(unit && (!unitChoices || unitChoices.includes(unit)) ? { unit } : {}),
          ...(picked.formula_type ? { formula_type: picked.formula_type } : {}),
          unit_cost: Number(picked.minimum_price ?? picked.min_price_decimal ?? 0).toFixed(2),
          unit_price: Number(picked.base_price ?? picked.base_price_decimal ?? 0).toFixed(2),
          discount_percent: "0",
        });
      }
      return next;
    }));
  };
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const items = lines.map((l, i) => {
        const out: Line = { sort_order: i };
        for (const c of cols) if (l[c.name] !== undefined && l[c.name] !== "") out[c.name] = l[c.name];
        return out;
      });
      await api.put(`${meta.endpoint}${row.id}/items/`, { items }, row.version);
      toast(tr("Ставките се зачувани"), "success");
      setDirty(false);
      invalidate();
    } catch (err) {
      if (err instanceof ApiError) setError(err);
    } finally {
      setSaving(false);
    }
  };
  const total = calc.reduce((s, c) => s + (c ? Number(c.subtotal_after_discount) : 0), 0);
  // cost = quantity × unit cost; margin = (amount − cost) / amount (reference updateNewItemCalcs / updateTotals)
  const lineCost = (i: number) => Number(lines[i]?.quantity || 0) * Number(lines[i]?.unit_cost || 0);
  const lineMargin = (i: number) => {
    const amount = calc[i] ? Number(calc[i]!.subtotal_after_discount) : 0;
    return amount > 0 ? ((amount - lineCost(i)) / amount) * 100 : null;
  };
  const cost = lines.reduce((s, _l, i) => s + lineCost(i), 0);
  const vatPercent = Number(row.vat_percent ?? 18);
  const vat = total * vatPercent / 100;
  const margin = total > 0 ? ((total - cost) / total) * 100 : 0;

  const needApproval = calc.filter((c) => c?.approval_required).length;
  return (
    <Panel title={tr("Ставки на понудата")} sub={tr("{0} ставки · пресметано без ДДВ {1} MKD", lines.length, formatMoney(total))} flush
      actions={canEdit ? (
        <div className="row-tight">
          <Button size="sm" icon={Plus} onClick={() => { setDirty(true); setLines((l) => [...l, { quantity: "1" }]); }}>{tr("Додај ставка")}</Button>
          <Button size="sm" variant="primary" icon={Save} busy={saving} disabled={!dirty} onClick={save}>{tr("Зачувај ставки")}</Button>
        </div>
      ) : !editable ? <Badge plain>{tr("заклучена")}</Badge> : null}>
      <div className="stack-sm" style={{ padding: error || needApproval || dirty ? "0 16px 8px" : 0 }}>
        {error ? <Alert tone="danger" title={tr("Ставките не се зачувани")}>{error.message}</Alert> : null}
        {needApproval ? <Alert tone="warning">{needApproval} {needApproval === 1 ? tr("ставка бара") : tr("ставки бараат")}{" "}{tr("одобрување пред испраќање.")}</Alert> : null}
        {dirty ? <span className="small tone-warning">{tr("Имате незачувани промени во ставките.")}</span> : null}
      </div>
      {!lines.length ? <EmptyState compact title={tr("Понудата нема ставки")}>{canEdit ? tr("Додајте ја првата ставка.") : undefined}</EmptyState> : (
        <div className="table-responsive table-wrap rows-editor">
          <table className="table ea-table">
            <thead>
              <tr>
                <th className="num" style={{ width: 36 }}>#</th>
                {cols.map((c) => <th key={c.name} className={c.type === "decimal" ? "num" : undefined}>{c.label}</th>)}
                <th className="num">{tr("Износ")}</th>
                {canEdit ? <th aria-label={t.actions} /> : null}
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="num muted">{i + 1}</td>
                  {cols.map((c) => (
                    <td key={c.name} className={!canEdit && c.type === "decimal" ? "num" : undefined}
                      style={{ minWidth: canEdit ? (c.type === "fk" ? 220 : c.name === "description" ? 220 : 100) : undefined }}>
                      {canEdit ? (
                        <FieldInput field={c} value={l[c.name]} onChange={(v, picked) => update(i, c.name, v, picked)}
                          initialLabel={l[`${c.name}_label`] as string | undefined} />
                      ) : c.type === "decimal" ? formatNumber(l[c.name], 2) : String(l[`${c.name}_display`] ?? l[`${c.name}_label`] ?? l[c.name] ?? "")}
                    </td>
                  ))}
                  <td className="num nowrap">
                    <span className="strong">{calc[i] ? formatMoney(calc[i]!.subtotal_after_discount) : ""}</span>
                    {calc[i]?.tonnage ? <div className="xs muted">{formatNumber(calc[i]!.tonnage, 3)} t</div> : null}
                    {lineMargin(i) !== null ? <div className={`xs ${lineMargin(i)! < 10 ? "tone-danger" : "tone-success"}`}>{tr("маржа")} {formatNumber(lineMargin(i), 1)} %</div> : null}
                    {calc[i]?.approval_required ? <div><Badge tone="warning">{calc[i]!.approval_reason}</Badge></div> : null}
                    {calc[i]?.warnings?.length ? <div className="xs tone-warning">{calc[i]!.warnings.join("; ")}</div> : null}
                  </td>
                  {canEdit ? (
                    <td><IconButton size="sm" label={`${t.remove} ${i + 1}`} icon={Trash2}
                      onClick={() => { setDirty(true); setLines((list) => list.filter((_, j) => j !== i)); }} /></td>
                  ) : null}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={cols.length + 1}>{tr("Вкупно без ДДВ")}</td><td className="num">{formatMoney(total)}</td>{canEdit ? <td /> : null}</tr>
              <tr><td colSpan={cols.length + 1}>{tr("ДДВ")} {formatNumber(vatPercent, 0)} %</td><td className="num">{formatMoney(vat)}</td>{canEdit ? <td /> : null}</tr>
              <tr><td colSpan={cols.length + 1}><strong>{tr("Вкупно со ДДВ")}</strong></td><td className="num"><strong>{formatMoney(total + vat)}</strong></td>{canEdit ? <td /> : null}</tr>
              <tr><td colSpan={cols.length + 1}>{tr("Проценет трошок · маржа")}</td>
                <td className={`num ${margin < 10 ? "tone-danger" : "tone-success"}`}>{formatMoney(cost)} · {formatNumber(margin, 1)} %</td>{canEdit ? <td /> : null}</tr>
            </tfoot>
          </table>
        </div>
      )}
    </Panel>
  );
}
