/** A record: where it is in its flow, what can be done next (the one main action last, Уреди and ⋯ before it; delete
 * is the last item of ⋯, after a divider), previous / next in the list it was opened from, its fields grouped, child
 * records as tabs, an activity timeline (history and comments together) and attachments. `/:id/edit` opens the
 * record with its edit dialog over it; closed, it returns to `from=` or the record. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check, ChevronLeft, ChevronRight, Copy, FileText, History as HistoryIcon, MessageSquare, Paperclip, Pencil, Printer, Send, Trash2, X,
} from "@/components/icons";

import { api, ApiError } from "@/api/client";
import type { ActionMeta, FieldMeta, ResourceMeta, Row } from "@/api/types";
import { usePrefs } from "@/app/prefs";
import { useSession } from "@/auth/session";
import { DropZone, type StoredFileRef } from "@/components/inputs";
import { RowsTable } from "@/components/rows";
import {
  Badge, Button, EmptyState, ErrorState, IconButton, LinkButton, Menu, PageHeader, Panel, Skeleton, SkeletonPanel, statusTone, Tabs,
  useConfirm, useToast, type MenuEntry,
} from "@/components/ui";
import { t } from "@/i18n/mk";
import { useDocumentTitle } from "@/layout/Page";
import { displayValue, formatDate, formatDateTime, formatMoney, formatRelative } from "@/lib/format";
import { routeFor, useDelete, useInvalidateResource, useRecord } from "@/meta/hooks";

import { ActionButton, actionApplies, actionKind } from "./actions";
import { hasFlow, ProcurementFlow, useRefreshProcurement } from "./procurementFlow";
import { CHILDREN, ChildTable, CUSTOM, HANDLED_ROWS, PANELS_FIRST, PANELS_WIDE, PLAIN_HEADER, TABS } from "./extensions";
import { MapPicker } from "@/forms/MapPicker";
import { AvatarImage } from "@/forms/Avatar";
import { FORM_BEHAVIOURS } from "@/forms";
import { ResourceFormDialog } from "./ResourceForm";
import { isStatusColumn } from "./ResourceList";
import { safeFrom } from "./ResourceScreen";
import { tr } from "@/i18n";

const SKIP = new Set(["id", "_label", "version"]);
const AUDIT = new Set(["created_at", "updated_at", "created_by", "updated_by"]);
/** Off-path states: shown in the stepper only when the record is in one. */
const NEGATIVE = /(REJECT|CANCEL|VOID|DISPUT|BLOCK|FAIL|LOST|EXPIRED|RETURNED|TERMINATED|BLACKLIST|PASSIVE|INACTIVE|DISPOS|SCRAP|WRITTEN_OFF|ON_HOLD|SUSPEND|EXCEPTION|QUALITY_ISSUE)/;

function FieldValue({ row, field }: { row: Row; field: FieldMeta }) {
  if (field.type === "file") {
    const f = row[field.name] as StoredFileRef | null;
    if (!f) return <span className="muted-cell">{t.none}</span>;
    return f.url ? <a href={f.inline_url ?? f.url} target="_blank" rel="noreferrer" className="file-ref"><FileText aria-hidden />{f.name}</a> : <span>{f.name}</span>;
  }
  const masked = Array.isArray(row._masked) && (row._masked as string[]).includes(field.name);
  if (masked) return <span className="muted">•••</span>;
  const text = displayValue(row, field.name, field.type, field.decimal_places);
  if (isStatusColumn(field.name) && text) return <Badge tone={statusTone(String(row[field.name]))}>{text}</Badge>;
  if (field.type === "boolean") return row[field.name] ? <span className="row-tight"><Check aria-hidden style={{ width: 16, color: "var(--ea-go)" }} />{t.yes}</span> : <span className="muted">{t.no}</span>;
  if (!text) return <span className="muted-cell">{t.none}</span>;
  if (field.type === "fk" && field.related?.endpoint && row[field.name]) {
    return <Link to={`${routeFor(field.related.endpoint)}/${String(row[field.name])}`}>{text}</Link>;
  }
  if (field.type === "decimal" && String(row[field.name]).startsWith("-")) return <span className="neg num">{text}</span>;
  if (field.type === "url") return <a href={text} target="_blank" rel="noreferrer">{text}</a>;
  if (field.type === "email") return <a href={`mailto:${text}`}>{text}</a>;
  return field.type === "text" ? <span className="pre">{text}</span> : <>{text}</>;
}

// ── workflow stepper ─────────────────────────────────────────────────────────

