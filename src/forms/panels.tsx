/** Live summaries shown inside forms: totals with VAT, a sum built from parts, instalment previews. */
import type { ReactNode } from "react";

import { formatMoney } from "@/lib/format";
import { tr } from "@/i18n";

export function Figures({ items, cols = 3 }: { items: [ReactNode, ReactNode, string?][]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={`ea-kv${cols === 3 ? " cols-3" : cols === 1 ? " cols-1" : ""}`} aria-live="polite">
      {items.map(([label, value, tone], i) => (
        <div key={i}>
          <dt>{label}</dt>
          <dd className={`num${tone ? ` tone-${tone}` : ""}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Figures as a hairline grid of equal cells, row by row: the first row the headline figures (larger), each later row
 * under its own caption. Zero values are quieter, so what happened in the month stands out. */
export function FigureGrid({ rows }: { rows: { caption?: ReactNode; items: [ReactNode, ReactNode, string?, boolean?][] }[] }) {
  return (
    <div className="ea-figgrid" aria-live="polite">
      {rows.map((row, r) => (
        <div key={r} className={`ea-figgrid-row${r === 0 ? " is-head" : ""}`}>
          {row.caption ? <p className="ea-figgrid-cap">{row.caption}</p> : null}
          <dl style={{ ["--n" as string]: row.items.length }}>
            {row.items.map(([label, value, tone, zero], i) => (
              <div key={i} className={zero ? "is-zero" : undefined}>
                <dt>{label}</dt>
                <dd className={`num${tone ? ` tone-${tone}` : ""}`}>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

export const mkd = (x: number) => `${formatMoney(x)} MKD`;

/** Parts, VAT at the given rate and the total (maintenance and tyre forms). */
export function TotalsPanel({ parts, vat }: { parts: number; vat: number }) {
  const tax = parts * vat;
  return (
    <Figures items={[
      [tr("Вкупно ставки"), mkd(parts)],
      [tr("ДДВ {0}%", Math.round(vat * 100)), mkd(tax)],
      [tr("Вкупно со ДДВ"), <strong key="g">{mkd(parts + tax)}</strong>],
    ]} />
  );
}

/** "a (label) + b (label) − c (label) = total" as the payroll form shows it. */
export function Breakdown({ parts, total }: { parts: [string, number][]; total: number }) {
  const shown = parts.filter(([, x], i) => i === 0 || x !== 0);
  return (
    <p className="small" aria-live="polite">
      {shown.map(([label, x], i) => (
        <span key={label} className={i === 0 ? undefined : x < 0 ? "tone-danger" : "tone-success"}>
          {i === 0 ? "" : x < 0 ? " − " : " + "}{formatMoney(Math.abs(x))} ({label})
        </span>
      ))}
      {" = "}<strong>{mkd(total)}</strong>
    </p>
  );
}
