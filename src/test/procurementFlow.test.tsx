/** The procurement flow guide: the stages, the next step with its button when it is the person's turn (and who it
 * waits for when not), and the documents of the request as links, the one being viewed marked. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { ActionMeta, ResourceMeta, Row } from "@/api/types";
import { ToastProvider } from "@/components/ui";
import { TasksProvider } from "@/components/tasks";
import { ProcurementFlow, type Flow } from "@/screens/procurementFlow";

const action = (name: string, url_path: string, label: string, extra: Partial<ActionMeta> = {}): ActionMeta => ({
  name, url_path, label, detail: true, methods: ["POST"], confirm: "", danger: false, when: {}, input: [], variant: "",
  group: "", download: false, kind: "action", allowed: true, ...extra,
});

const REQUESTS: ResourceMeta = {
  key: "procurement.requests", model: "procurement.materialrequest", title: "Барања за материјали",
  title_singular: "Барање за материјали", module: "procurement", endpoint: "/api/v1/procurement/requests/",
  resources: ["procurement.requests"], permissions: { view: true, add: true, edit: true, delete: false },
  fields: [], columns: [], filters: [], search: true, ordering: [], ordering_fields: null, bulk_actions: [],
  export_formats: [], entity_scoped: true, form_layout: null, detail_layout: null, versioned: true,
  actions: [
    action("finance_approve", "finance-approve", "Финансиско одобрување", { when: { status: ["SUPPLIER_PROPOSED"] } }),
    action("finance_reject", "finance-reject", "Финансиско одбивање / задржување", { when: { status: ["SUPPLIER_PROPOSED"] } }),
  ],
};

const ROW: Row = { id: 6, version: 9, status: "SUPPLIER_PROPOSED", _label: "MR-2026-0001" };

function flow(can: boolean): Flow {
  const stage = (key: string, label: string, state: Flow["stages"][number]["state"], detail = "") => ({ key, label, state, detail });
  return {
    request: { id: 6, number: "MR-2026-0001", status: "SUPPLIER_PROPOSED", status_label: "Предложено од добавувач",
      is_emergency: false, requested_by: "Инженер", estimated_total_value: "2250000.00" },
    current: "finance",
    stages: [stage("request", "Барање", "done", "MR-2026-0001"), stage("approval", "Одобрување", "done"),
      stage("stock", "Залиха", "skipped"), stage("offers", "Понуди", "done", "1 понуда"),
      stage("finance", "Финансии", "current", "АЌУА ДООЕЛ"), stage("order", "Нарачка", "todo"),
      stage("receipt", "Прием", "todo"), stage("invoice", "Фактура и плаќање", "todo")],
    next: { title: "Финансиско одобрување на избраната понуда", hint: "Избран добавувач: АЌУА ДООЕЛ.",
      who: ["Финансиски контролор", "Финансиски директор"], can, permission: "approve_finance", links: [],
      actions: [{ resource: "procurement/requests", action: "finance-approve", primary: true, row: { id: 6, version: 9, status: "SUPPLIER_PROPOSED" } },
        { resource: "procurement/requests", action: "finance-reject", primary: false, row: { id: 6, version: 9, status: "SUPPLIER_PROPOSED" } }] },
    documents: [
      { kind: "request", kind_label: "Барање за материјали", id: 6, number: "MR-2026-0001", status: "SUPPLIER_PROPOSED",
        status_label: "Предложено од добавувач", route: "/procurement/requests/6", detail: "" },
      { kind: "rfq", kind_label: "Барање за понуда", id: 1, number: "RFQ-2026-0001", status: "EVALUATED",
        status_label: "Оценето", route: "/procurement/rfqs/1", detail: "3 добавувачи · 1 понуда" },
    ],
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function wrap(ui: ReactNode, at = "/procurement/requests/6") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <ToastProvider><TasksProvider>{ui}</TasksProvider></ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function serve(f: Flow) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/procurement/requests/flow/")) return json(f);
    if (url.includes("/procurement/requests/meta/")) return json(REQUESTS);
    if (url.includes("/procurement/requests/6/")) return json(ROW);
    return json({}, 404);
  });
}

afterEach(() => vi.restoreAllMocks());

describe("procurement flow guide", () => {
  it("shows the stages, the next step with its buttons on my turn, and the documents as links", async () => {
    const fetchMock = serve(flow(true));
    const { container } = wrap(<ProcurementFlow meta={REQUESTS} row={ROW} />);
    expect(await screen.findByText("Финансиско одобрување на избраната понуда")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("flow/?request=6"))).toBe(true);
    const stages = [...container.querySelectorAll(".flow-stage")].map((li) => li.className.replace("flow-stage ", ""));
    expect(stages).toEqual(["is-done", "is-done", "is-skipped", "is-done", "is-current", "is-todo", "is-todo", "is-todo"]);
    expect(container.querySelector(".flow-stage.is-current")?.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("Ваш ред")).toBeTruthy();
    const approve = await screen.findByRole("button", { name: "Финансиско одобрување" });
    expect(approve.className).toContain("primary");
    expect(screen.getByRole("button", { name: "Финансиско одбивање / задржување" })).toBeTruthy();
    const rfq = screen.getByRole("link", { name: /RFQ-2026-0001/ });
    expect(rfq.getAttribute("href")).toBe("/procurement/rfqs/1");
    expect(screen.getByRole("link", { name: /MR-2026-0001/ }).getAttribute("aria-current")).toBe("page");
  });

  it("tells whose turn it is and offers no buttons when it is not mine", async () => {
    serve(flow(false));
    wrap(<ProcurementFlow meta={REQUESTS} row={ROW} />);
    expect(await screen.findByText("Ред е на:")).toBeTruthy();
    expect(screen.getByText("Финансиски контролор, Финансиски директор")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Финансиско одобрување" })).toBeNull());
  });

  it("shows nothing for a document that is not part of a request", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ detail: "—" }, 404));
    const { container } = wrap(<ProcurementFlow meta={REQUESTS} row={ROW} />);
    await waitFor(() => expect(container.querySelector(".flow-panel")).toBeNull());
  });
});
