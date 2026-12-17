/** What the fixed-asset screens share: the API paths, the overview's figures, the barcode drawn on screen, and the
 * look-up of an asset by what was scanned. */
import { useQuery } from "@tanstack/react-query";

import { api, API_BASE } from "@/api/client";
import type { Row } from "@/api/types";
import { icon } from "@/components/icons";

import { bars } from "./code128";

export const FA = "assets/fixed-assets";
export const FA_API = `${API_BASE}/${FA}/`;
export const STOCKTAKES = "assets/stocktakes";
export const TagIcon = icon("tag-linear");
export const MoveIcon = icon("transfer-horizontal-linear");
export const CalcIcon = icon("calculator-minimalistic-linear");
export const PinIcon = icon("map-point-linear");
export const CountIcon = icon("clipboard-check-linear");
export const BarcodeIcon = icon("qr-code-linear");
export const DisposeIcon = icon("graph-down-linear");
export const UndoIcon = icon("undo-left-round-linear");
export const BoxIcon = icon("box-linear");

export const CLOSED = ["DISPOSED", "SOLD", "SCRAPPED"];

export interface Dashboard {
  totals: { n: number; cost: string; accum: string; nbv: string };
  by_status: Record<string, number>;
  by_class: { asset_class__code: string | null; asset_class__name: string | null; n: number; cost: string; accum: string; nbv: string }[];
  by_location: { asset_location: number | null; asset_location__code: string | null; asset_location__name: string | null; n: number; nbv: string }[];
  without_label: number;
  without_location: number;
  without_custodian: number;
  fully_depreciated: number;
  attention: number;
}

export function useDashboard() {
  return useQuery({ queryKey: ["fa-dashboard"], queryFn: () => api.get<Dashboard>(`/${FA}/dashboard/`) });
}

/** The asset a scanned or typed code names (404 → null). */
export async function lookupAsset(code: string): Promise<Row | null> {
  try {
    return await api.get<Row>(`/${FA}/lookup/`, { code });
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

/** The sticker's barcode as it is printed (Code 128), with its number under it in groups of four. */
export function Barcode({ value, height = 56, className }: { value: string; height?: number; className?: string }) {
  if (!value) return null;
  const b = bars(value);
  return (
    <figure className={`fa-barcode${className ? ` ${className}` : ""}`} aria-label={value}>
      <svg viewBox={`0 0 ${b.width} 40`} preserveAspectRatio="none" style={{ height }} role="img" aria-hidden>
        {b.bars.map(([x, w]) => <rect key={x} x={x} y={0} width={w} height={40} />)}
      </svg>
      <figcaption className="mono">{value.replace(/(\d{4})(?=\d)/g, "$1 ")}</figcaption>
    </figure>
  );
}

export function idOf(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object") return (v as { id?: number }).id ?? null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
