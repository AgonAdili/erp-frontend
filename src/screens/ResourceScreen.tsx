/** Route `/:module/:path[/new|/:id]` → the generic list, form or detail of that API resource. */
import { useParams, useSearchParams } from "react-router-dom";
import type { ResourceMeta } from "@/api/types";
import { ApiError } from "@/api/client";
import { ErrorState, PageHeader, Panel, Skeleton, SkeletonRows } from "@/components/ui";
import { t } from "@/i18n/mk";
import { Page } from "@/layout/Page";
import { endpointFor, routeFor, useMeta } from "@/meta/hooks";
import { Forbidden, NotFound } from "@/layout/NotFound";

import { ResourceDetail } from "./ResourceDetail";
import { ResourceForm } from "./ResourceForm";
import { ResourceList } from "./ResourceList";

export function ResourceScreen({ mode }: { mode: "list" | "new" | "detail" }) {
  const { module = "", path = "", id } = useParams();
  const endpoint = endpointFor(module, path);
  const meta = useMeta(endpoint);
  const [params] = useSearchParams();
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
  if (meta.error || !meta.data) return <Page><ErrorState error={meta.error} onRetry={() => void meta.refetch()} /></Page>;
  const m = meta.data;
  if (!m.permissions.view) return <Forbidden />;
  if (mode === "new") {
    if (!m.permissions.add) return <Forbidden />;
    return (
      <Page title={`${m.title_singular || m.title}: ${t.addNew.toLowerCase()}`} narrow>
        <PageHeader back={{ to: routeFor(m.endpoint), label: m.title }} title={`${m.title_singular || m.title}`} subtitle={t.addNew} />
        <Panel><ResourceForm meta={m} defaults={linkDefaults(m, params)} /></Panel>
      </Page>
    );
  }
  if (mode === "detail" && id) {
    return <div className="ea-page" key={id}><ResourceDetail meta={m} id={id} /></div>;
  }
  return <Page title={m.title}><ResourceList meta={m} /></Page>;
}

/** `/new?vehicle=5&doc_type=INSURANCE`: a link that starts the form for a record (writable fields only). */
function linkDefaults(meta: ResourceMeta, params: URLSearchParams): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const f of meta.fields) {
    const v = params.get(f.name);
    if (v === null || f.read_only) continue;
    out[f.name] = f.type === "fk" || f.type === "integer" ? Number(v) : f.type === "boolean" ? v === "true" || v === "1" : v;
  }
  return Object.keys(out).length ? out : undefined;
}
