/** My approvals inbox (decide here, or open the record when the module decides there) and my notifications. */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Check, CheckCheck, ChevronLeft, ChevronRight, CornerUpLeft, ExternalLink, Inbox, X } from "@/components/icons";

import { api, ApiError } from "@/api/client";
import type { Page as ApiPage, Row } from "@/api/types";
import { Alert, Badge, Button, EmptyState, ErrorState, Field, IconButton, LinkButton, Modal, PageHeader, Panel, Segmented, SkeletonRows, useToast } from "@/components/ui";
import { t } from "@/i18n/mk";
import { Page } from "@/layout/Page";
import { formatDateTime, formatMoney, formatNumber, formatRelative, formatAmount } from "@/lib/format";
import { tr } from "@/i18n";

type Decision = "APPROVE" | "ACCEPT" | "REJECT" | "RETURN";

const DECISION: Record<Decision, { title: string; button: string; done: string }> = {
  APPROVE: { title: tr("Одобри"), button: tr("Одобри"), done: tr("Одобрено") },
  ACCEPT: { title: tr("Прифати"), button: tr("Прифати"), done: tr("Прифатено") },
  RETURN: { title: tr("Врати на дополнување"), button: tr("Врати"), done: tr("Вратено") },
  REJECT: { title: tr("Одбиј"), button: tr("Одбиј"), done: tr("Одбиено") },
};

const PAGE = 50;

function Pager({ page, pages, set }: { page: number; pages: number; set: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <span className="spacer" />
      <IconButton label={tr("Претходна страна")} icon={ChevronLeft} size="sm" variant="default" disabled={page <= 1} onClick={() => set(page - 1)} />
      <span className="num">{t.page} {page} {t.of} {pages}</span>
      <IconButton label={tr("Следна страна")} icon={ChevronRight} size="sm" variant="default" disabled={page >= pages} onClick={() => set(page + 1)} />
    </div>
  );
}