function statusField(meta: ResourceMeta): FieldMeta | undefined {
  return meta.fields.find((f) => f.name === "status" && f.choices?.length) ?? meta.fields.find((f) => isStatusColumn(f.name) && f.choices?.length);
}

function Stepper({ field, value }: { field: FieldMeta; value: string }) {
  const choices = field.choices ?? [];
  const off = NEGATIVE.test(value.toUpperCase());
  const main = choices.filter((c) => !NEGATIVE.test(String(c.value).toUpperCase()));
  if (main.length < 2 || main.length > 10) return null;
  const idx = main.findIndex((c) => String(c.value) === value);
  return (
    <div className="stepper" aria-label={`${field.label}: ${choices.find((c) => String(c.value) === value)?.label ?? value}`}>
      {main.map((c, i) => {
        const state = off ? (i <= idx ? "done" : "") : i < idx ? "done" : i === idx ? "current" : "";
        return (
          <span key={String(c.value)} className="row-tight" style={{ gap: 0 }}>
            {i > 0 ? <span className={`step-line${state === "done" || state === "current" ? " done" : ""}`} aria-hidden /> : null}
            <span className={`step ${state}`} aria-current={state === "current" ? "step" : undefined}>
              <span className="dot">{state === "done" ? <Check aria-hidden /> : null}</span>{c.label}
            </span>
          </span>
        );
      })}
      {off ? (
        <span className="row-tight" style={{ gap: 0 }}>
          <span className="step-line" aria-hidden />
          <span className="step off" aria-current="step"><span className="dot"><X aria-hidden /></span>{choices.find((c) => String(c.value) === value)?.label ?? value}</span>
        </span>
      ) : null}
    </div>
  );
}

// ── activity: history + comments ────────────────────────────────────────────

interface HistoryEntry { at: string; actor: string; action: string; changes: Record<string, unknown>; note: string }
interface CommentEntry { id: number; author: string; body: string; created_at: string }

const ACTION_LABEL: Record<string, string> = {
  create: tr("креираше"), created: tr("креираше"), update: tr("измени"), updated: tr("измени"), delete: tr("избриша"), deleted: tr("избриша"),
  transition: tr("ја смени состојбата"), status: tr("ја смени состојбата"), status_change: tr("ја смени состојбата"),
  submit: tr("поднесе"), submitted: tr("поднесе"), approved: tr("одобри"), rejected: tr("одби"), returned: tr("врати"), cancelled: tr("откажа"),
  sent: tr("испрати"), converted: tr("конвертира"), archived: tr("архивира"), imported: tr("увезе"), duplicated: tr("дуплира"), closed: tr("затвори"),
  noted: tr("забележа"), block: tr("блокира"), blacklist: tr("стави на црна листа"), deactivate: tr("деактивира"), activate: tr("активира"),
  selected: tr("избра"), evaluated: tr("оцени"), bank_verify: tr("ја потврди банкарската сметка"), gate_grace: tr("користеше преоден период"),
};
/** Workflow codes (APPROVAL_APPROVED, RFQ_SENT …) read word by word; an unknown code reads neutrally, never raw. */
const ACTION_WORDS: Record<string, string> = {
  approval: tr("одобрување"), approved: tr("одобрено"), rejected: tr("одбиено"), returned: tr("вратено"), changes: tr("измени"), requested: tr("побарано"),
  finance: tr("финансии"), final: tr("конечно"), pm: tr("раководител"), rfq: tr("барање за понуди"), po: tr("нарачка"), issued: tr("издадена"),
  sent: tr("испратено"), created: tr("креирано"), offer: tr("понуда"), offers: tr("понуди"), received: tr("примено"), invoice: tr("фактура"),
  receipt: tr("приемница"), corrected: tr("корегирано"), stock: tr("залиха"), checked: tr("проверена"), supplier: tr("добавувач"),
  confirmed: tr("потврдено"), quality: tr("квалитет"), issue: tr("проблем"), duplicate: tr("дупликат"), override: tr("потврден"), to: tr("до"),
};
function actionText(action: string | undefined): string {
  const code = (action ?? "").toLowerCase();
  if (!code) return tr("направи промена");
  if (ACTION_LABEL[code]) return ACTION_LABEL[code];
  const words = code.split("_").map((w) => ACTION_WORDS[w]);
  return words.every(Boolean) ? tr("евидентираше: {0}", words.join(" ")) : tr("направи промена");
}

