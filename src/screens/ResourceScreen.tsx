/** Route `/:module/:path[/new|/:id|/:id/edit]` → the generic list, record or form of that API resource. Every form is
 * a dialog: `/new` is the list with the new record's dialog open over it, `/:id/edit` the record with its edit dialog
 * open. A form opened from somewhere else carries `from=` (where closing and saving return) and may prefill fields
 * from the link (`/hr/leaves/new?employee=12`) or copy a record (`?copy=42`). */
import { lazy, Suspense, useMemo, type ComponentType } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { ApiError } from "@/api/client";
import type { ResourceMeta, Row } from "@/api/types";
import { ErrorState, Skeleton, SkeletonRows, Spinner } from "@/components/ui";
import { t } from "@/i18n/mk";
import { Page } from "@/layout/Page";
import { endpointFor, routeFor, useInvalidateResource, useMeta, useRecord } from "@/meta/hooks";
import { Forbidden, NotFound } from "@/layout/NotFound";

import { ResourceDetail } from "./ResourceDetail";
import { editableFields, ResourceFormDialog } from "./ResourceForm";
import { ResourceList } from "./ResourceList";

/** Resources with their own full-page editor instead of the record page and the form dialog (the list stays
 * generic): `/new`, `/:id` and `/:id/edit` open it. */
const EDITORS: Record<string, ComponentType<{ meta: ResourceMeta; id?: string }>> = {
  "accounting.journal_entries": lazy(async () => ({ default: (await import("./journalEntry")).JournalEntryEditor })),
};

/** Their new record is still a dialog over the list, as every record is added, with the editor inside: saved, the
 * record's own editor opens. */
type NewDialog = ComponentType<{ meta: ResourceMeta; onClose: () => void; onSaved: (row: Row) => void }>;
const NEW_DIALOGS: Record<string, NewDialog> = {
  "accounting.journal_entries": lazy(async () => ({ default: (await import("./journalEntry")).JournalEntryDialog })),
};

/** Resources with their own list and record screens (the record still edits in the generic form dialog). */
type ListPage = ComponentType<{ meta: ResourceMeta }>;
type RecordPage = ComponentType<{ meta: ResourceMeta; id: string; edit?: boolean }>;
const assets = () => import("./assets/pages");
const LIST_PAGES: Record<string, ListPage> = {
  "accounting.fixed_assets": lazy(async () => ({ default: (await assets()).AssetRegister })),
  "accounting.asset_stocktake": lazy(async () => ({ default: (await assets()).StocktakeList })),
  "accounting.depreciation": lazy(async () => ({ default: (await assets()).DepreciationRunList })),
};
const RECORD_PAGES: Record<string, RecordPage> = {
  "accounting.fixed_assets": lazy(async () => ({ default: (await assets()).AssetCard })),
  "accounting.asset_stocktake": lazy(async () => ({ default: (await assets()).StocktakePage })),
};

/** The resource's list: its own screen, or the generic one. */
function ListOf({ meta }: { meta: ResourceMeta }) {
  const Own = LIST_PAGES[meta.key];
  return Own ? <Suspense fallback={<Spinner />}><Own meta={meta} /></Suspense> : <ResourceList meta={meta} />;
}

/** Only in-app paths are followed (never an outside URL). */
export function safeFrom(from: string | null): string | null {
  return from && from.startsWith("/") && !from.startsWith("//") ? from : null;
}

/** Values to start a form with: link parameters that name an editable field (`/new?vehicle=5&doc_type=INSURANCE`),
 * or a copied record (its number and code are left for the server to give). */
function usePrefill(meta: ResourceMeta, search: URLSearchParams, copy?: Row) {
  return useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const f of editableFields(meta)) {
      if (copy && f.name in copy && !["number", "code"].includes(f.name) && !/(_number|_code)$/.test(f.name)) out[f.name] = copy[f.name];
      const v = search.get(f.name);
      if (v === null || v === "") continue;
      out[f.name] = ["fk", "integer"].includes(f.type) && /^\d+$/.test(v) ? Number(v) : f.type === "boolean" ? v === "true" || v === "1" : v;
    }
    return Object.keys(out).length ? out : undefined;
  }, [meta, search, copy]);
}

