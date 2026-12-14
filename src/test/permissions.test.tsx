/** Users, roles and privileges: the matrix rules (view comes along, taking the view takes the rest, a user's change is
 * recorded as the least extra / removed codes) and the matrix itself for a role, for a user, and read-only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { PermissionMatrix } from "@/components/PermissionMatrix";
import { UserPrivilegesField } from "@/forms/privileges";
import {
  cellState, filterRegistry, prune, roleCodes, setLevel, toggle, type Override, type Registry,
} from "@/lib/permissions";

const res = (resource: string, label: string, actions: string[]) =>
  ({ resource, label, actions: actions.map((action) => ({ action, code: `${resource}.${action}`, label: action })) });
const REGISTRY: Registry = {
  actions: [{ action: "view", label: "Преглед" }, { action: "add", label: "Додавање" }, { action: "edit", label: "Измена" },
    { action: "delete", label: "Бришење" }],
  modules: [
    { module: "fleet", label: "Возен парк", resources: [res("fleet.vehicles", "Возила", ["view", "add", "edit", "delete"]),
      res("fleet.dashboard", "Преглед", ["view"])] },
    { module: "hr", label: "Човечки ресурси", resources: [res("hr.payroll", "Плати", ["view", "add", "edit", "delete"]),
      res("hr.kpi", "Показатели", ["view", "add"])] },
    { module: "scope", label: "Опсег на податоци", resources: [res("scope.all_departments", "Сите оддели", ["view"])] },
  ],
};
const vehicles = REGISTRY.modules[0].resources[0];
const NONE = new Set<string>();
const empty: Override = { granted: [], denied: [] };

afterEach(() => vi.restoreAllMocks());

describe("permission rules", () => {
  it("brings view along and takes the whole resource with it", () => {
    const on = toggle(NONE, empty, vehicles, "edit", true);
    expect(on.granted).toEqual(["fleet.vehicles.edit", "fleet.vehicles.view"]);
    const all = setLevel(NONE, empty, [vehicles], "full");
    expect(toggle(NONE, all, vehicles, "view", false)).toEqual(empty);
    expect(toggle(NONE, all, vehicles, "delete", false).granted).not.toContain("fleet.vehicles.delete");
  });

  it("records a user's change as the least extra and removed codes", () => {
    const base = new Set(["fleet.vehicles.view", "fleet.vehicles.add"]);
    const removed = toggle(base, empty, vehicles, "add", false);
    expect(removed).toEqual({ granted: [], denied: ["fleet.vehicles.add"] });
    expect(cellState(base, removed, "fleet.vehicles.add")).toBe("removed");
    const added = toggle(base, removed, vehicles, "edit", true);
    expect(added.granted).toEqual(["fleet.vehicles.edit"]);       // view comes from the role already
    expect(cellState(base, added, "fleet.vehicles.edit")).toBe("added");
    expect(cellState(base, added, "fleet.vehicles.view")).toBe("role");
    const back = toggle(base, added, vehicles, "add", true);
    expect(back.denied).toEqual([]);
    // roles changed afterwards: what they give now is not extra, a removal of what they no longer give is no removal
    expect(prune(new Set(["fleet.vehicles.edit"]), { granted: ["fleet.vehicles.edit", "hr.kpi.view"], denied: ["fleet.vehicles.add"] }))
      .toEqual({ granted: ["hr.kpi.view"], denied: [] });
  });

  it("sets a module to nothing, view only or everything, leaving out excluded codes", () => {
    const fleet = REGISTRY.modules[0].resources;
    expect(setLevel(NONE, empty, fleet, "view").granted).toEqual(["fleet.dashboard.view", "fleet.vehicles.view"]);
    expect(setLevel(NONE, empty, fleet, "full").granted).toHaveLength(5);
    expect(setLevel(NONE, setLevel(NONE, empty, fleet, "full"), fleet, "none")).toEqual(empty);
    const scope = REGISTRY.modules[2].resources;
    expect(setLevel(NONE, empty, scope, "full", new Set(["scope.all_departments.view"]))).toEqual(empty);
  });

  it("joins the chosen roles' codes and searches modules and parts", () => {
    const roles = [{ id: 1, granted: ["a.b.view"] }, { id: 2, granted: ["c.d.view"] }, { id: 3, granted: ["e.f.view"] }];
    expect([...roleCodes(roles, [1, 3])].sort()).toEqual(["a.b.view", "e.f.view"]);
    expect(filterRegistry(REGISTRY.modules, "плат").map((m) => m.resources.map((r) => r.resource))).toEqual([["hr.payroll"]]);
    expect(filterRegistry(REGISTRY.modules, "возен")[0].resources).toHaveLength(2);
  });
});

function RoleHarness({ initial = [] as string[], onValue }: { initial?: string[]; onValue: (v: string[]) => void }) {
  const [granted, setGranted] = useState(initial);
  return <PermissionMatrix registry={REGISTRY} value={{ granted, denied: [] }}
    onChange={(next) => { setGranted(next.granted); onValue(next.granted); }} />;
}

describe("permission matrix", () => {
  it("edits a role: a box, a module at once, search", async () => {
    const user = userEvent.setup();
    let value: string[] = [];
    render(<RoleHarness onValue={(v) => { value = v; }} />);
    // nothing held: modules start closed
    expect(screen.queryByRole("table")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Возен парк/ }));
    await user.click(screen.getByRole("checkbox", { name: "Возен парк · Возила · edit" }));
    expect(value).toEqual(["fleet.vehicles.edit", "fleet.vehicles.view"]);
    expect(screen.getByRole("checkbox", { name: "Возен парк · Возила · view" })).toBeChecked();
    const hr = screen.getByRole("group", { name: "Брзо за Човечки ресурси" });
    await user.click(within(hr).getByRole("button", { name: "Само преглед" }));
    expect(value).toEqual(["fleet.vehicles.edit", "fleet.vehicles.view", "hr.kpi.view", "hr.payroll.view"]);
    expect(screen.getByText("4 од 12 дозволи")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox"), "показ");
    expect(screen.getAllByRole("row").map((r) => r.textContent)).toContainEqual(expect.stringContaining("Показатели"));
    expect(screen.queryByText("Возила")).toBeNull();
  });

  it("shows a user's privileges against the chosen roles and sends the least change", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = url.includes("registry") ? REGISTRY
        : { results: [{ id: 7, name: "Возачи", granted: ["fleet.vehicles.view", "fleet.vehicles.add"] }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const patches: { override_granted: string[]; override_denied: string[] }[] = [];
    function Harness() {
      const [values, setValues] = useState<Record<string, unknown>>({ tier: "USER", roles: [7], override_granted: [], override_denied: [] });
      return <UserPrivilegesField values={values} onChange={(p) => { patches.push(p); setValues((v) => ({ ...v, ...p })); }} />;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = (ui: ReactNode) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
    const user = userEvent.setup();
    render(wrap(<Harness />));
    const add = await screen.findByRole("checkbox", { name: /Возен парк · Возила · add \(Од улогата: Возачи\)/ });
    expect(add).toBeChecked();
    await user.click(add);
    expect(patches.at(-1)).toEqual({ override_granted: [], override_denied: ["fleet.vehicles.add"] });
    expect(screen.getByRole("checkbox", { name: /Возила · add \(Одземено од корисникот/ })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: /Човечки ресурси/ }));
    await user.click(screen.getByRole("checkbox", { name: /Плати · edit/ }));
    expect(patches.at(-1)).toEqual({ override_granted: ["hr.payroll.edit", "hr.payroll.view"], override_denied: ["fleet.vehicles.add"] });
    // the department scope has its own switch: not in the user's matrix
    expect(screen.queryByRole("button", { name: /Опсег на податоци/ })).toBeNull();
  });

  it("tells an administrator's form that no single permissions are needed", () => {
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><UserPrivilegesField values={{ tier: "ADMIN" }} onChange={() => undefined} /></QueryClientProvider>);
    expect(screen.getByText(/Администраторот ги има сите дозволи/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("lists only what is held when read-only", () => {
    render(<PermissionMatrix registry={REGISTRY} readOnly value={{ granted: ["hr.kpi.view"], denied: [] }} />);
    expect(screen.queryByRole("button", { name: /Возен парк/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Човечки ресурси/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByLabelText("Човечки ресурси · Показатели · view")).toBeInTheDocument();
    render(<PermissionMatrix registry={REGISTRY} readOnly value={empty} />);
    expect(screen.getByText("Нема доделени дозволи.")).toBeInTheDocument();
  });
});