/** Audit changes as [field, [from, to]] pairs, only the record's own labelled fields (a related list or an internal
 * key would read as a raw English code). Workflow logs wrap them as {old, new, entity_name}: the record's own fields
 * are diffed; a child record's event (an approval, a bank account) is told by the action line alone. */
function changeEntries(meta: ResourceMeta, changes: Record<string, unknown> | null | undefined): [string, unknown][] {
  return rawChangeEntries(meta, changes).filter(([k]) => meta.fields.some((f) => f.name === k));
}

function rawChangeEntries(meta: ResourceMeta, changes: Record<string, unknown> | null | undefined): [string, unknown][] {
  if (!changes) return [];
  const { old: before, new: after, entity_name: entityName } = changes as { old?: unknown; new?: unknown; entity_name?: unknown };
  if ((before !== undefined || after !== undefined) && (typeof before === "object" || typeof after === "object")) {
    const own = !entityName || String(entityName).toLowerCase() === meta.model.split(".").pop();
    if (!own) return [];
    const o = (before ?? {}) as Record<string, unknown>;
    const n = (after ?? {}) as Record<string, unknown>;
    return [...new Set([...Object.keys(o), ...Object.keys(n)])]
      .filter((k) => !/(^id$|_id$|_at$|_by$)/.test(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k]))
      .map((k) => [k, [o[k], n[k]]]);
  }
  return Object.entries(changes).filter(([k]) => !k.startsWith("entity_"));
}

function changeText(meta: ResourceMeta, name: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  const f = meta.fields.find((x) => x.name === name);
  if (f?.choices) return f.choices.find((c) => String(c.value) === String(v))?.label ?? String(v);
  if (typeof v === "boolean") return v ? t.yes : t.no;
  if (f?.type === "date") return formatDate(v);
  if (f?.type === "datetime") return formatDateTime(v);
  if (f?.type === "decimal") return formatMoney(v);
  if (f?.type === "fk") return `#${v}`;
  if (Array.isArray(v)) return v.length === 1 ? tr("1 ставка") : tr("{0} ставки", v.length);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const name = o.label ?? o.name ?? o.title ?? o.number;
    return name != null ? String(name) : tr("изменето");
  }
  const s = String(v);
  return s.length > 140 ? `${s.slice(0, 140)}…` : s;
}

function When({ at }: { at: string }) {
  return <time dateTime={at} title={formatDateTime(at)}>{formatRelative(at)}</time>;
}

