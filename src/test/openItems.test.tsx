/** Open items and Затворање (Книжење phase 3): closing lines from open items, the editor's picker, manual matching. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { ToastProvider } from "@/components/ui";
import { MatchingScreen } from "@/screens/matching";
import { closingLine, OpenItemsPicker, type OpenItem } from "@/screens/openItems";

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter><ToastProvider>{ui}</ToastProvider></MemoryRouter></QueryClientProvider>,
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** fetch answers by path; POSTs are recorded. */
function routes(table: Record<string, unknown>) {
  const posts: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://x");
    if (init?.method === "POST") {
      posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      return json({ id: 1 }, 201);
    }
    return json(table[url.pathname] ?? { count: 0, page: 1, page_size: 20, pages: 1, results: [] });
  });
  return posts;
}

const item = (over: Partial<OpenItem>): OpenItem => ({
  account: 3, account_code: "1200", account_name: "Побарувања од купувачи", partner: 7, partner_name: "Партнер АД",
  link_key: "Ф-1", document_number: "Ф-1", document_date: "2026-10-05", due_date: "2026-11-05", debit: "500.00",
  credit: "0.00", matched: "0.00", balance: "500.00", open_amount: "500.00", side: "D", status: "OPEN",
  days_overdue: 0, ...over,
});

afterEach(() => { vi.restoreAllMocks(); });

describe("closing lines", () => {
  it("closes on the opposite side for what is still open, with the same Врска", () => {
    expect(closingLine(item({ open_amount: "120.50", balance: "120.50" }))).toMatchObject({
      account: 3, partner: 7, link_key: "Ф-1", debit: null, credit: "120.50", account_label: "1200 Побарувања од купувачи",
    });
    expect(closingLine(item({ side: "C", balance: "-80.00", open_amount: "80.00" }))).toMatchObject({ debit: "80.00", credit: null });
  });
});

describe("OpenItemsPicker", () => {
  it("lists the partner's open items and hands back closing lines for the ticked ones", async () => {
    routes({ "/api/v1/accounting/journal-entries/open-items/": {
      rows: [item({}), item({ link_key: "Ф-2", status: "OVERDUE", days_overdue: 4, open_amount: "70.00", balance: "70.00" })],
      totals: { debit_open: "570.00", credit_open: "0.00", net: "570.00" } } });
    const onPick = vi.fn();
    wrap(<OpenItemsPicker partner={7} partnerLabel="Партнер АД" account={null} onPick={onPick} onClose={() => undefined} />);
    expect(await screen.findByText("Доспеана")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Затвори избраните" });
    expect(submit).toBeDisabled();
    await userEvent.click(screen.getByLabelText("Избери Ф-2"));
    await userEvent.click(submit);
    expect(onPick).toHaveBeenCalledWith([expect.objectContaining({ link_key: "Ф-2", credit: "70.00", partner: 7 })]);
  });
});

describe("MatchingScreen", () => {
  const cand = (line: number, link_key: string, available: string) => ({
    line, entry: line, entry_number: `GN-${line}`, date: "2026-10-05", document_number: link_key, link_key,
    due_date: null, description: "", amount: available, remaining: available, group_open: available, available,
  });

  it("matches a debit and a credit line with different Врска once both sides are equal", async () => {
    const posts = routes({
      "/api/v1/partners/partners/": { count: 1, page: 1, page_size: 20, pages: 1, results: [{ id: 7, _label: "Партнер АД" }] },
      "/api/v1/accounting/accounts/": { count: 1, page: 1, page_size: 20, pages: 1, results: [{ id: 3, _label: "1200 Побарувања" }] },
      "/api/v1/accounting/journal-entries/open-items/": {
        rows: [item({}), item({ link_key: "", side: "C", debit: "0.00", credit: "500.00", balance: "-500.00" })],
        totals: { debit_open: "500.00", credit_open: "500.00", net: "0.00" } },
      "/api/v1/accounting/matchings/candidates/": { debit: [cand(11, "Ф-1", "500.00")], credit: [cand(12, "", "500.00")] },
      "/api/v1/accounting/matchings/suggest/": { pairs: [{ debit: cand(11, "Ф-1", "500.00"), credit: cand(12, "", "500.00"),
        amount: "500.00", days_apart: 0 }] },
    });
    wrap(<MatchingScreen />);
    await userEvent.click(screen.getByRole("combobox", { name: "Партнер" }));
    await userEvent.click(await screen.findByRole("option", { name: "Партнер АД" }));
    expect(await screen.findByText(/Ни должи/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("combobox", { name: "Конто" }));
    await userEvent.click(await screen.findByRole("option", { name: "1200 Побарувања" }));

    const close = await screen.findByRole("button", { name: "Затвори" });
    const debit = await screen.findByRole("region", { name: "Должи" });
    await userEvent.click(within(debit).getByRole("checkbox"));
    expect(close).toBeDisabled();                                   // one side only
    await userEvent.click(screen.getByRole("button", { name: "Предлог" }));
    await waitFor(() => expect(close).toBeEnabled());
    await userEvent.click(close);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ path: "/api/v1/accounting/matchings/", body: {
      partner: 7, account: 3, lines: [{ line: 11, amount: "500.00" }, { line: 12, amount: "500.00" }] } });
    expect(await screen.findByText("Ставките се затворени.")).toBeInTheDocument();
  });
});
