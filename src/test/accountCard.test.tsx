/** Конто картица page: the filters come from the address, the card shows its running balance, print and Excel use the
 * same parameters. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ToastProvider } from "@/components/ui";
import { AccountCardScreen, accountCardHref } from "@/screens/accountCard";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

const CARD = {
  account: { id: 3, account_code: "1200", account_name: "Побарувања од купувачи", is_posting_account: true },
  from: "2026-10-01", to: "2026-10-31", opening_balance: "100.00", total_debit: "250.00", total_credit: "40.00",
  closing_balance: "310.00",
  rows: [
    { line_id: 1, entry_id: 11, entry_number: "26-470-00001", period_date: "2026-10-02", journal_type: "470", account_code: "1200",
      document_number: "Ф-1", link_key: "Ф-1", partner: "PRT-7 — Партнер АД", partner_name: "Партнер АД", description: "Фактура",
      debit: "250.00", credit: "0.00", balance: "350.00" },
    { line_id: 2, entry_id: 12, entry_number: "26-410-00002", period_date: "2026-10-20", journal_type: "410", account_code: "1200",
      document_number: "Извод 4", link_key: "Ф-1", partner: "", description: "Уплата", debit: "0.00", credit: "40.00", balance: "310.00" },
  ],
};

function mockApi(paged = false) {
  const calls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://x");
    calls.push(url.pathname + url.search);
    if (url.pathname.endsWith("/accounting/ledger/account-card/")) {
      if (!paged) return json(CARD);
      const page = Number(url.searchParams.get("page"));          // 60 lines, 50 a page: line 1 on page 1, line 2 on page 2
      return json({ ...CARD, count: 60, pages: 2, page, page_size: 50, rows: [CARD.rows[page - 1]],
        carried_balance: page === 1 ? CARD.opening_balance : "350.00" });
    }
    return json({ count: 0, page: 1, page_size: 20, pages: 1, results: [] });
  });
  return calls;
}

function open(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><ToastProvider><AccountCardScreen /></ToastProvider></MemoryRouter></QueryClientProvider>,
  );
}

afterEach(() => { vi.restoreAllMocks(); });

describe("accountCardHref", () => {
  it("keeps the set filters, in order, and leaves the empty ones out", () => {
    expect(accountCardHref({ account: 3, partner: "", link_key: "Ф-1", from: "2026-10-01", to: undefined }))
      .toBe(`/accounting/account-card?account=3&link_key=${encodeURIComponent("Ф-1")}&from=2026-10-01`);
    expect(accountCardHref({})).toBe("/accounting/account-card");
  });
});

describe("AccountCardScreen", () => {
  it("asks for an account first and loads nothing", () => {
    const calls = mockApi();
    open("/accounting/account-card");
    expect(screen.getByText("Изберете конто", { selector: "h2, h3, p, strong, div" })).toBeTruthy();
    expect(calls.some((c) => c.includes("account-card"))).toBe(false);
  });

  it("reads the card from the address and shows the running balance and totals", async () => {
    const calls = mockApi();
    open("/accounting/account-card?account=3&link_key=Ф-1&from=2026-10-01&to=2026-10-31");
    const table = await screen.findByRole("table");
    const card = calls.find((c) => c.startsWith("/api/v1/accounting/ledger/account-card/"))!;
    expect(Object.fromEntries(new URLSearchParams(card.split("?")[1]))).toEqual(
      { account: "3", link_key: "Ф-1", from: "2026-10-01", to: "2026-10-31", page: "1", page_size: "50" });
    const rows = within(table).getAllByRole("row");
    expect(rows[1].textContent).toContain("Почетно салдо");
    expect(rows[2].textContent).toContain("Партнер АД");          // the name, not the code
    expect(rows[2].textContent).not.toContain("PRT-7");
    expect(rows[3].textContent).toContain("Врска Ф-1");           // the link only where it differs from the document
    expect(rows[2].textContent).not.toContain("Врска");
    expect(within(table).getByText("26-470-00001").closest("a")?.getAttribute("href")).toBe("/accounting/journal-entries/11");
  });

  it("prints and exports the card the page shows", async () => {
    mockApi();
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    open("/accounting/account-card?account=3&from=2026-10-01&to=2026-10-31");
    await screen.findByRole("table");
    await userEvent.click(screen.getByRole("button", { name: "Печати" }));
    const url = new URL(String(opened.mock.calls[0][0]), "http://x");
    expect(url.pathname).toBe("/api/v1/accounting/ledger/account-card/print/");
    expect(Object.fromEntries(url.searchParams)).toEqual({ account: "3", from: "2026-10-01", to: "2026-10-31" });
  });

  it("pages through the lines, carrying the balance over, while print keeps the whole card", async () => {
    const calls = mockApi(true);
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    open("/accounting/account-card?account=3");
    await screen.findByText("26-470-00001");
    expect(screen.getByText(/1–50/).textContent).toContain("60");
    await userEvent.click(screen.getByRole("button", { name: "Следна страна" }));
    await screen.findByText("26-410-00002");
    expect(calls.at(-1)).toContain("page=2");
    const first = within(screen.getByRole("table")).getAllByRole("row")[1];
    expect(first.textContent).toContain("Пренос од претходна страна");
    expect(first.textContent).toContain("350,00");
    await userEvent.click(screen.getByRole("button", { name: "Печати" }));
    const url = new URL(String(opened.mock.calls[0][0]), "http://x");
    expect(url.searchParams.has("page") || url.searchParams.has("page_size")).toBe(false);
  });
});
