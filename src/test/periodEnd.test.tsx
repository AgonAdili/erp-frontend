/** Period-end dialogs (Книжење phase 5): Пресметка of a template and the year-end steps; phase 6: Курсни разлики. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { ResourceMeta } from "@/api/types";
import { ToastProvider } from "@/components/ui";
import { FxRevaluationForm, TemplateCalculateForm, YearEndForm } from "@/screens/periodEnd";

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><ToastProvider>{ui}</ToastProvider></MemoryRouter></QueryClientProvider>);
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const meta = (endpoint: string) => ({ endpoint }) as unknown as ResourceMeta;

const line = (position: number, account_code: string, debit: string, credit: string) =>
  ({ position, account_code, account_name: "", debit, credit, description: "Пресметан ДДВ" });
const CALC = {
  rows: [{ position: 10, name: "Пресметан ДДВ", formula: "#SP26001#+#SP26002#", value: "1850.00", error: "", lines: [] },
    { position: 15, name: "Пресметан ДДВ", formula: "#A10#", value: "1850.00", error: "", lines: [] }],
  lines: [line(10, "260-01", "1800.00", "0"), line(10, "260-02", "50.00", "0"), line(15, "260-01", "0", "1850.00")],
  total_debit: "1850.00", total_credit: "1850.00", balanced: true, errors: 0, warnings: ["Ставка 40: прескокната."], journal_type: "475",
};

afterEach(() => vi.restoreAllMocks());

describe("period-end dialogs", () => {
  it("calculates a template and makes its draft entry", async () => {
    const calls: { method: string; url: URL; body?: unknown }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input), "http://x");
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return method === "POST" ? json({ ...CALC, entry: { id: 31, entry_number: "#31" } }, 201) : json(CALC);
    });
    const user = userEvent.setup();
    wrap(<TemplateCalculateForm meta={meta("/api/v1/accounting/posting-templates/")} row={{ id: 4, code: "ДДВ" }} onClose={() => undefined} />);
    expect(screen.getByRole("button", { name: "Креирај налог" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Пресметај" }));
    expect(await screen.findByText("Ставка 40: прескокната.")).toBeInTheDocument();
    expect(screen.getByText("260-02")).toBeInTheDocument();
    expect(screen.getByText("Израмнето")).toBeInTheDocument();
    const get = calls.find((c) => c.method === "GET")!;
    expect(get.url.pathname).toBe("/api/v1/accounting/posting-templates/4/calculate/");
    expect(get.url.searchParams.get("date_to")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await user.click(screen.getByRole("button", { name: "Креирај налог" }));
    expect(await screen.findByRole("link", { name: "#31" })).toHaveAttribute("href", "/accounting/journal-entries/31");
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ date_to: get.url.searchParams.get("date_to") });
  });

  it("runs a year-end step", async () => {
    const state = (entry: number | null) => ({
      year: 2026, pl_template: "347", result: "-8180.00", result_account: "", balance_rows: 3, next_year: false,
      steps: [
        { code: "YE-347", name: "Затворање на класи 4 и 7 (предлог 347)", task: 1, task_status: entry ? "IN_PROGRESS" : "NOT_STARTED",
          entry, entry_number: entry ? "#9" : "", entry_status: entry ? "DRAFT" : "" },
        { code: "YE-490", name: "Заклучок на година (490)", task: 2, task_status: "NOT_STARTED", entry: null, entry_number: "", entry_status: "" },
        { code: "YE-400", name: "Почетна состојба во новата година (400)", task: 3, task_status: "NOT_STARTED", entry: null, entry_number: "", entry_status: "" },
      ],
    });
    const posts: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return json({ ...state(9), created: { id: 9, entry_number: "#9" } }, 201);
      }
      return json(state(null));
    });
    const user = userEvent.setup();
    wrap(<YearEndForm meta={meta("/api/v1/accounting/fiscal-years/")} row={{ id: 2, year: 2026 }} onClose={() => undefined} />);
    expect(await screen.findByText(/Резултат од годината: 8\.180,00/)).toBeInTheDocument();
    expect(screen.getByText("поставете year_result_account")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Креирај налог" });
    await user.click(buttons[0]);
    await waitFor(() => expect(posts).toEqual([{ step: "YE-347" }]));
    expect(await screen.findByRole("link", { name: "#9" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Креирај налог" })[0]).toBeDisabled();
  });

  it("revalues foreign-currency balances and makes the draft entry", async () => {
    const row = { account: 1, account_code: "1200", account_name: "Купувачи", partner: 5, partner_name: "Купувач ГмбХ",
      link_key: "ИФ-EUR", currency: "EUR", balance_currency: "1000.00", booked: "61500.00", rate: "61.700000",
      rate_date: "2026-06-30", revalued: "61700.00", difference: "200.00" };
    const result = { date: "2026-06-30", rows: [row], count: 1, gain: "200.00", loss: "0.00", net: "200.00", errors: [] };
    const calls: { method: string; url: URL; body?: unknown }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input), "http://x");
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return method === "POST" ? json({ ...result, entry: { id: 44, entry_number: "#44" } }, 201) : json(result);
    });
    const user = userEvent.setup();
    wrap(<FxRevaluationForm meta={meta("/api/v1/accounting/journal-entries/")} onClose={() => undefined} />);
    expect(screen.getByRole("button", { name: "Креирај налог" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Пресметај" }));
    expect(await screen.findByText("ИФ-EUR")).toBeInTheDocument();
    expect(screen.getByText(/Ставки за ревалоризација: 1/)).toBeInTheDocument();
    const get = calls.find((c) => c.method === "GET")!;
    expect(get.url.pathname).toBe("/api/v1/accounting/journal-entries/fx-revaluation/");
    expect(get.url.searchParams.get("date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await user.click(screen.getByRole("button", { name: "Креирај налог" }));
    expect(await screen.findByRole("link", { name: "#44" })).toHaveAttribute("href", "/accounting/journal-entries/44");
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ date: get.url.searchParams.get("date") });
  });
});
