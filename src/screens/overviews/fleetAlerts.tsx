/** Fleet alerts (reference fleet alerts on every fleet page): vehicle documents and services due in 30 days, in 7
 * days, tomorrow or already past, with counts of overdue services, expired documents and driver licences. */
import { useState } from "react";
import { Link } from "react-router-dom";

import { Kpi, Kpis, useOverview } from "@/components/dashboard";
import { EmptyState, Panel, Segmented } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { tr } from "@/i18n";

import { listUrl } from "./common";

interface AlertRow { id: number; vehicle_id: number; vehicle: string; name: string; date: string; days_left: number }
type Buckets = Record<"D30" | "D7" | "D1" | "EXPIRED", AlertRow[]>;
interface Alerts {
  documents: Buckets;
  schedules: Buckets;
  counts: { schedules_overdue: number; schedules_due_soon: number; documents_expired: number; documents_expiring: number;
    licences_expired: number; licences_expiring: number };
}

const BUCKETS: [keyof Buckets, string, string?][] = [
  ["EXPIRED", tr("Поминат рок"), "danger"], ["D1", tr("Утре"), "danger"], ["D7", tr("За 7 дена"), "warning"], ["D30", tr("За 30 дена")],
];

function when(r: AlertRow) {
  if (r.days_left < 0) return tr("пред {0} дена", -r.days_left);
  if (r.days_left === 0) return tr("денес");
  return tr("за {0} дена", r.days_left);
}

export function FleetAlerts() {
  const q = useOverview<Alerts>("/fleet/schedules/alerts/");
  const [kind, setKind] = useState<"documents" | "schedules">("documents");
  const a = q.data;
  if (!a) return null;
  const list = a[kind];
  const total = BUCKETS.reduce((s, [b]) => s + list[b].length, 0);
  return (
    <>
      <Kpis>
        <Kpi label={tr("Сервиси: поминат рок")} value={String(a.counts.schedules_overdue)} sub={tr("{0} наскоро", a.counts.schedules_due_soon)}
          tone={a.counts.schedules_overdue ? "alarm" : undefined} to="/fleet/schedules" />
        <Kpi label={tr("Документи: истечени")} value={String(a.counts.documents_expired)} sub={tr("{0} истекуваат", a.counts.documents_expiring)}
          tone={a.counts.documents_expired ? "alarm" : a.counts.documents_expiring ? "attention" : undefined} to="/fleet/documents" />
        <Kpi label={tr("Возачки дозволи: истечени")} value={String(a.counts.licences_expired)} sub={tr("{0} истекуваат за 30 дена", a.counts.licences_expiring)}
          tone={a.counts.licences_expired ? "alarm" : a.counts.licences_expiring ? "attention" : undefined} to="/fleet/drivers" />
      </Kpis>
      <Panel title={tr("Рокови")} sub={tr("Сервисите се проценуваат според користењето во последните 14 дена")}
        actions={<Segmented label={tr("Вид")} value={kind} onChange={(v) => setKind(v as "documents" | "schedules")}
          options={[{ value: "documents", label: tr("Документи") }, { value: "schedules", label: tr("Сервиси") }]} />}>
        {!total ? <EmptyState compact title={tr("Нема рокови во следните 30 дена")} /> : (
          <div className="grid-2">
            {BUCKETS.filter(([b]) => list[b].length).map(([b, label, tone]) => (
              <div key={b}>
                <h3 className={`section-title${tone ? ` tone-${tone}` : ""}`}>{label} · {list[b].length}</h3>
                <ul className="small" style={{ margin: 0, paddingLeft: "1.1em" }}>
                  {list[b].slice(0, 8).map((r) => (
                    <li key={r.id}>
                      <Link to={kind === "documents" ? `/fleet/documents/${r.id}` : `/fleet/schedules/${r.id}`}>{r.vehicle}</Link>
                      {" — "}{r.name}{" · "}{formatDate(r.date)} <span className="muted">({when(r)})</span>
                    </li>
                  ))}
                  {list[b].length > 8 ? <li><Link to={listUrl(kind === "documents" ? "fleet/documents" : "fleet/schedules")}>{tr("уште {0}…", list[b].length - 8)}</Link></li> : null}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
