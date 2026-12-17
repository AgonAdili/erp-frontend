/** The register: every asset, with what the generic list gives (search by name, code, serial or sticker number,
 * filters, views, export), plus quick filters for the work that waits, Scan (opens the asset whose sticker is read)
 * and Print labels for the chosen rows or for every asset without one. */
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import type { ResourceMeta } from "@/api/types";
import { Button } from "@/components/ui";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { routeFor } from "@/meta/hooks";

import { ResourceList } from "../ResourceList";
import { lookupAsset, TagIcon, useDashboard } from "./common";
import { FindAssetDialog } from "./find";
import { LabelsDialog, type LabelTarget } from "./labels";
import { ScanIcon, useWedgeScanner } from "./scanner";

/** Quick filters: name, the query they set, and the count from the overview figures. */
const QUICK: { key: string; label: string; query: Record<string, string>; count?: (d: NonNullable<ReturnType<typeof useDashboard>["data"]>) => number }[] = [
  { key: "all", label: tr("Сите"), query: {} },
  { key: "open", label: tr("Во употреба"), query: { open: "1" } },
  { key: "draft", label: tr("Нацрт"), query: { status: "DRAFT" }, count: (d) => d.by_status.DRAFT ?? 0 },
  { key: "nolabel", label: tr("Без етикета"), query: { open: "1", status: "ACTIVE", label_printed_at__isnull: "true" }, count: (d) => d.without_label },
  { key: "noloc", label: tr("Без локација"), query: { open: "1", asset_location__isnull: "true" }, count: (d) => d.without_location },
  { key: "nocust", label: tr("Без задолжено лице"), query: { open: "1", custodian__isnull: "true" }, count: (d) => d.without_custodian },
  { key: "full", label: tr("Целосно амортизирани"), query: { fully_depreciated: "1" }, count: (d) => d.fully_depreciated },
];
const QUICK_KEYS = ["open", "status", "label_printed_at__isnull", "asset_location__isnull", "custodian__isnull", "fully_depreciated"];

export function AssetRegister({ meta }: { meta: ResourceMeta }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const dash = useDashboard();
  const [labels, setLabels] = useState<LabelTarget | null>(null);
  const [finding, setFinding] = useState(false);
  // a sticker scanned on the register opens its asset
  useWedgeScanner(async (code) => {
    const row = await lookupAsset(code).catch(() => null);
    if (row) navigate(`${routeFor(meta.endpoint)}/${row.id}`);
  }, !labels && !finding);

  const isOn = (q: Record<string, string>) => QUICK_KEYS.every((k) => (params.get(k) ?? "") === (q[k] ?? ""));
  const pick = (q: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const k of [...QUICK_KEYS, "page"]) next.delete(k);
    for (const [k, v] of Object.entries(q)) next.set(k, v);
    setParams(next, { replace: true });
  };
  const canLabel = meta.permissions.edit;

  return (
    <>
      <ResourceList meta={meta}
        above={
          <div className="fa-quick" role="group" aria-label={tr("Брзи филтри")}>
            {QUICK.map((f) => {
              const n = f.count && dash.data ? f.count(dash.data) : undefined;
              if (n === 0 && !isOn(f.query)) return null;
              return (
                <button key={f.key} type="button" className={`fa-chip${isOn(f.query) ? " is-on" : ""}`} aria-pressed={isOn(f.query)} onClick={() => pick(f.query)}>
                  {f.label}{n !== undefined ? <span className="fa-chip-n">{formatNumber(n, 0)}</span> : null}
                </button>
              );
            })}
          </div>
        }
        extraActions={<>
          <Button icon={ScanIcon} onClick={() => setFinding(true)}>{tr("Скенирај")}</Button>
          {canLabel ? <Button icon={TagIcon} onClick={() => setLabels({ kind: "unlabelled" })}>{tr("Етикети")}</Button> : null}
        </>}
        bulkExtra={canLabel ? (ids) => <Button size="sm" icon={TagIcon} onClick={() => setLabels({ kind: "assets", ids })}>{tr("Печати етикети")}</Button> : undefined} />
      {labels ? <LabelsDialog target={labels} onClose={() => setLabels(null)} /> : null}
      {finding ? <FindAssetDialog onClose={() => setFinding(false)} /> : null}
    </>
  );
}
