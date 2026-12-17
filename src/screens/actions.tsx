/** Server-declared actions: state transitions and operations (POST, optional input form), reports (GET,
 * rendered from their JSON) and downloads. Shown only when allowed and when the record's state matches. */
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { api, ApiError, buildUrl, newIdempotencyKey, type Query } from "@/api/client";
import type { ActionInput, ActionMeta, ResourceMeta, Row } from "@/api/types";
import { DateInput, FileInput, RelatedMulti, RelatedSelect, type StoredFileRef } from "@/components/inputs";
import { JsonView } from "@/components/JsonView";
import { useTrackTask } from "@/components/tasks";
import { Alert, Button, Field, Modal, Spinner, Switch, useConfirm, useToast } from "@/components/ui";
import { t } from "@/i18n/mk";
import { tr } from "@/i18n";
import { todayISO } from "@/lib/format";

import { ACTION_FORMS } from "./actionForms";

export function actionApplies(action: ActionMeta, row?: Row): boolean {
  if (!action.allowed) return false;
  if (action.methods?.includes("PUT")) return false;   // collection replacements have their own editors
  if (!row) return true;
  return Object.entries(action.when ?? {}).every(([field, values]) => values.includes(String(row[field] ?? "")));
}

export function actionKind(action: ActionMeta): "action" | "report" | "download" {
  if (action.download || action.kind === "download") return "download";
  if (action.kind === "report") return "report";
  if (action.methods.length === 1 && action.methods[0] === "GET") return "report";
  return "action";
}

function actionUrl(meta: ResourceMeta, action: ActionMeta, row?: Row) {
  return action.detail && row ? `${meta.endpoint}${row.id}/${action.url_path}/` : `${meta.endpoint}${action.url_path}/`;
}

const INPUT_LABELS: Record<string, string> = {
  reason: tr("Причина"), comment: tr("Коментар"), note: tr("Белешка"), payment_date: tr("Датум на плаќање"), date: tr("Датум"),
  amount: tr("Износ"), status: tr("Статус"), source: tr("Извор"), file: tr("Датотека"), year: tr("Година"), month: tr("Месец"),
};

function InputControl({ input, value, onChange }: { input: ActionInput; value: unknown; onChange: (v: unknown) => void }) {
  const id = `action-${input.name}`;
  const str = value === undefined || value === null ? "" : String(value);
  switch (input.type) {
    case "date":
      return <DateInput id={id} value={str} onChange={(v) => onChange(v ?? "")} />;
    case "number":
    case "decimal":
      return <input id={id} className="form-control num" inputMode="decimal" value={str} onChange={(e) => onChange(e.target.value.replace(",", "."))} />;
    case "boolean":
      return <Switch id={id} checked={Boolean(value)} onChange={onChange} label={input.label ?? INPUT_LABELS[input.name] ?? input.name} />;
    case "file":
      return <FileInput value={(value as StoredFileRef) ?? null} onChange={onChange} />;
    case "choice":
      return (
        <select id={id} className="form-control" value={str} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t.choose}</option>
          {(input.choices ?? []).map((c) => <option key={String(c.value)} value={String(c.value)}>{c.label}</option>)}
        </select>
      );
    case "ref":
      return <RelatedSelect id={id} related={{ endpoint: input.endpoint }} value={(value as number) ?? null} onChange={(v) => onChange(v)} />;
    case "refs":
      return <RelatedMulti related={{ endpoint: input.endpoint }} value={(value as number[]) ?? []} onChange={onChange} />;
    case "text":
      return <textarea id={id} className="form-control" value={str} onChange={(e) => onChange(e.target.value)} />;
    default:
      return <input id={id} className="form-control" value={str} onChange={(e) => onChange(e.target.value)} />;
  }
}

function initialInputs(inputs: ActionInput[]): Record<string, unknown> {
  const now = new Date();
  const values: Record<string, unknown> = {};
  for (const i of inputs) {
    if (i.name === "year") values.year = String(now.getFullYear());
    if (i.name === "month") values.month = String(now.getMonth() + 1);
    // dates of the event start at today (payment, invoice, service date), as the reference forms do
    if (i.type === "date" && (i.required || ["date", "payment_date", "invoice_date"].includes(i.name))) values[i.name] = todayISO();
  }
  return values;
}

function toQuery(values: Record<string, unknown>): Query {
  const q: Query = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    q[k] = v === true ? "1" : Array.isArray(v) ? (v as number[]) : String(v);
  }
  return q;
}