/** Closed: back to `from`, to where the link came from, or to the list. */
function useBack(meta: ResourceMeta, from: string | null) {
  const navigate = useNavigate();
  return () => (from ? navigate(from, { replace: true })
    : window.history.state?.idx > 0 ? navigate(-1) : navigate(routeFor(meta.endpoint), { replace: true }));
}

/** The list with an editor's new-record dialog over it; saved, the new record's editor. */
function NewInEditor({ meta, Dialog }: { meta: ResourceMeta; Dialog: NewDialog }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const back = useBack(meta, safeFrom(params.get("from")));
  const title = `${meta.title_singular || meta.title}: ${t.addNew.toLowerCase()}`;
  return (
    <Page title={title}>
      <ResourceList meta={meta} />
      <Suspense fallback={null}>
        <Dialog meta={meta} onClose={back} onSaved={(row) => navigate(`${routeFor(meta.endpoint)}/${row.id}`, { replace: true })} />
      </Suspense>
    </Page>
  );
}

/** The list with the new record's dialog over it; closed or saved, back to `from`, where the link came from, or the list. */
function NewRecord({ meta, endpoint }: { meta: ResourceMeta; endpoint: string }) {
  const [params] = useSearchParams();
  const invalidate = useInvalidateResource(endpoint);
  const from = safeFrom(params.get("from"));
  const copyId = params.get("copy") ?? undefined;
  const copied = useRecord(meta.endpoint, copyId);
  const prefill = usePrefill(meta, params, copied.data);
  const title = `${meta.title_singular || meta.title}: ${t.addNew.toLowerCase()}`;
  const back = useBack(meta, from);
  return (
    <Page title={title}>
      <ListOf meta={meta} />
      {copyId && copied.isLoading ? null : (
        <ResourceFormDialog meta={meta} title={title} defaults={prefill} onClose={back}
          onSaved={() => { invalidate(); back(); }} />
      )}
    </Page>
  );
}

export function ResourceScreen({ mode }: { mode: "list" | "new" | "detail" | "edit" }) {
  const { module = "", path = "", id } = useParams();
  const endpoint = endpointFor(module, path);
  const meta = useMeta(endpoint);
  if (meta.isLoading) {
    return (
      <div className="ea-page">
        <Skeleton width={260} height={30} />
        <div className="ea-panel"><SkeletonRows rows={8} /></div>
      </div>
    );
  }
  if (meta.error instanceof ApiError && meta.error.status === 404) return <NotFound />;
  if (meta.error instanceof ApiError && meta.error.status === 403) return <Forbidden />;
  if (meta.error || !meta.data) return <Page><ErrorState heading error={meta.error} onRetry={() => void meta.refetch()} /></Page>;
  const m = meta.data;
  if (!m.permissions.view) return <Forbidden />;
  const Editor = EDITORS[m.key];
  if (Editor && mode !== "list") {
    if (mode === "new" && !m.permissions.add) return <Forbidden />;
    if (mode === "new" && NEW_DIALOGS[m.key]) return <NewInEditor meta={m} Dialog={NEW_DIALOGS[m.key]} />;
    return (
      <div className="ea-page" key={`${mode}-${id ?? "new"}`}>
        <Suspense fallback={<Spinner />}><Editor meta={m} id={mode === "new" ? undefined : id} /></Suspense>
      </div>
    );
  }
  if (mode === "new") return m.permissions.add ? <NewRecord meta={m} endpoint={endpoint} /> : <Forbidden />;
  const OwnRecord = RECORD_PAGES[m.key];
  if (OwnRecord && id && (mode === "detail" || mode === "edit")) {
    if (mode === "edit" && !m.permissions.edit) return <Forbidden />;
    return (
      <div className="ea-page" key={`${id}-${mode}`}>
        <Suspense fallback={<Spinner />}><OwnRecord meta={m} id={id} edit={mode === "edit"} /></Suspense>
      </div>
    );
  }
  if (mode === "edit" && id) {
    if (!m.permissions.edit) return <Forbidden />;
    return <div className="ea-page" key={`${id}-edit`}><ResourceDetail meta={m} id={id} edit /></div>;
  }
  if (mode === "detail" && id) {
    return <div className="ea-page" key={id}><ResourceDetail meta={m} id={id} /></div>;
  }
  return <Page title={m.title}><ListOf meta={m} /></Page>;
}
