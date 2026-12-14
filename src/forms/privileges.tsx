/** Users, roles and privileges in their forms (v1 accounts role_form and user_form "Привилегии"): the role's permissions
 * picked in the matrix; a user's extra and removed permissions on top of their roles, shown against what the roles
 * give. */
import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";
import { PermissionMatrix } from "@/components/PermissionMatrix";
import { Alert, ErrorState, Skeleton } from "@/components/ui";
import { tr } from "@/i18n";
import { DEPARTMENT_SCOPE, prune, roleCodes, type Override, type Registry } from "@/lib/permissions";

import { idOf } from "./behaviour";

/** Codes the user's matrix leaves out: the department scope has its own switch on the form. */
export const ONLY_SCOPE: ReadonlySet<string> = new Set([DEPARTMENT_SCOPE]);

interface RoleRow { id: number; name: string; granted?: string[] }

export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.map(idOf).filter((x): x is number => x !== null) : []);

/** The permission registry in the user's language (modules → parts → rights). */
export function useRegistry(enabled = true) {
  return useQuery({
    queryKey: ["identity", "registry"],
    queryFn: () => api.get<Registry>("/identity/roles/registry/"),
    staleTime: 10 * 60_000,
    enabled,
  });
}

function useAllRoles(enabled = true) {
  return useQuery({
    queryKey: ["identity", "roles", "with-codes"],
    queryFn: () => api.get<{ results: RoleRow[] }>("/identity/roles/", { page_size: 500 }),
    enabled,
  });
}

/** The role form's permissions (the `granted` field). */
export function RoleGrantedField({ value, onChange }: { value: unknown; onChange: (granted: string[]) => void }) {
  const registry = useRegistry();
  if (registry.isLoading) return <Skeleton height={220} />;
  if (registry.error || !registry.data) return <ErrorState error={registry.error} compact />;
  return (
    <PermissionMatrix registry={registry.data} value={{ granted: strings(value), denied: [] }}
      onChange={(next) => onChange(next.granted)} />
  );
}

/** The user form's privileges: what the chosen roles give, and what is added to or taken from this user. */
export function UserPrivilegesField({ values, onChange }: {
  values: Record<string, unknown>; onChange: (patch: { override_granted: string[]; override_denied: string[] }) => void;
}) {
  const admin = values.tier === "ADMIN";
  const registry = useRegistry(!admin);
  const roles = useAllRoles(!admin);
  if (admin) {
    return <Alert tone="info">{tr("Администраторот ги има сите дозволи, во сите модули и компании; поединечни дозволи не се потребни.")}</Alert>;
  }
  if (registry.isLoading || roles.isLoading) return <Skeleton height={220} />;
  if (registry.error || !registry.data) return <ErrorState error={registry.error} compact />;
  if (roles.error || !roles.data) {
    return <Alert tone="warning">{tr("Дозволите на корисникот се уредуваат со право за преглед на улогите.")}</Alert>;
  }
  const chosen = ids(values.roles);
  const base = roleCodes(roles.data.results, chosen);
  const sources: Record<string, string[]> = {};
  roles.data.results.filter((r) => chosen.includes(r.id))
    .forEach((r) => (r.granted ?? []).forEach((c) => (sources[c] ??= []).push(r.name)));
  const value: Override = { granted: strings(values.override_granted), denied: strings(values.override_denied) };
  return (
    <PermissionMatrix registry={registry.data} user base={base} sources={sources} exclude={ONLY_SCOPE} value={value}
      onChange={(next) => {
        const p = prune(base, next);
        onChange({ override_granted: p.granted, override_denied: p.denied });
      }} />
  );
}