function GenericActionButton({
  meta, action, row, onDone, size = "sm", domId, variant,
}: {
  meta: ResourceMeta;
  action: ActionMeta;
  row?: Row;
  onDone?: (result: unknown) => void;
  size?: "sm" | "md";
  /** id of the trigger button, so a menu item can open this action. */
  domId?: string;
  variant?: "primary" | "default";
}) {
  const inputs = action.input ?? [];
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, unknown>>(() => initialInputs(inputs));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<unknown>(undefined);
  const toast = useToast();
  const track = useTrackTask();
  const { confirm, dialog } = useConfirm();
  if (!actionApplies(action, row)) return null;

  const url = actionUrl(meta, action, row);
  const kind = actionKind(action);

  const runReport = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.get(url, toQuery(values)));
    } catch (err) {
      if (err instanceof ApiError) setError(err);
      else toast(String(err), "danger");
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(body)) {
        payload[k] = v && typeof v === "object" && !Array.isArray(v) && "id" in (v as object) ? (v as { id: number }).id : v;
      }
      const res = await api.post<Record<string, unknown> | undefined>(url, payload, {
        version: row?.version ?? null, idempotencyKey: newIdempotencyKey(),
      });
      if (res && typeof res === "object" && "task_id" in res) {
        track(String(res.task_id), action.label);
        setOpen(false);
      } else if (res && typeof res === "object" && !("id" in res && "version" in res) && inputs.length) {
        setResult(res);   // an operation's own summary (created, skipped …): keep the dialog open to show it
        toast(`${action.label}: ${t.done.toLowerCase()}`, "success");
      } else {
        setOpen(false);
        toast(`${action.label}: ${t.done.toLowerCase()}`, "success");
      }
      onDone?.(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err);
        if (!open) toast(err.message, "danger");
      } else {
        toast(String(err), "danger");
      }
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    if (kind === "download") {
      window.open(buildUrl(url), "_blank", "noopener");
      return;
    }
    if (kind === "report") {
      setResult(undefined);
      setError(null);
      setOpen(true);
      if (!inputs.some((i) => i.required)) void runReport();
      return;
    }
    if (inputs.length) {
      setResult(undefined);
      setError(null);
      setOpen(true);
      return;
    }
    if (action.confirm || action.danger) {
      const ok = await confirm({ title: action.label, text: action.confirm || tr("Дали сте сигурни?"), confirmLabel: action.label, danger: action.danger });
      if (!ok) return;
    }
    await runAction({});
  };

  const missing = inputs.filter((i) => i.required && (values[i.name] === undefined || values[i.name] === "" ||
    (Array.isArray(values[i.name]) && !(values[i.name] as unknown[]).length)));
  const generalError = error && !inputs.some((i) => error.fieldError(i.name)) ? error.message : "";
  const v = action.danger ? "danger" : (variant ?? (action.variant === "primary" ? "primary" : "default"));
  return (
    <>
      {dialog}
      <Button id={domId} size={size === "md" ? undefined : "sm"} variant={v} busy={busy && !open} onClick={start}>
        {action.label}
      </Button>
      {open ? (
        <Modal
          title={action.label}
          size={kind === "report" ? "lg" : undefined}
          description={kind !== "report" && action.confirm && result === undefined ? action.confirm : undefined}
          onClose={() => setOpen(false)}
          footer={
            kind === "report" ? (
              <>
                {inputs.length ? <Button variant="primary" busy={busy} disabled={missing.length > 0} onClick={runReport}>{tr("Прикажи извештај")}</Button> : null}
                <Button onClick={() => setOpen(false)}>{t.close}</Button>
              </>
            ) : result !== undefined ? (
              <Button variant="primary" onClick={() => setOpen(false)}>{t.close}</Button>
            ) : (
              <>
                <Button onClick={() => setOpen(false)}>{t.cancel}</Button>
                <Button variant={action.danger ? "danger-solid" : "primary"} busy={busy} disabled={missing.length > 0}
                  onClick={() => runAction(values)}>
                  {action.label}
                </Button>
              </>
            )
          }
        >
          <div className="stack">
            {generalError ? <Alert tone="danger">{generalError}</Alert> : null}
            {(result === undefined || kind === "report") && inputs.length ? (
              <div className="grid-2" style={{ gap: 14 }}>
                {inputs.map((input) => input.type === "boolean" ? (
                  <div key={input.name} className="ea-field" style={{ justifyContent: "flex-end" }}>
                    <InputControl input={input} value={values[input.name]} onChange={(val) => setValues((s) => ({ ...s, [input.name]: val }))} />
                  </div>
                ) : (
                  <Field key={input.name} label={input.label ?? INPUT_LABELS[input.name] ?? input.name} required={input.required}
                    htmlFor={`action-${input.name}`} error={error?.fieldError(input.name)}
                    className={input.type === "text" || input.type === "refs" ? "span-all" : undefined}>
                    <InputControl input={input} value={values[input.name]}
                      onChange={(val) => setValues((s) => ({ ...s, [input.name]: val }))} />
                  </Field>
                ))}
              </div>
            ) : null}
            {kind === "report" && busy ? <Spinner /> : null}
            {result !== undefined ? (
              kind !== "report" ? <Alert tone="success" title={`${action.label}: ${t.done.toLowerCase()}`}><JsonView data={result} /></Alert>
                : <JsonView data={result} title={action.label} />
            ) : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/** An action button: a whole form for actions that have one (actionForms.tsx), otherwise the generic dialog. */
export function ActionButton(props: Parameters<typeof GenericActionButton>[0]) {
  const navigate = useNavigate();
  const Custom = ACTION_FORMS[`${props.meta.key}:${props.action.name}`];
  // an action that makes a record (an RFQ, an order, a receipt, an invoice) opens it: the work continues there
  const opens = props.action.opens;
  const onDone = opens ? (res: unknown) => {
    props.onDone?.(res);
    const id = res && typeof res === "object" ? (res as { id?: unknown }).id : undefined;
    if (typeof id === "number") navigate(`/${opens}/${id}`);
  } : props.onDone;
  if (Custom) return actionApplies(props.action, props.row) ? <Custom {...props} onDone={onDone} /> : null;
  return <GenericActionButton {...props} onDone={onDone} />;
}