export function InboxScreen() {
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["inbox", "all", page], queryFn: () => api.get<ApiPage<Row>>("/workflow/inbox/", { page_size: PAGE, page }), placeholderData: (p) => p });
  const [acting, setActing] = useState<{ row: Row; decision: Decision } | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = q.data?.results ?? [];
  const groups = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows) {
      const k = String(r.definition_label ?? r.definition_code ?? tr("Друго"));
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows]);

  const act = async () => {
    if (!acting) return;
    setError("");
    setBusy(true);
    try {
      await api.post(`/workflow/inbox/${acting.row.id}/act/`, { decision: acting.decision, comment });
      toast(`${DECISION[acting.decision].done}: ${String(acting.row.title)}`, "success");
      setActing(null);
      setComment("");
      void qc.invalidateQueries({ queryKey: ["inbox"] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const needsComment = acting && (acting.decision === "REJECT" || acting.decision === "RETURN");

  return (
    <Page title={t.inbox}>
      <PageHeader title={t.inbox} subtitle={q.data ? (q.data.count ? tr("{0} барања чекаат ваша одлука", formatNumber(q.data.count, 0)) : tr("Нема ништо што чека ваша одлука")) : " "} />
      {q.isLoading ? <Panel flush><SkeletonRows rows={6} cols={5} /></Panel> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !rows.length ? (
        <Panel><EmptyState icon={Inbox} title={tr("Сè е решено")}>{tr("Кога некој ќе побара ваше одобрување, ќе се појави тука и во известувањата.")}</EmptyState></Panel>
      ) : groups.map(([flow, list]) => (
        <Panel key={flow} title={flow} sub={`${list.length} ${list.length === 1 ? tr("барање") : tr("барања")}`} flush>
          <div className="table-responsive table-wrap">
            <table className="table ea-table">
              <thead><tr><th>{tr("Барање")}</th><th>{tr("Фаза")}</th><th className="num">{tr("Износ")}</th><th>{tr("Поднесено")}</th><th aria-label={t.actions} /></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="wrap">{r.target_route ? <Link to={String(r.target_route)}>{String(r.title)}</Link> : <span className="strong">{String(r.title)}</span>}</td>
                    <td><Badge tone="warning">{String(r.stage_name ?? "")}</Badge></td>
                    <td className="num">{r.amount ? formatMoney(r.amount) : <span className="muted-cell">—</span>}</td>
                    <td className="small nowrap"><span title={formatDateTime(r.created_at)}>{formatRelative(r.created_at)}</span><div className="xs muted">{String(r.initiated_by_label ?? "")}</div></td>
                    <td className="right nowrap">
                      {r.requires_external_action ? (
                        r.target_route ? <LinkButton size="sm" icon={ExternalLink} to={String(r.target_route)}>{tr("Одлучи во записот")}</LinkButton> : null
                      ) : (
                        <div className="row-tight" style={{ justifyContent: "flex-end" }}>
                          <Button size="sm" variant="danger" icon={X} onClick={() => { setError(""); setActing({ row: r, decision: "REJECT" }); }}>{tr("Одбиј")}</Button>
                          <Button size="sm" icon={CornerUpLeft} onClick={() => { setError(""); setActing({ row: r, decision: "RETURN" }); }}>{tr("Врати")}</Button>
                          <Button size="sm" variant="primary" icon={Check} onClick={() => { setError(""); setActing({ row: r, decision: "APPROVE" }); }}>
                            {String(r.approve_label || tr("Одобри"))}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ))}
      {q.data ? <Pager page={page} pages={q.data.pages} set={setPage} /> : null}
      {acting ? (
        <Modal title={`${DECISION[acting.decision].title}: ${String(acting.row.title)}`}
          description={`${String(acting.row.definition_label ?? "")} · ${String(acting.row.stage_name ?? "")}${acting.row.amount ? ` · ${formatAmount(acting.row.amount)}` : ""}`}
          onClose={() => setActing(null)}
          footer={<>
            <Button onClick={() => setActing(null)}>{t.cancel}</Button>
            <Button variant={acting.decision === "REJECT" ? "danger-solid" : "primary"} busy={busy}
              onClick={() => { if (needsComment && !comment.trim()) { setError(tr("Внесете причина: подносителот ќе ја види.")); return; } void act(); }}>
              {acting.decision === "APPROVE" ? String(acting.row.approve_label || DECISION.APPROVE.button) : DECISION[acting.decision].button}
            </Button>
          </>}>
          <div className="stack">
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Field label={needsComment ? tr("Причина") : tr("Коментар (незадолжително)")} required={Boolean(needsComment)} htmlFor="wf-comment"
              help={needsComment ? tr("Подносителот ќе ја види причината.") : undefined}>
              <textarea id="wf-comment" className="form-control" value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}

const LEVEL_TONE: Record<string, string> = { WARNING: "is-stop", ACTION: "is-caution", SUCCESS: "is-go", INFO: "is-info" };

export function NotificationsScreen() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [filter, setFilter] = useState<"unread" | "all">("unread");
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["notifications", "list", filter, page],
    queryFn: () => api.get<ApiPage<Row>>("/workflow/notifications/", { page_size: PAGE, page, ...(filter === "unread" ? { is_read: "false" } : {}) }),
    placeholderData: (p) => p,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["notifications"] });
  const markRead = async (n: Row) => {
    await api.post(`/workflow/notifications/${n.id}/read/`).catch(() => undefined);
    refresh();
  };
  const rows = q.data?.results ?? [];
  return (
    <Page title={t.notifications}>
      <PageHeader title={t.notifications}
        controls={<Segmented label={tr("Прикажи")} value={filter} onChange={(v) => { setFilter(v); setPage(1); }}
          options={[{ value: "unread", label: tr("Непрочитани") }, { value: "all", label: tr("Сите") }]} />}
        actions={<>
          <Button icon={CheckCheck} onClick={async () => {
            try { await api.post("/workflow/notifications/read-all/"); toast(tr("Сите известувања се означени како прочитани"), "success"); refresh(); }
            catch (err) { toast((err as Error).message, "danger"); }
          }}>{t.markAllRead}</Button>
        </>} />
      <Panel flush>
        {q.isLoading ? <SkeletonRows rows={6} cols={3} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !rows.length ? (
          <EmptyState icon={Bell} title={filter === "unread" ? tr("Нема непрочитани известувања") : tr("Нема известувања")} />
        ) : (
          <ul className="feed">
            {rows.map((n) => (
              <li key={n.id}>
                <div className={`notif-row${n.is_read ? " read" : ""}`}>
                  <span className={`ea-dot ${LEVEL_TONE[String(n.level)] ?? "is-info"}`} title={String(n.level_display ?? n.level)} aria-hidden />
                  <div className="grow">
                    {n.route ? (
                      <button type="button" className="link-button n-title" onClick={() => { void markRead(n); navigate(String(n.route)); }}>{String(n.title)}</button>
                    ) : <span className="n-title">{String(n.title)}</span>}
                    {n.message ? <span className="n-sub">{String(n.message)}</span> : null}
                    <time className="n-sub" dateTime={String(n.created_at)} title={formatDateTime(n.created_at)}>{formatRelative(n.created_at)}</time>
                  </div>
                  {!n.is_read ? <IconButton label={t.markRead} icon={Check} size="sm" onClick={() => void markRead(n)} /> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {q.data ? <Pager page={page} pages={q.data.pages} set={setPage} /> : null}
      </Panel>
    </Page>
  );
}
