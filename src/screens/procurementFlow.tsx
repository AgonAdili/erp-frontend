/** „Тек на набавката“: one guide on every procurement document (request, RFQ, quotation, order, receipt, invoice)
 * that reads the request's flow from the server — the eight stages from the request to the payment, the next step
 * (what to do, whose turn it is, and its button when it is yours) and the documents made so far, each a link.
 * Taking a step from here refreshes every procurement record shown; a step that makes a document opens it. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";

import { api, API_BASE, ApiError } from "@/api/client";
import type { ResourceMeta, Row } from "@/api/types";
import { AlertTriangle, ArrowUpRight, Check, Clock, X } from "@/components/icons";
import { Badge, LinkButton, Skeleton, statusTone } from "@/components/ui";
import { tr } from "@/i18n";
import { formatMoney } from "@/lib/format";
import { useMeta, useRecord } from "@/meta/hooks";

import { ActionButton } from "./actions";

type StageState = "done" | "current" | "hold" | "problem" | "todo" | "skipped";
interface Stage { key: string; label: string; state: StageState; detail: string }
interface FlowAction { resource: string; action: string; row: Row; primary: boolean }
interface FlowDoc {
  kind: string; kind_label: string; id: number; number: string; status: string; status_label: string; route: string; detail: string;
}
export interface Flow {
  request: { id: number; number: string; status: string; status_label: string; is_emergency: boolean; requested_by: string;
    estimated_total_value: string };
  current: string | null;
  stages: Stage[];
  next: { title: string; hint: string; actions: FlowAction[]; links: { label: string; route: string }[]; who: string[];
    can: boolean; permission: string | null };
  documents: FlowDoc[];
}

/** The flow query parameter of each procurement record page (the server finds the request behind it). */
export const FLOW_PARAM: Record<string, string> = {
  "procurement.requests": "request",
  "procurement.rfq": "rfq",
  "procurement.quotations": "quotation",
  "procurement.purchase_orders": "purchase_order",
  "procurement.goods_receipts": "receipt",
  "procurement.invoices": "invoice",
  "payables.invoices": "invoice",
};

/** Whether a record page shows the guide (a payables invoice only when it came from a purchase order). */
export function hasFlow(meta: ResourceMeta, row: Row): boolean {
  if (!FLOW_PARAM[meta.key]) return false;
  return meta.key !== "payables.invoices" || Boolean(row.purchase_order);
}

