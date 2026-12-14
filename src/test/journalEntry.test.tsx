/** Налог за книжење editor (Книжење phase 2): keyboard entry in the grid, Израмни, totals, the payload sent. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { FieldMeta, ResourceMeta } from "@/api/types";
import { ToastProvider } from "@/components/ui";
import { TasksProvider } from "@/components/tasks";
import { formatMoney } from "@/lib/format";
import {
  balanceLines, COLUMNS, emptyLine, JournalEntryDialog, JournalEntryEditor, linePayload, totals, visibleColumns,
} from "@/screens/journalEntry";

const fk = (name: string, endpoint: string): FieldMeta => ({
  name, label: name, type: "fk", required: false, read_only: false, nullable: true, help_text: "", related: { endpoint },
});

const META: ResourceMeta = {
  key: "accounting.journal_entries", model: "accounting.journalentry", title: "Налози за книжење",
  title_singular: "Налог за книжење", module: "accounting", endpoint: "/api/v1/accounting/journal-entries/",
  resources: ["accounting.journal_entries"], permissions: { view: true, add: true, edit: true, delete: true },
  fields: [
    fk("journal_type", "/api/v1/accounting/journal-types/"), fk("referent", "/api/v1/identity/users/"),
    { name: "lines", label: "Ставки", type: "rows", required: true, read_only: false, nullable: false, help_text: "",
      children: [fk("account", "/api/v1/accounting/accounts/"), fk("partner", "/api/v1/partners/partners/"),
        fk("counter_account", "/api/v1/accounting/accounts/")] },
  ],
  columns: [], filters: [], search: true, ordering: [], ordering_fields: null, actions: [], bulk_actions: [],
  export_formats: [], entity_scoped: true, form_layout: null, detail_layout: null, versioned: true,
};

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><ToastProvider><TasksProvider>{ui}</TasksProvider></ToastProvider></MemoryRouter>
    </QueryClientProvider>,
  );
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear(); });

describe("journal entry helpers", () => {
  const line = (debit: string | null, credit: string | null) => emptyLine({ account: 1, debit, credit });

  it("sums in cents and balances onto the selected line, switching side when needed", () => {
    const lines = [line("100.10", null), line(null, "40.05")];
    expect(totals(lines)).toMatchObject({ debit: 100.1, credit: 40.05, diffCents: 6005 });
    const onCredit = balanceLines(lines, 1)!;
    expect([onCredit[1].debit, onCredit[1].credit]).toEqual([null, "100.10"]);
    const onDebit = balanceLines(lines, 0)!;
    expect([onDebit[0].debit, onDebit[0].credit]).toEqual(["40.05", null]);
    // a debit line asked to take more credit than it carries crosses to the credit side
    const crossed = balanceLines([line("10.00", null), line("5.00", null)], 1)!;
    expect([crossed[1].debit, crossed[1].credit]).toEqual([null, "10.00"]);
    expect(balanceLines([line("5", null), line(null, "5")], 0)).toBeNull();
  });

  it("puts the difference on a new counter-account line when no line is selected", () => {
    const next = balanceLines([line("9054.00", null), line(null, "4254.00")], null, { id: 66, label: "100006 — НЛБ" })!;
    expect(next).toHaveLength(3);
    expect(next[2]).toMatchObject({ account: 66, account_label: "100006 — НЛБ", debit: null, credit: "4800.00" });
  });

  it("sends empty references as null and missing amounts as 0", () => {
    expect(linePayload(emptyLine({ account: 3, debit: "12.5", partner: "", due_date: "", account_label: "x" })))
      .toEqual({ account: 3, debit: "12.5", credit: "0", partner: null, due_date: null });
  });

  it("keeps the fixed columns and adds the foreign-currency group on request", () => {
    const base = visibleColumns({ order: [], shown: [], fx: false }).map((c) => c.name);
    expect(base).toEqual(["account", "debit", "credit"]);
    const fx = visibleColumns({ order: COLUMNS.map((c) => c.name).reverse(), shown: ["partner"], fx: true }).map((c) => c.name);
    expect(fx).toEqual(["amount_currency", "exchange_rate", "currency", "credit", "debit", "partner", "account"]);
  });
});

describe("JournalEntryEditor", () => {
  it("moves through the grid with Enter, starts a new line after the last cell, and balances with Израмни", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ count: 0, page: 1, page_size: 20, pages: 1, results: [] }));
    const user = userEvent.setup();
    wrap(<JournalEntryEditor meta={META} />);

    const doc = await screen.findByLabelText("Документ, ставка 1");
    await user.click(doc);
    await user.keyboard("25{Enter}");
    expect(document.activeElement).toBe(screen.getByLabelText("Врска, ставка 1"));

    // Tab from the last column of the last line opens a third line at its account
    await user.click(screen.getByLabelText("Опис, ставка 2"));
    await user.keyboard("{Tab}");
    await waitFor(() => expect(document.activeElement?.id).toBe("je-2-account"));
    expect(screen.getByLabelText("Документ, ставка 3")).toHaveValue("");             // carried from line 2, which has none

    await user.click(screen.getByLabelText("Должи, ставка 1"));
    await user.keyboard("100");
    await user.click(screen.getByLabelText("Побарува, ставка 2"));
    await user.keyboard("40");
    const bar = screen.getByRole("status");
    await waitFor(() => expect(within(bar).getByText(formatMoney(60))).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Израмни" }));   // row 2 is selected: its credit becomes 100
    await waitFor(() => expect(within(bar).getByText("ИЗРАМНЕТО")).toBeInTheDocument());
    expect(screen.getByLabelText("Побарува, ставка 2")).toHaveValue(formatMoney(100));
  });

  it("carries the document number of the line above into a new line", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ count: 0, page: 1, page_size: 20, pages: 1, results: [] }));
    const user = userEvent.setup();
    wrap(<JournalEntryEditor meta={META} />);
    await user.click(await screen.findByLabelText("Документ, ставка 2"));
    await user.keyboard("ИЗВ-25");
    await user.click(screen.getByRole("button", { name: "Додај ред" }));
    expect(await screen.findByLabelText("Документ, ставка 3")).toHaveValue("ИЗВ-25");
  });
});

describe("JournalEntryDialog", () => {
  it("writes a new entry in a dialog like every record: sections, no empty number, asks before dropping lines", async () => {
    const posted: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if ((init?.method ?? "GET") === "POST") {
        posted.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: 41, version: 1, status: "DRAFT", lines: [] }), { status: 201, headers: { "Content-Type": "application/json" } });
      }
      void input;
      return json({ count: 0, page: 1, page_size: 20, pages: 1, results: [] });
    });
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const user = userEvent.setup();
    wrap(<JournalEntryDialog meta={META} onClose={onClose} onSaved={onSaved} />);

    const dialog = await screen.findByRole("dialog", { name: "Налог за книжење: ново" });
    expect(within(dialog).getByRole("region", { name: "Заглавие на налогот" })).toBeInTheDocument();
    expect(within(dialog).getByRole("region", { name: "Ставки" })).toBeInTheDocument();
    expect(within(dialog).queryByText("Број")).toBeNull();                     // given on posting: not shown empty

    await user.type(within(dialog).getByLabelText("Должи, ставка 1"), "100");
    await user.click(within(dialog).getByRole("button", { name: "Откажи" }));
    const ask = await screen.findByRole("dialog", { name: "Имате незачувани промени" });
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Откажи" }));    // stay
    expect(screen.getByLabelText("Должи, ставка 1")).toHaveValue(formatMoney(100));

    await user.click(within(dialog).getByRole("button", { name: "Зачувај" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 41 })));
    expect(posted[0]).toMatchObject({ lines: [{ debit: "100", credit: "0" }] });
  });
});
