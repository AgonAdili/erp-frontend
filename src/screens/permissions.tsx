/** Users, roles and privileges on the record pages (v1 accounts my_profile, role and user pages): a role's permissions
 * and the accounts holding it; a user's effective access, with where each permission comes from. */
import { useQuery } from "@tanstack/react-query";

import { api, API_BASE } from "@/api/client";
import type { ResourceMeta, Row } from "@/api/types";
import { PermissionMatrix } from "@/components/PermissionMatrix";
import { Alert, Badge, EmptyState, ErrorState, Panel, SkeletonPanel } from "@/components/ui";
import { ONLY_SCOPE, strings, useRegistry } from "@/forms/privileges";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { useMeta } from "@/meta/hooks";

import { ResourceList } from "./ResourceList";

interface AccessSummary {
  is_admin: boolean; is_active: boolean;
  roles: { id: number; name: string }[];
  codes: string[]; from_roles: Record<string, string[]>; granted: string[]; denied: string[];
  all_departments: boolean; department: string | null;
  all_entities: boolean;
  entities: { legal_entity: number; name: string; clearance: string; clearance_label: string; is_default: boolean; current: boolean }[];
  procurement_role: string; daily_work_role: string;
}

// ── record pages ─────────────────────────────────────────────────────────────

/** A role's page: its permissions. */
export function RolePermissionsTab({ row }: { meta: ResourceMeta; row: Row }) {
  const registry = useRegistry();
  return (
    <Panel title={tr("Дозволи на улогата")} sub={row.is_system ? tr("Системска улога") : undefined}>
      {registry.isLoading ? <SkeletonPanel /> : registry.error || !registry.data ? <ErrorState error={registry.error} compact />
        : <PermissionMatrix registry={registry.data} readOnly value={{ granted: strings(row.granted), denied: [] }} />}
    </Panel>
  );
}

/** A role's page: the accounts that hold it. */
export function RoleUsersTab({ row }: { meta: ResourceMeta; row: Row }) {
  const meta = useMeta(`${API_BASE}/identity/users/`);
  if (meta.isLoading) return <SkeletonPanel />;
  if (meta.error) return <ErrorState error={meta.error} />;
  if (!meta.data || !meta.data.permissions.view) return <Panel><EmptyState title={t.forbiddenTitle}>{t.forbiddenText}</EmptyState></Panel>;
  return (
    <section className="ea-panel" style={{ overflow: "hidden" }} aria-label={tr("Корисници со улогата")}>
      <ResourceList meta={meta.data} baseQuery={{ roles: row.id as number }} embedded />
    </section>
  );
}

/** A user's page: what the account may do and where, and where each permission comes from. */
export function UserAccessTab({ row }: { meta: ResourceMeta; row: Row }) {
  const access = useQuery({
    queryKey: ["identity", "users", row.id, "access", row.version],
    queryFn: () => api.get<AccessSummary>(`/identity/users/${row.id}/access/`),
  });
  const registry = useRegistry();
  if (access.isLoading || registry.isLoading) return <SkeletonPanel />;
  if (access.error || !access.data) return <ErrorState error={access.error} />;
  if (registry.error || !registry.data) return <ErrorState error={registry.error} />;
  const a = access.data;
  const base = new Set(Object.keys(a.from_roles));
  return (
    <div className="stack">
      {!a.is_active ? <Alert tone="warning">{tr("Сметката е деактивирана: корисникот не може да се најави.")}</Alert> : null}
      <Panel title={tr("Пристап")}>
        <dl className="pm-facts">
          <div><dt>{tr("Вид пристап")}</dt><dd>{a.is_admin ? <Badge tone="warning">{tr("Администратор")}</Badge> : tr("Корисник")}</dd></div>
          <div><dt>{tr("Улоги за пристап")}</dt><dd>{a.roles.length
            ? <span className="pm-chips">{a.roles.map((r) => <Badge key={r.id}>{r.name}</Badge>)}</span> : "—"}</dd></div>
          <div><dt>{tr("Оддел")}</dt><dd>{a.all_departments ? tr("Сите оддели") : a.department ?? tr("Без оддел: не гледа записи по оддел")}</dd></div>
          <div><dt>{tr("Правни лица")}</dt><dd>{a.all_entities ? tr("Сите правни лица")
            : a.entities.length ? <span className="pm-chips">{a.entities.map((e) => (
              <Badge key={e.legal_entity} tone={e.current ? undefined : "neutral"}>
                {e.name} · {e.clearance_label}{e.is_default ? ` · ${tr("стандардно")}` : ""}{e.current ? "" : ` · ${tr("не важи")}`}
              </Badge>))}</span>
            : <span className="tone-danger">{tr("Нема: корисникот не гледа податоци")}</span>}</dd></div>
          <div><dt>{tr("Улога во набавки")}</dt><dd>{a.procurement_role}</dd></div>
          <div><dt>{tr("Улога во работниот налог")}</dt><dd>{a.daily_work_role}</dd></div>
        </dl>
      </Panel>
      <Panel title={tr("Дозволи")} sub={a.is_admin ? undefined : tr("{0} дозволи", a.codes.length)}>
        {a.is_admin
          ? <Alert tone="info">{tr("Администраторот ги има сите дозволи, во сите модули и компании; поединечни дозволи не се потребни.")}</Alert>
          : <PermissionMatrix registry={registry.data} readOnly user base={base} sources={a.from_roles} exclude={ONLY_SCOPE}
              value={{ granted: a.granted, denied: a.denied }} />}
      </Panel>
    </div>
  );
}
