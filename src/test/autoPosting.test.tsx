/** Автоматско книжење (Книжење phase 4): preview, selection, errors tab, run. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { ToastProvider } from "@/components/ui";
import { AutoPostingScreen } from "@/screens/autoPosting";

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter><ToastProvider>{ui}</ToastProvider></MemoryRouter></QueryClientProvider>,
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const SOURCES = {
  can_post: true, auto_post: false, background_over: 200,
  sources: [{ key: "ar_invoices", label: "Издадени фактури", default_journal_type: "420", has_partner: true, can_view: true,
    doc_types: [{ value: "MANUAL", label: "Рачна", default: true }, { value: "PANTHEON", label: "PANTHEON", default: false }] }],
};
const line = (account_code: string, debit: string, credit: string) =>
  ({ account_code, account_name: "", debit, credit, partner: "Телеком", link_key: "26-360-00046", description: "" });
const row = (over: Record<string, unknown>) => ({
  id: 1, number: "26-360-00046", doc_type: "MANUAL", doc_type_label: "Рачна", date: "2026-10-31", document_date: "2026-10-31",
  partner: "Телеком", net: "9254.00", vat: "1665.70", gross: "10920.00", posted: false, entry_id: null, entry_number: "",
  lines: [line("1200", "10920.00", "0"), line("2300", "0", "1665.70"), line("294-00", "0", "0.30"), line("747000", "0", "9254.00")],
  error: "", error_code: "", ...over,
});
const PREVIEW = {
  rows: [row({}), row({ id: 2, number: "Д-2", lines: [], error: "Не може да се одреди конто за „Приход“.", error_code: "posting_no_account" })],
  totals: {}, count: 2, truncated: false, errors: 1,
};
const RUN = { id: 9, status: "DONE", posted_count: 1, failed_count: 0, entry_count: 1, total_gross: "10920.00", errors: [],
  entries: [{ id: 44, entry_number: "26-420-00001", status: "POSTED", total_debit: "10920.00", journal_type: "420" }] };

function routes() {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://x");
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push({ path: url.pathname, body });
      return url.pathname.endsWith("/run/") ? json(RUN, 201) : json(PREVIEW);
    }
    if (url.pathname.endsWith("/posting-runs/sources/")) return json(SOURCES);
    return json({ count: 0, page: 1, page_size: 20, pages: 1, results: [] });
  });
  return posts;
}

afterEach(() => vi.restoreAllMocks());

describe("AutoPostingScreen", () => {
  it("previews, shows lines and errors, and posts the selected documents", async () => {
    const posts = routes();
    const user = userEvent.setup();
    wrap(<AutoPostingScreen />);
    await user.click(await screen.findByRole("button", { name: "Прикажи" }));

    const preview = posts.find((p) => p.path.endsWith("/preview/"))!;
    expect(preview.body.source).toBe("ar_invoices");
    expect((preview.body.filters as { doc_types: string[] }).doc_types).toEqual(["MANUAL"]);   // PANTHEON off by default
    expect((preview.body.options as { post: boolean }).post).toBe(false);                     // setting auto_post_after_run

    const box = await screen.findByRole("checkbox", { name: "Избери 26-360-00046" });
    expect(box).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Ставки на 26-360-00046" }));
    expect(screen.getByText("294-00")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Грешки на книжењето/ }));
    expect(screen.getByText("Не може да се одреди конто за „Приход“.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Книжење (1)" }));
    await waitFor(() => expect(posts.some((p) => p.path.endsWith("/run/"))).toBe(true));
    const run = posts.find((p) => p.path.endsWith("/run/"))!;
    expect(run.body.ids).toEqual([1]);
    const entry = await screen.findByRole("link", { name: "26-420-00001" });
    expect(entry).toHaveAttribute("href", "/accounting/journal-entries/44");
    expect(screen.getByRole("link", { name: "Детали за книжењето" })).toHaveAttribute("href", "/accounting/posting-runs/9");
  });
});