export function Activity({ meta, row }: { meta: ResourceMeta; row: Row }) {
  const qc = useQueryClient();
  const toast = useToast();
  const commentsPath = `/records/${meta.model}/${row.id}/comments/`;
  const history = useQuery({
    queryKey: ["history", meta.endpoint, row.id, row.version],
    queryFn: () => api.get<HistoryEntry[]>(`${meta.endpoint}${row.id}/history/`),
  });
  const comments = useQuery({ queryKey: ["comments", commentsPath], queryFn: () => api.get<CommentEntry[]>(commentsPath) });
  const [body, setBody] = useState("");
  const [posting, setPosting] = useState(false);
  const post = async () => {
    if (!body.trim()) return;
    setPosting(true);
    try {
      await api.post(commentsPath, { body: body.trim() });
      setBody("");
      toast(tr("Коментарот е објавен."), "success");
      void qc.invalidateQueries({ queryKey: ["comments", commentsPath] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    } finally {
      setPosting(false);
    }
  };
  type Item = { at: string; kind: "history"; h: HistoryEntry } | { at: string; kind: "comment"; c: CommentEntry };
  const items: Item[] = [
    ...(history.data ?? []).map((h) => ({ at: h.at, kind: "history" as const, h })),
    ...(comments.data ?? []).map((c) => ({ at: c.created_at, kind: "comment" as const, c })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  const labelOf = (name: string) => meta.fields.find((f) => f.name === name)?.label ?? name.replace(/_/g, " ");
  return (
    <div className="stack">
      <div className="stack-sm">
        <label htmlFor="comment-body" className="sr-only">{t.comments}</label>
        <textarea id="comment-body" className="form-control" value={body} onChange={(e) => setBody(e.target.value)} placeholder={tr("Напишете коментар…")}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") void post(); }} style={{ minHeight: 72 }} />
        <div className="row-tight" style={{ justifyContent: "flex-end" }}>
          <span className="xs muted kbd-hint">Ctrl + Enter</span>
          <Button size="sm" variant="primary" icon={Send} busy={posting} disabled={!body.trim()} onClick={() => void post()}>{tr("Објави коментар")}</Button>
        </div>
      </div>
      {history.isLoading || comments.isLoading ? <Skeleton height={80} /> : !items.length ? <EmptyState compact icon={HistoryIcon} title={tr("Сè уште нема активност")} /> : (
        <ol className="timeline">
          {items.slice(0, 40).map((it, i) => it.kind === "comment" ? (
            <li key={`c${it.c.id}`}>
              <span className="t-icon comment"><MessageSquare aria-hidden /></span>
              <div className="t-head"><strong>{it.c.author}</strong>{" "}{tr("коментираше ·")}{" "}<When at={it.at} /></div>
              <div className="t-body t-comment">{it.c.body}</div>
            </li>
          ) : (
            <li key={`h${i}`}>
              <span className="t-icon"><HistoryIcon aria-hidden /></span>
              <div className="t-head">
                <strong>{it.h.actor || tr("Систем")}</strong> {actionText(it.h.action)} · <When at={it.at} />
              </div>
              {it.h.note ? <div className="t-body small">{it.h.note}</div> : null}
              {changeEntries(meta, it.h.changes).length && !/^create/i.test(it.h.action) ? (
                <ul className="change-list">
                  {changeEntries(meta, it.h.changes).slice(0, 12).map(([k, v]) => {
                    const [from, to] = Array.isArray(v) && v.length === 2 ? v : [undefined, v];
                    return (
                      <li key={k}><span className="muted">{labelOf(k)}:</span>{" "}
                        {from !== undefined ? <><span className="from">{changeText(meta, k, from)}</span> → </> : null}
                        <span className="to">{changeText(meta, k, to)}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ── attachments ──────────────────────────────────────────────────────────────

interface AttachmentRow { id: number; category: string; description: string; created_at: string; file?: StoredFileRef; uploaded_by?: string }

function useAttachments(meta: ResourceMeta, row: Row) {
  const path = `/records/${meta.model}/${row.id}/attachments/`;
  return { path, q: useQuery({ queryKey: ["attachments", path], queryFn: () => api.get<AttachmentRow[]>(path) }) };
}

export function Attachments({ meta, row, canEdit }: { meta: ResourceMeta; row: Row; canEdit: boolean }) {
  const { path, q } = useAttachments(meta, row);
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [description, setDescription] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: ["attachments", path] });
  const upload = async (f: File) => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", f);
      const stored = await api.post<StoredFileRef>("/files/", form);
      await api.post(path, { file: stored.id, description });
      setDescription("");
      toast(tr("Прикачено: {0}", f.name), "success");
      refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (a: AttachmentRow) => {
    const ok = await confirm({ title: tr("Отстрани прилог"), text: tr("„{0}“ ќе биде отстранет од записот.", a.file?.name ?? a.description), confirmLabel: tr("Отстрани прилог"), danger: true });
    if (!ok) return;
    try {
      await api.del(`/attachments/${a.id}/`);
      toast(tr("Прилогот е отстранет"), "success");
      refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    }
  };
  return (
    <div className="stack">
      {dialog}
      {canEdit ? (
        <div className="stack-sm">
          <DropZone onFile={(f) => void upload(f)} busy={busy} />
          <input className="form-control" placeholder={tr("Опис на прилогот (незадолжително)")} aria-label={tr("Опис на прилогот")} value={description}
            onChange={(e) => setDescription(e.target.value)} />
        </div>
      ) : null}
      {q.isLoading ? <Skeleton height={60} /> : q.error ? <ErrorState error={q.error} compact /> : !q.data?.length ? <EmptyState compact icon={Paperclip} title={tr("Нема прилози")} /> : (
        <div className="table-responsive table-wrap" style={{ border: "1px solid var(--ea-line)", borderRadius: "var(--ea-r-control)" }}>
          <table className="table ea-table">
            <tbody>
              {q.data.map((a) => (
                <tr key={a.id}>
                  <td>
                    <span className="file-ref"><FileText aria-hidden />
                      {a.file?.url ? <a href={a.file.inline_url ?? a.file.url} target="_blank" rel="noreferrer">{a.file.name}</a> : a.file?.name}
                    </span>
                    {a.description ? <div className="small muted">{a.description}</div> : null}
                  </td>
                  <td className="small muted nowrap"><When at={a.created_at} />{a.uploaded_by ? ` · ${a.uploaded_by}` : ""}</td>
                  {canEdit ? <td className="right" style={{ width: 44 }}><IconButton label={`${t.remove}: ${a.file?.name ?? ""}`} icon={Trash2} size="sm" onClick={() => void remove(a)} /></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── fields, grouped ──────────────────────────────────────────────────────────

function groupFields(fields: FieldMeta[]) {
  const main = fields.filter((f) => !["text", "json"].includes(f.type) && !AUDIT.has(f.name) && f.type !== "decimal");
  const amounts = fields.filter((f) => f.type === "decimal");
  const notes = fields.filter((f) => ["text", "json"].includes(f.type));
  return { main, amounts, notes };
}

/** The coordinates of a record (the first pair with both set), for its map. */
function gpsOf(row: Row): [string, string] | undefined {
  return GPS_PAIRS.find(([a, b]) => Number(row[a]) && Number(row[b]));
}

/** Fields as the form's sections, each at its form width; empty sections left out; fields of no section after. */
function SectionedFields({ meta, row, fields }: { meta: ResourceMeta; row: Row; fields: FieldMeta[] }) {
  const behaviour = FORM_BEHAVIOURS[meta.key]!;
  const ctx = { creating: false, row, data: {}, touched: new Set<string>() };
  const widths = { ...(typeof behaviour.widths === "function" ? behaviour.widths(row, ctx) : behaviour.widths), ...behaviour.detailWidths };
  const byName = new Map(fields.map((f) => [f.name, f]));
  const listed = new Set((behaviour.sections ?? []).flatMap((s) => s.fields));
  // the section with the coordinates shows the map, set or not (centred on the place's name until they are)
  const gps = GPS_PAIRS.find(([a]) => (behaviour.sections ?? []).some((s) => s.fields.includes(a)));
  const filled = (f: FieldMeta) => f.type === "boolean" || Boolean(displayValue(row, f.name, f.type));
  const groups = [
    ...(behaviour.sections ?? []).map((s) => ({ title: s.title, names: s.fields, fields: s.fields.map((n) => byName.get(n)).filter(Boolean) as FieldMeta[] })),
    { title: tr("Друго"), names: [] as string[], fields: fields.filter((f) => !listed.has(f.name) && !AUDIT.has(f.name) && filled(f)) },
  ];
  return (
    <div className="stack">
      {groups.map((g) => {
        const map = gps && g.names.includes(gps[0]);
        if (!map && !g.fields.some(filled)) return null;
        return (
          <Panel key={g.title} title={g.title}>
            <dl className="dl form-grid">
              {g.fields.map((f) => (
                <div key={f.name} className={widths[f.name] ?? (["text", "json"].includes(f.type) ? "w-12" : "w-4")}>
                  <dt>{f.label}</dt><dd className={f.type === "decimal" ? "num" : undefined}><FieldValue row={row} field={f} /></dd>
                </div>
              ))}
            </dl>
            {map ? <div className="detail-map"><MapPicker readOnly lat={row[gps[0]]} lng={row[gps[1]]} place={String(row.location ?? "")} /></div> : null}
          </Panel>
        );
      })}
      {meta.fields.filter((f) => f.type === "rows" && !(HANDLED_ROWS[meta.key] ?? []).includes(f.name)).map((f) => (
        <Panel key={f.name} title={f.label} flush><RowsTable field={f} rows={(row[f.name] as Row[]) ?? []} /></Panel>
      ))}
    </div>
  );
}

function FieldsPanel({ meta, row, fields }: { meta: ResourceMeta; row: Row; fields: FieldMeta[] }) {
  if (FORM_BEHAVIOURS[meta.key]?.detailBySections) return <SectionedFields meta={meta} row={row} fields={fields} />;
  const { main, amounts, notes } = groupFields(fields);
  return (
    <div className="stack">
      <Panel title={t.details}>
        <dl className="dl">
          {main.map((f) => <div key={f.name}><dt>{f.label}</dt><dd><FieldValue row={row} field={f} /></dd></div>)}
        </dl>
      </Panel>
      {amounts.length ? (
        <Panel title={tr("Износи")}>
          <dl className="dl">
            {amounts.map((f) => <div key={f.name}><dt>{f.label}</dt><dd className="num" style={{ fontWeight: 500 }}><FieldValue row={row} field={f} /></dd></div>)}
          </dl>
        </Panel>
      ) : null}
      {notes.filter((f) => displayValue(row, f.name, f.type)).length ? (
        <Panel title={tr("Опис и белешки")}>
          <dl className="dl">
            {notes.filter((f) => displayValue(row, f.name, f.type)).map((f) => <div key={f.name} className="wide"><dt>{f.label}</dt><dd><FieldValue row={row} field={f} /></dd></div>)}
          </dl>
        </Panel>
      ) : null}
      {meta.fields.filter((f) => f.type === "rows" && !(HANDLED_ROWS[meta.key] ?? []).includes(f.name)).map((f) => (
        <Panel key={f.name} title={f.label} flush><RowsTable field={f} rows={(row[f.name] as Row[]) ?? []} /></Panel>
      ))}
    </div>
  );
}

function SideFacts({ meta, row }: { meta: ResourceMeta; row: Row }) {
  const facts: [string, ReactNode][] = [];
  const by = (k: string) => (row[`${k}_label`] ?? row[k]) as string | undefined;
  if (row.created_at) facts.push([t.createdAt, <span title={formatDateTime(row.created_at)}>{formatRelative(row.created_at)}{by("created_by") ? ` · ${by("created_by")}` : ""}</span>]);
  if (row.updated_at) facts.push([t.updatedAt, <span title={formatDateTime(row.updated_at)}>{formatRelative(row.updated_at)}{by("updated_by") ? ` · ${by("updated_by")}` : ""}</span>]);
  if (row.version !== undefined) facts.push([t.version, row.version]);
  facts.push([tr("Број во системот"), `#${row.id}`]);
  return (
    <Panel title={tr("Запис")}>
      <dl className="fact-list">
        {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <p className="xs muted" style={{ marginTop: 8 }}>{meta.title_singular}</p>
    </Panel>
  );
}

// ── the record's previous / next in its list ─────────────────────────────────

/** The list it was opened from leaves its ids in sessionStorage (ResourceList); without them, nothing shows. */
function Toolkit({ meta, id }: { meta: ResourceMeta; id: number }) {
  const route = routeFor(meta.endpoint);
  const ctx = useMemo(() => {
    try { return JSON.parse(window.sessionStorage.getItem(`eacore.list.${meta.key}`) ?? "null") as { ids: number[]; title: string; search: string } | null; }
    catch { return null; }
  }, [meta.key]);
  const i = ctx?.ids.indexOf(id) ?? -1;
  if (!ctx || i < 0) return null;
  const prev = ctx.ids[i - 1], next = ctx.ids[i + 1];
  return (
    <nav className="record-toolkit" aria-label={tr("Записи во листата")}>
      {prev ? <LinkButton size="sm" variant="ghost" icon={ChevronLeft} to={`${route}/${prev}`}>{t.previous}</LinkButton> : <Button size="sm" variant="ghost" icon={ChevronLeft} disabled>{t.previous}</Button>}
      <span className="num">{i + 1} {t.of} {ctx.ids.length} {t.inList} <Link to={`${route}${ctx.search}`}>„{ctx.title}“</Link></span>
      {next ? <LinkButton size="sm" variant="ghost" to={`${route}/${next}`}>{t.next}<ChevronRight aria-hidden /></LinkButton> : <Button size="sm" variant="ghost" disabled>{t.next}<ChevronRight aria-hidden /></Button>}
    </nav>
  );
}

// ── the screen ───────────────────────────────────────────────────────────────

type TabKey = string;

export function ResourceDetail({ meta, id, variant = "page", edit = false }: {
  meta: ResourceMeta; id: string; variant?: "page" | "drawer";
  /** Opened at `/:id/edit`: the edit dialog starts open, and closing it leaves the route. */
  edit?: boolean;
}) {
  const record = useRecord(meta.endpoint, id);
  const [editing, setEditing] = useState(edit);
  const [tab, setTab] = useState<TabKey>("details");
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const toast = useToast();
  const remove = useDelete(meta.endpoint);
  const invalidate = useInvalidateResource(meta.endpoint);
  const { confirm, dialog } = useConfirm();
  const { pushRecent, forgetRecent } = usePrefs();
  const { can } = useSession();
  const refreshProcurement = useRefreshProcurement();
  const row = record.data;
  const route = routeFor(meta.endpoint);
  const title = row ? String(row._label ?? `#${row.id}`) : "";
  const page = variant === "page";
  useDocumentTitle(page ? (title ? `${title} — ${meta.title}` : meta.title_singular) : undefined);

  useEffect(() => {
    if (row && page) pushRecent({ route: `${route}/${row.id}`, title, kind: meta.title_singular || meta.title });
  }, [row?.id, title]); // eslint-disable-line react-hooks/exhaustive-deps

  // a record that is gone or forbidden leaves the recent list (it was opened before a delete or a reset)
  useEffect(() => {
    const status = (record.error as { status?: number } | null)?.status;
    if (status === 404 || status === 403) forgetRecent(`${route}/${id}`);
  }, [record.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const childSpecs = useMemo(() => CHILDREN[meta.key] ?? [], [meta.key]);
  const ownTabs = TABS[meta.key] ?? [];
  const attachments = useQuery({
    queryKey: ["attachments", `/records/${meta.model}/${id}/attachments/`],
    queryFn: () => api.get<AttachmentRow[]>(`/records/${meta.model}/${id}/attachments/`),
    enabled: page && Boolean(row),
  });

  if (record.isLoading) return <div className="stack"><Skeleton width="40%" height={28} /><SkeletonPanel height={260} /></div>;
  if (record.error || !row) return <ErrorState error={record.error} onRetry={() => void record.refetch()} />;

  const actions = meta.actions.filter((a) => a.detail && actionApplies(a, row));
  const transitions = actions.filter((a) => actionKind(a) === "action");
  const reports = actions.filter((a) => actionKind(a) !== "action");
  // a procurement document's main step is the flow guide's button; its other steps stay in ⋯
  const guided = hasFlow(meta, row);
  const primary: ActionMeta | undefined = guided ? undefined
    : transitions.find((a) => a.variant === "primary" && !a.danger) ?? transitions.find((a) => !a.danger);
  const others = transitions.filter((a) => a !== primary);
  // a person's record (the form has their photo as an avatar): the photo goes on the title line, not in the fields
  const avatar = FORM_BEHAVIOURS[meta.key]?.avatar;
  const fields = meta.fields.filter((f) => !SKIP.has(f.name) && f.type !== "rows" && !f.write_only && !f.hidden
    && f.name !== avatar?.field);
  const sField = statusField(meta);
  const sValue = sField ? String(row[sField.name] ?? "") : "";
  const sLabel = sField ? displayValue(row, sField.name, sField.type) : "";
  const Custom = CUSTOM[meta.key];
  const panelsWide = PANELS_WIDE.has(meta.key);
  const panelsFirst = PANELS_FIRST.has(meta.key) || panelsWide;
  const sectioned = Boolean(FORM_BEHAVIOURS[meta.key]?.detailBySections);
  // a procurement document: the request's flow guide stands in for the status steps (it spans every document)
  const flow = guided;
  const afterAction = flow ? refreshProcurement : invalidate;

  const onDelete = async () => {
    const ok = await confirm({
      title: tr("Да се избрише „{0}“?", title), text: t.confirmDelete,
      confirmLabel: `${t.delete} ${(meta.title_singular || tr("запис")).toLowerCase()}`, danger: true,
    });
    if (!ok) return;
    try {
      await remove.mutateAsync({ id: row.id, version: row.version });
      toast(tr("Записот е избришан."), "success", { description: title });
      navigate(route);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : String(err), "danger");
    }
  };

  const menuItems: MenuEntry[] = [
    ...others.map((a) => ({ label: a.label, danger: a.danger, onSelect: () => document.getElementById(`dact-${a.name}`)?.click() })),
    ...reports.map((a) => ({ label: a.label, icon: actionKind(a) === "download" ? Printer : FileText, separatorBefore: false,
      onSelect: () => document.getElementById(`dact-${a.name}`)?.click() })),
    ...(meta.permissions.add && page ? [{ label: t.duplicate, icon: Copy, to: `${route}/new?copy=${row.id}` }] : []),
    ...(meta.permissions.delete ? [{ label: t.deleteRecord, icon: Trash2, danger: true, separatorBefore: true, onSelect: () => void onDelete() }] : []),
  ];

  const actionBar = (
    <>
      {meta.permissions.edit ? <Button icon={Pencil} onClick={() => setEditing(true)}>{t.edit}</Button> : null}
      <Menu label={t.moreActions} items={menuItems} />
      {primary ? <ActionButton meta={meta} action={primary} row={row} onDone={afterAction} size="md" variant="primary" /> : null}
      <div style={{ display: "none" }}>
        {[...others, ...reports].map((a) => <ActionButton key={a.name} meta={meta} action={a} row={row} onDone={afterAction} domId={`dact-${a.name}`} />)}
      </div>
    </>
  );

  // edited in a dialog over the record, as every form is; opened at `/:id/edit`, closing it leaves for `from` or the record
  const leaveEdit = () => { if (edit) navigate(safeFrom(search.get("from")) ?? `${route}/${row.id}`, { replace: true }); };
  const editForm = editing ? (
    <ResourceFormDialog meta={meta} row={row} title={`${t.edit}: ${title}`}
      onClose={() => { setEditing(false); void record.refetch(); leaveEdit(); }}
      onSaved={() => { setEditing(false); invalidate(); leaveEdit(); }} />
  ) : null;

  if (variant === "drawer") {
    return (
      <div className="stack">
        {dialog}
        <div className="row">{sLabel ? <Badge tone={statusTone(sValue)}>{sLabel}</Badge> : null}<span className="spacer" />{actionBar}</div>
        {flow ? <ProcurementFlow meta={meta} row={row} /> : sField ? <Stepper field={sField} value={sValue} /> : null}
        {Custom && panelsFirst ? <Custom meta={meta} row={row} /> : null}
        <FieldsPanel meta={meta} row={row} fields={fields} />
        {editForm}
      </div>
    );
  }

  const tabs = [
    { key: "details", label: t.details },
    ...ownTabs.map((x) => ({ key: `own:${x.key}`, label: x.label })),
    ...childSpecs.map((s) => ({ key: `child:${s.path}`, label: s.label })),
    { key: "activity", label: t.activity },
    { key: "attachments", label: t.attachments, count: attachments.data?.length || undefined },
  ];

  return (
    <div className="stack">
      {dialog}
      <PageHeader
        back={{ to: route, label: meta.title }}
        title={title}
        media={avatar ? <AvatarImage value={row[avatar.field]} name={avatar.name(row) || title} className="is-title" /> : undefined}
        status={sLabel ? <Badge tone={statusTone(sValue)}>{sLabel}</Badge> : null}
        subtitle={PLAIN_HEADER.has(meta.key) ? undefined : meta.title_singular}
        actions={actionBar}
      >
        {sField && !flow && !PLAIN_HEADER.has(meta.key) ? <div style={{ marginTop: 10 }}><Stepper field={sField} value={sValue} /></div> : null}
      </PageHeader>
      {PLAIN_HEADER.has(meta.key) ? null : <Toolkit meta={meta} id={row.id} />}
      {editForm}
      {flow ? <ProcurementFlow meta={meta} row={row} /> : null}
      <Tabs<TabKey> value={tab} onChange={setTab} tabs={tabs} label={title} />
      {tab === "details" && Custom && panelsWide ? <Custom meta={meta} row={row} /> : null}
      {tab === "details" ? (
        <div className="detail-grid">
          <div className="stack">
            {Custom && panelsFirst && !panelsWide ? <Custom meta={meta} row={row} /> : null}
            <FieldsPanel meta={meta} row={row} fields={fields} />
            {sectioned ? null : <LocationMap row={row} />}
            {Custom && !panelsFirst ? <Custom meta={meta} row={row} /> : null}
          </div>
          <div className="detail-side">
            {childSpecs.length || ownTabs.length ? (
              <Panel title={tr("Поврзани записи")}>
                <div className="stack-sm">
                  {ownTabs.map((x) => (
                    <button key={x.key} type="button" className="btn btn-ghost" style={{ justifyContent: "space-between" }} onClick={() => setTab(`own:${x.key}`)}>
                      {x.label}<ChevronRight aria-hidden />
                    </button>
                  ))}
                  {childSpecs.map((s) => (
                    <button key={s.path} type="button" className="btn btn-ghost" style={{ justifyContent: "space-between" }} onClick={() => setTab(`child:${s.path}`)}>
                      {s.label}<ChevronRight aria-hidden />
                    </button>
                  ))}
                </div>
              </Panel>
            ) : null}
            <SideFacts meta={meta} row={row} />
          </div>
        </div>
      ) : null}
      {ownTabs.filter((x) => tab === `own:${x.key}`).map((x) => <x.render key={x.key} meta={meta} row={row} />)}
      {tab.startsWith("child:") ? (
        <ChildTable spec={childSpecs.find((s) => `child:${s.path}` === tab)!} parent={row} />
      ) : null}
      {tab === "activity" ? <Panel><Activity meta={meta} row={row} /></Panel> : null}
      {tab === "attachments" ? <Panel><Attachments meta={meta} row={row} canEdit={(meta.permissions.attach ?? meta.permissions.edit) || can("*")} /></Panel> : null}
    </div>
  );
}

/** A record with coordinates shows its place (reference request / offer / work order / project pages). */
const GPS_PAIRS: [string, string][] = [["gps_latitude", "gps_longitude"], ["gps_lat", "gps_lng"]];

function LocationMap({ row }: { row: Row }) {
  const pair = gpsOf(row);
  if (!pair) return null;
  return <Panel title={tr("Локација")} flush><MapPicker readOnly lat={row[pair[0]]} lng={row[pair[1]]} /></Panel>;
}