/** Everything a step may change: the request, its documents, their lists, the comparison and the guide itself. */
export function useRefreshProcurement() {
  const qc = useQueryClient();
  return () => {
    for (const key of ["record", "list", "procurement-flow", "rfq-compare", "history", "po-received"]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  };
}

const STAGE_ICON: Partial<Record<StageState, typeof Check>> = { done: Check, problem: X, hold: Clock };
const STATE_TEXT: Record<StageState, string> = {
  done: tr("завршено"), current: tr("во тек"), hold: tr("задржано"), problem: tr("проблем"), todo: tr("следува"), skipped: tr("прескокнато"),
};

function StageTrack({ stages }: { stages: Stage[] }) {
  return (
    <ol className="flow-track" aria-label={tr("Фази на набавката")}>
      {stages.map((s, i) => {
        const Icon = STAGE_ICON[s.state];
        return (
          <li key={s.key} className={`flow-stage is-${s.state}`} aria-current={["current", "hold", "problem"].includes(s.state) ? "step" : undefined}>
            <span className="flow-dot" aria-hidden>{Icon ? <Icon /> : i + 1}</span>
            <span className="flow-stage-text">
              <span className="flow-stage-label">{s.label}</span>
              <span className="flow-stage-detail">{s.detail || STATE_TEXT[s.state]}</span>
            </span>
            <span className="sr-only">{STATE_TEXT[s.state]}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A step's button: the action as the document's resource declares it, on the document's current record. */
function StepButton({ spec, onDone }: { spec: FlowAction; onDone: () => void }) {
  const endpoint = `${API_BASE}/${spec.resource}/`;
  const meta = useMeta(endpoint);
  const record = useRecord(endpoint, spec.row.id);
  const action = meta.data?.actions.find((a) => a.url_path === spec.action);
  if (!meta.data || !action) return null;
  return (
    <ActionButton meta={meta.data} action={action} row={record.data ?? spec.row} size="md"
      variant={spec.primary ? "primary" : "default"} onDone={onDone} />
  );
}

function nextTone(flow: Flow): "go" | "hold" | "problem" | "done" {
  const s = flow.stages.find((x) => x.key === flow.current)?.state;
  if (flow.current === null && flow.request.status === "CLOSED") return "done";
  if (s === "problem" || ["REJECTED_PM", "FINANCE_REJECTED", "CANCELLED"].includes(flow.request.status)) return "problem";
  if (s === "hold") return "hold";
  return "go";
}

function NextStep({ flow, onDone }: { flow: Flow; onDone: () => void }) {
  const n = flow.next;
  const tone = nextTone(flow);
  const finished = tone === "done" || (tone === "problem" && !n.actions.length && !n.links.length);
  return (
    <div className={`flow-next is-${tone}`}>
      <div className="flow-next-text">
        <span className="flow-eyebrow">
          {finished ? tr("Состојба") : tone === "problem" ? <><AlertTriangle aria-hidden />{tr("Потребно е внимание")}</> : tr("Следен чекор")}
        </span>
        <strong className="flow-next-title">{n.title}</strong>
        {n.hint ? <p className="flow-next-hint">{n.hint}</p> : null}
        {!finished && n.who.length ? (
          <p className="flow-who">
            {n.can ? <Badge tone="success">{tr("Ваш ред")}</Badge> : <span className="muted">{tr("Ред е на:")}</span>}{" "}
            <span className={n.can ? "muted" : undefined}>{n.who.join(", ")}</span>
          </p>
        ) : null}
      </div>
      {n.can && (n.actions.length || n.links.length) ? (
        <div className="flow-next-actions">
          {n.links.map((l) => <LinkButton key={l.route} to={l.route} icon={ArrowUpRight}>{l.label}</LinkButton>)}
          {[...n.actions].sort((a, b) => Number(a.primary) - Number(b.primary)).map((a) => (
            <StepButton key={`${a.resource}:${a.action}:${a.row.id}`} spec={a} onDone={onDone} />
          ))}
        </div>
      ) : n.links.length ? (
        <div className="flow-next-actions">
          {n.links.map((l) => <LinkButton key={l.route} to={l.route} icon={ArrowUpRight}>{l.label}</LinkButton>)}
        </div>
      ) : null}
    </div>
  );
}

function Documents({ docs }: { docs: FlowDoc[] }) {
  const { pathname } = useLocation();
  return (
    <nav className="flow-docs" aria-label={tr("Документи на набавката")}>
      {docs.map((d) => {
        const here = pathname === d.route;
        return (
          <Link key={`${d.kind}:${d.id}`} to={d.route} className={`flow-doc${here ? " is-here" : ""}`} aria-current={here ? "page" : undefined}>
            <span className="flow-doc-kind">{d.kind_label}</span>
            <span className="flow-doc-number">{d.number}</span>
            <Badge tone={d.status === "SELECTED" ? "success" : statusTone(d.status)}>{d.status_label}</Badge>
            {d.detail ? <span className="flow-doc-detail">{d.detail}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function ProcurementFlow({ meta, row }: { meta: ResourceMeta; row: Row }) {
  const param = FLOW_PARAM[meta.key];
  const refresh = useRefreshProcurement();
  const q = useQuery({
    queryKey: ["procurement-flow", param, row.id, row.version, row.status],
    queryFn: () => api.get<Flow>("/procurement/requests/flow/", { [param]: row.id }),
    retry: (count, err) => !(err instanceof ApiError && [403, 404].includes(err.status)) && count < 2,
  });
  if (q.isLoading) return <section className="ea-panel flow-panel"><Skeleton height={120} /></section>;
  if (!q.data) return null;     // not part of a request (a payables invoice without an order), or no access
  const f = q.data;
  const onRequest = meta.key === "procurement.requests";
  return (
    <section className="ea-panel flow-panel" aria-label={tr("Тек на набавката")}>
      <header className="flow-head">
        <div>
          <h2 className="flow-heading">{tr("Тек на набавката")}</h2>
          <p className="flow-sub">
            {onRequest ? null : <><Link to={`/procurement/requests/${f.request.id}`}>{f.request.number || `#${f.request.id}`}</Link>{" · "}</>}
            {f.request.status_label}
            {Number(f.request.estimated_total_value) ? <>{" · "}{tr("проценето")}{" "}{formatMoney(f.request.estimated_total_value)}</> : null}
            {f.request.is_emergency ? <>{" "}<Badge tone="danger">{tr("итно")}</Badge></> : null}
          </p>
        </div>
      </header>
      <StageTrack stages={f.stages} />
      <NextStep flow={f} onDone={refresh} />
      {f.documents.length > 1 ? <Documents docs={f.documents} /> : null}
    </section>
  );
}
