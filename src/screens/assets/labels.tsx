/** Printing stickers: which assets (the chosen ones, every asset without a sticker, or everything at a location),
 * on what (an A4 label sheet or a label printer), where to start on a partly used sheet, how many of each. The PDF
 * shows in the dialog to check and print; the assets are then marked as labelled. Door stickers for locations are
 * printed the same way. */
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ApiError, request } from "@/api/client";
import { Download, Printer } from "@/components/icons";
import { Alert, Button, Field, Modal, Switch, useToast } from "@/components/ui";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { formatNumber } from "@/lib/format";

import { FA, useDashboard } from "./common";

interface LayoutOption { value: string; label: string; per_page: number; sheet: boolean }

/** Columns × rows of each sheet layout (for the start picker). */
const GRID: Record<string, [number, number]> = { "a4-3x8": [3, 8], "a4-3x7": [3, 7], "a4-4x12": [4, 12] };
const LAYOUT_KEY = "eacore.fa.labelLayout";

export type LabelTarget =
  | { kind: "assets"; ids: number[] }
  | { kind: "unlabelled" }
  | { kind: "location"; location: number; name: string }
  | { kind: "locations"; ids?: number[] };

export function LabelsDialog({ target, onClose }: { target: LabelTarget; onClose: () => void }) {
  const layouts = useQuery({ queryKey: ["fa-label-layouts"], queryFn: () => api.get<LayoutOption[]>(`/${FA}/label-layouts/`) });
  const dash = useDashboard();
  const qc = useQueryClient();
  const toast = useToast();
  const [layout, setLayout] = useState(() => window.localStorage.getItem(LAYOUT_KEY) ?? "a4-3x8");
  const [start, setStart] = useState(1);
  const [copies, setCopies] = useState(1);
  const [mark, setMark] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdf, setPdf] = useState<{ url: string; name: string } | null>(null);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);

  const isLocations = target.kind === "locations";
  const count = target.kind === "assets" ? target.ids.length : target.kind === "unlabelled" ? dash.data?.without_label : undefined;
  const what = target.kind === "assets" ? (target.ids.length === 1 ? tr("Етикета за 1 средство") : tr("Етикети за {0} средства", target.ids.length))
    : target.kind === "unlabelled" ? tr("Етикети за сите средства без етикета")
      : target.kind === "location" ? tr("Етикети за средствата во „{0}“", target.name)
        : tr("Етикети за вратите на локациите");
  const current = layouts.data?.find((l) => l.value === layout);
  const grid = GRID[layout];

  const make = async () => {
    setBusy(true);
    setError(null);
    window.localStorage.setItem(LAYOUT_KEY, layout);
    const body = {
      layout, start: current?.sheet ? start : 1, copies, mark: !isLocations && mark,
      ...(target.kind === "assets" ? { scope: "selected", ids: target.ids } : target.kind === "unlabelled" ? { scope: "unlabelled" }
        : target.kind === "location" ? { scope: "location", location: target.location } : { ids: target.ids ?? [] }),
    };
    try {
      const res = await request<Response>(isLocations ? "/assets/locations/labels/" : `/${FA}/labels/`, { method: "POST", body, raw: true });
      const blob = await res.blob();
      setPdf({ url: URL.createObjectURL(blob), name: isLocations ? "etiketi-lokacii.pdf" : "etiketi-osnovni-sredstva.pdf" });
      if (!isLocations && mark) {
        for (const key of ["list", "record", "fa-dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const print = () => {
    const frame = document.getElementById("fa-label-pdf") as HTMLIFrameElement | null;
    try { frame?.contentWindow?.focus(); frame?.contentWindow?.print(); }
    catch { window.open(pdf!.url, "_blank", "noopener"); }
  };
  const save = () => {
    const a = document.createElement("a");
    a.href = pdf!.url;
    a.download = pdf!.name;
    a.click();
    toast(tr("PDF-от е преземен."), "success");
  };

  if (pdf) {
    return (
      <Modal size="xl" title={what} description={current?.label} onClose={onClose}
        footer={<>
          <Button onClick={() => setPdf(null)}>{tr("Назад кон поставките")}</Button>
          <Button icon={Download} onClick={save}>{tr("Преземи PDF")}</Button>
          <Button variant="primary" icon={Printer} onClick={print}>{tr("Печати")}</Button>
        </>}>
        <div className="stack-sm">
          <p className="small muted">{tr("Печатете во вистинска големина (100 %, без „Fit to page“), за етикетите да паднат точно на листот.")}</p>
          <iframe id="fa-label-pdf" className="fa-pdf" src={pdf.url} title={what} />
        </div>
      </Modal>
    );
  }

  return (
    <Modal size="lg" title={what} onClose={onClose}
      description={count !== undefined ? tr("{0} етикети", formatNumber(count * copies, 0)) : undefined}
      footer={<>
        <Button onClick={onClose}>{t.cancel}</Button>
        <Button variant="primary" icon={Printer} busy={busy} onClick={() => void make()} disabled={count === 0}>{tr("Подготви за печатење")}</Button>
      </>}>
      <div className="stack">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {count === 0 ? <Alert tone="info">{tr("Сите средства имаат етикета.")}</Alert> : null}
        <fieldset className="fa-layouts">
          <legend className="form-label">{tr("На што се печати")}</legend>
          {(layouts.data ?? []).map((l) => (
            <label key={l.value} className={`fa-layout${layout === l.value ? " is-on" : ""}`}>
              <input type="radio" name="layout" value={l.value} checked={layout === l.value} onChange={() => { setLayout(l.value); setStart(1); }} />
              <LayoutGlyph layout={l} />
              <span className="small">{l.label}</span>
            </label>
          ))}
        </fieldset>
        <div className="form-grid">
          {current?.sheet && grid ? (
            <div className="w-6">
              <Field label={tr("Почни од етикета")} help={tr("За делумно искористен лист: кликнете на првата слободна етикета.")}>
                <StartPicker cols={grid[0]} rows={grid[1]} value={start} onChange={setStart} />
              </Field>
            </div>
          ) : null}
          <div className="w-6 stack-sm">
            <Field label={tr("Примероци од секоја етикета")} htmlFor="fa-copies">
              <input id="fa-copies" className="form-control" type="number" min={1} max={20} value={copies}
                onChange={(e) => setCopies(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} style={{ maxWidth: 120 }} />
            </Field>
            {!isLocations ? (
              <Switch checked={mark} onChange={setMark} label={tr("Означи ги средствата како етикетирани")} id="fa-mark" />
            ) : null}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** A small drawing of the sheet or the label. */
function LayoutGlyph({ layout }: { layout: LayoutOption }) {
  const g = GRID[layout.value];
  if (!g) return <span className="fa-glyph is-roll" aria-hidden><span /></span>;
  return (
    <span className="fa-glyph" aria-hidden style={{ gridTemplateColumns: `repeat(${g[0]}, 1fr)` }}>
      {Array.from({ length: Math.min(g[0] * g[1], 48) }, (_, i) => <span key={i} />)}
    </span>
  );
}

function StartPicker({ cols, rows, value, onChange }: { cols: number; rows: number; value: number; onChange: (n: number) => void }) {
  const cells = useMemo(() => Array.from({ length: cols * rows }, (_, i) => i + 1), [cols, rows]);
  return (
    <div className="fa-start" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }} role="radiogroup" aria-label={tr("Почни од етикета")}>
      {cells.map((n) => (
        <button key={n} type="button" role="radio" aria-checked={n === value} aria-label={String(n)}
          className={n < value ? "is-used" : n === value ? "is-start" : undefined} onClick={() => onChange(n)} />
      ))}
    </div>
  );
}
