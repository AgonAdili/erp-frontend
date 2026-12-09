/** Form behaviours (forms/*): auto-fill from look-ups, values worked out while typing, fields shown by other fields. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { FieldMeta, ResourceMeta } from "@/api/types";
import { ToastProvider } from "@/components/ui";
import { TasksProvider } from "@/components/tasks";
import { travelOrderReportDefaults } from "@/forms/fleet";
import { hoursMinutes } from "@/forms/hr";
import { attendanceRow } from "@/forms/attendance";
import { ResourceForm } from "@/screens/ResourceForm";

function fld(name: string, type: FieldMeta["type"], extra: Partial<FieldMeta> = {}): FieldMeta {
  return { name, label: name, type, required: false, read_only: false, nullable: true, help_text: "", ...extra };
}

function meta(key: string, endpoint: string, fields: FieldMeta[]): ResourceMeta {
  return {
    key, model: key, title: key, title_singular: key, module: key.split(".")[0], endpoint, resources: [key],
    permissions: { view: true, add: true, edit: true, delete: true }, fields, columns: [], filters: [], search: false,
    ordering: [], ordering_fields: null, actions: [], bulk_actions: [], export_formats: [], entity_scoped: true,
    form_layout: null, detail_layout: null, versioned: true,
  };
}

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><ToastProvider><TasksProvider>{ui}</TasksProvider></ToastProvider></MemoryRouter>
    </QueryClientProvider>,
  );
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** fetch answering by URL prefix. */
function routes(map: Record<string, unknown>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const hit = Object.keys(map).sort((a, b) => b.length - a.length).find((k) => url.startsWith(k));
    return json(hit ? map[hit] : { count: 0, page: 1, page_size: 25, pages: 0, results: [] });
  });
}

afterEach(() => vi.restoreAllMocks());

const vehicleFk = fld("vehicle", "fk", { related: { endpoint: "/api/v1/assets/vehicles/" } });
const REPORT = meta("fleet.reports", "/api/v1/fleet/daily-reports/", [
  fld("date", "date"), vehicleFk, fld("is_active", "boolean"),
  fld("km_start", "integer"), fld("km_end", "integer"), fld("km_worked", "integer"),
  fld("hours_start", "decimal"), fld("hours_end", "decimal"), fld("hours_worked", "decimal"),
  fld("fuel_liters", "decimal"), fld("price_per_liter", "decimal"), fld("total_fuel_price_mkd", "decimal"),
  fld("calculated_consumption", "decimal", { read_only: true }),
]);

describe("daily report form", () => {
  it("fills km start from the odometer and works out km, fuel total and expected consumption", async () => {
    routes({
      "/api/v1/assets/vehicles/5/metrics/": { odometer_km: 1200, hours_meter: 0, category: "TRUCK",
        avg_consumption_per_100km: 30, avg_consumption_per_hr: 0 },
      "/api/v1/assets/vehicles/5/": { id: 5, _label: "SK-1234-AB" },
    });
    wrap(<ResourceForm meta={REPORT} defaults={{ vehicle: 5 }} onSaved={() => undefined} />);
    const kmStart = screen.getByLabelText("km_start") as HTMLInputElement;
    await waitFor(() => expect(kmStart.value).toBe("1200"));
    expect(screen.queryByLabelText("hours_start")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("km_end"), "1300");
    expect((screen.getByLabelText("km_worked") as HTMLInputElement).value).toBe("100");
    expect((screen.getByLabelText("calculated_consumption") as HTMLInputElement).value).toBe("30,00");
    // right next to the km worked
    expect(screen.getByRole("region", { name: "Километража" })).toContainElement(screen.getByLabelText("calculated_consumption"));
    await userEvent.type(screen.getByLabelText("fuel_liters"), "40");
    await userEvent.type(screen.getByLabelText("price_per_liter"), "80");
    expect((screen.getByLabelText("total_fuel_price_mkd") as HTMLInputElement).value).toBe("3.200,00");
  });

  it("shows hours instead of km for equipment and hides everything else when the vehicle did not work", async () => {
    routes({
      "/api/v1/assets/vehicles/9/metrics/": { odometer_km: 0, hours_meter: 512.5, category: "EQUIPMENT",
        avg_consumption_per_100km: 0, avg_consumption_per_hr: 12 },
    });
    wrap(<ResourceForm meta={REPORT} defaults={{ vehicle: 9 }} onSaved={() => undefined} />);
    const hoursStart = await screen.findByLabelText("hours_start") as HTMLInputElement;
    await waitFor(() => expect(hoursStart.value).toBe("512,50"));
    expect(screen.queryByLabelText("km_start")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("hours_end"), "1");   // 512.51 … the person keeps typing
    await userEvent.clear(screen.getByLabelText("hours_end"));
    await userEvent.type(screen.getByLabelText("hours_end"), "520.5");
    expect((screen.getByLabelText("hours_worked") as HTMLInputElement).value).toBe("8,00");
    // beside the hours worked (the km section, where the field itself is, is hidden for machinery)
    expect(screen.queryByLabelText("calculated_consumption")).not.toBeInTheDocument();
    expect((screen.getByLabelText("Пресметана потрошувачка") as HTMLInputElement).value).toBe("96,00");
    expect(screen.getByRole("region", { name: "Моточасови" })).toContainElement(screen.getByLabelText("Пресметана потрошувачка"));
    await userEvent.click(screen.getByRole("switch"));
    expect(screen.queryByLabelText("hours_start")).not.toBeInTheDocument();
  });

  it("closing a travel order starts from the order's vehicle, driver and total km", () => {
    expect(travelOrderReportDefaults({ vehicle: 3, driver: 4, project: null, total_km: 1500, issue_date: "2026-12-01" }, 1400))
      .toMatchObject({ vehicle: 3, driver: 4, km_start: 1400, km_end: 1500, km_worked: 100, date: "2026-12-01" });
  });
});

describe("payroll form", () => {
  const PAYROLL = meta("hr.payroll", "/api/v1/hr/payroll/", [
    fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" } }), fld("year", "integer"), fld("month", "integer"),
    ...["base_salary", "overtime_pay", "meal_expenses", "late_deduction_pay", "loan_deductions", "bailiff_deductions",
      "total_salary", "amount_paid_in_cash", "total_days_worked", "total_hours_worked"].map((x) => fld(x, "decimal", { read_only: true })),
    fld("bonuses", "decimal"), fld("deductions", "decimal"), fld("amount_paid_via_bank", "decimal"),
  ]);

  it("loads the calculation from attendance and keeps the total up to date", async () => {
    const fetchMock = routes({
      "/api/v1/hr/payroll/preview/": { total_days_worked: "21.00", total_hours_worked: "170.50", base_salary: "30000.00",
        overtime_pay: "1500.00", meal_expenses: "2100.00", late_deduction_pay: "0.00", loan_deductions: "1000.00",
        bailiff_deductions: "0.00", bonuses: "0.00", deductions: "0.00", total_salary: "32600.00",
        amount_paid_via_bank: "25000.00", amount_paid_in_cash: "7600.00", bailiff_details: [], advance: "0.00" },
    });
    wrap(<ResourceForm meta={PAYROLL} defaults={{ employee: 12 }} onSaved={() => undefined} />);
    const total = screen.getByLabelText(/total_salary/) as HTMLInputElement;
    await waitFor(() => expect(total.value).toBe("32.600,00"));
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/hr/payroll/preview/?employee=12"))).toBe(true);
    expect(screen.getByText("170ч 30м")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^bonuses/), "400");
    expect(total.value).toBe("33.000,00");
    expect((screen.getByLabelText(/amount_paid_in_cash/) as HTMLInputElement).value).toBe("8.000,00");
  });

  it("puts employee, year and month on one row in the dialog", () => {
    routes({});
    wrap(<ResourceForm meta={PAYROLL} compact onSaved={() => undefined} />);
    const width = (label: RegExp) => screen.getByLabelText(label).closest(".form-grid > *")?.className;
    expect([width(/^employee/), width(/^year/), width(/^month/)]).toEqual(["w-6", "w-3", "w-3"]);
  });

  it("fills the month's tolls and other costs, which can be changed and count in the total", async () => {
    const M = meta("hr.payroll", "/api/v1/hr/payroll/", [...PAYROLL.fields, fld("travel_expenses", "decimal")]);
    routes({
      "/api/v1/hr/payroll/preview/": { base_salary: "50000.00", overtime_pay: "0.00", meal_expenses: "0.00",
        late_deduction_pay: "0.00", loan_deductions: "0.00", bailiff_deductions: "0.00", bonuses: "0.00",
        deductions: "0.00", travel_expenses: "1260.00", total_salary: "51260.00", amount_paid_via_bank: "40000.00",
        amount_paid_in_cash: "11260.00", bailiff_details: [], advance: "0.00" },
    });
    wrap(<ResourceForm meta={M} defaults={{ employee: 12 }} onSaved={() => undefined} />);
    const travel = screen.getByLabelText(/^travel_expenses/) as HTMLInputElement;
    await waitFor(() => expect(travel.value).toBe("1.260,00"));
    const total = screen.getByLabelText(/total_salary/) as HTMLInputElement;
    expect(total.value).toBe("51.260,00");
    await userEvent.clear(travel);
    await userEvent.type(travel, "1000");
    expect(total.value).toBe("51.000,00");
    expect((screen.getByLabelText(/amount_paid_in_cash/) as HTMLInputElement).value).toBe("11.000,00");
  });

  it("formats hours as hours and minutes", () => {
    expect(hoursMinutes("1.75")).toBe("1ч 45м");
  });
});

describe("employee form", () => {
  const EMPLOYEE = meta("master_data.employees", "/api/v1/people/employees/", [
    fld("has_drivers_license", "boolean", { label: "Возачка" }), fld("license_number", "string"),
    fld("employment_type", "choice", { choices: [{ value: "REGULAR_FIXED_54", label: "54" }, { value: "PART_TIME", label: "PT" }] }),
    fld("working_hours_per_week", "decimal", { read_only: true }),
    fld("is_registered", "boolean", { label: "Пријавен" }), fld("salary_type", "choice",
      { choices: [{ value: "MONTHLY_FIXED", label: "M" }, { value: "DAILY", label: "D" }] }),
    fld("net_salary", "decimal"), fld("salary_paid_via_bank", "decimal"), fld("daily_net_salary", "decimal"),
  ]);

  it("sets weekly hours by employment type and shows fields by licence, registration and salary type", async () => {
    wrap(<ResourceForm meta={EMPLOYEE} defaults={{ is_registered: true, salary_type: "MONTHLY_FIXED" }} onSaved={() => undefined} />);
    expect(screen.queryByLabelText("license_number")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Возачка" }));
    expect(screen.getByLabelText("license_number")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("employment_type"), "REGULAR_FIXED_54");
    expect((screen.getByLabelText("working_hours_per_week") as HTMLInputElement).value).toBe("54,00");
    await userEvent.type(screen.getByLabelText("net_salary"), "30000");
    await userEvent.type(screen.getByLabelText("salary_paid_via_bank"), "20000");
    expect((screen.getByLabelText("Плата во готово") as HTMLInputElement).value).toBe("10.000,00 MKD");
    expect(screen.queryByLabelText("daily_net_salary")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Пријавен" }));
    expect(screen.queryByLabelText("salary_paid_via_bank")).not.toBeInTheDocument();
    expect((screen.getByLabelText("Плата во готово") as HTMLInputElement).value).toBe("30.000,00 MKD");
  });
});

describe("attendance rows", () => {
  type Day = { check_in: string | null; check_out: string | null; is_missing: boolean; missing_reason: string;
    meal_amount: string | null; disciplinary_action: string };
  const row: Day = { check_in: "08:00", check_out: "16:00", is_missing: false, missing_reason: "", meal_amount: "250.00", disciplinary_action: "" };
  const s = { default_check_in: "07:00", default_check_out: "16:00", meal_included: true, meal_price: "250" };

  it("absent clears the times and the meal; the disciplinary step is kept only for an unannounced absence", () => {
    const missing = attendanceRow(row, { is_missing: true }, s);
    expect(missing).toMatchObject({ check_in: null, check_out: null, meal_amount: "0.00" });
    const unannounced = attendanceRow(attendanceRow(missing, { missing_reason: "UNANNOUNCED" }, s), { disciplinary_action: "VERBAL_NOTICE" }, s);
    expect(attendanceRow(unannounced, { missing_reason: "SICK_LEAVE" }, s).disciplinary_action).toBe("");
    expect(attendanceRow(unannounced, { is_missing: false }, s)).toMatchObject({ missing_reason: "", disciplinary_action: "" });
  });

  it("the meal follows the times", () => {
    const empty: Day = { ...row, check_in: null, check_out: null, meal_amount: "0.00" };
    expect(attendanceRow(empty, { check_in: "07:00" }, s).meal_amount).toBe("250.00");
    expect(attendanceRow(row, { check_in: null, check_out: null }, s).meal_amount).toBe("0.00");
    expect(attendanceRow(empty, { check_in: "07:00" }, { ...s, meal_included: false }).meal_amount).toBe("0.00");
  });
});

describe("finance and procurement forms", () => {
  it("cashbook shows the party field of its type and the expense type for outflows only", async () => {
    const CASH = meta("finance.cashbook", "/api/v1/finance/cashbook/", [
      fld("transaction_type", "choice", { choices: [{ value: "incoming", label: "in" }, { value: "outgoing", label: "out" }] }),
      fld("entity_type", "choice", { choices: [{ value: "employee", label: "emp" }, { value: "other", label: "other" }] }),
      fld("amount", "decimal"), fld("entity_name", "string"),
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" } }),
      fld("expense_type", "fk", { related: { endpoint: "/api/v1/finance/expense-types/" } }),
    ]);
    routes({});
    wrap(<ResourceForm meta={CASH} defaults={{ transaction_type: "incoming", entity_type: "other" }} onSaved={() => undefined} />);
    expect(screen.getByLabelText("entity_name")).toBeInTheDocument();
    expect(screen.queryByLabelText("employee")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("expense_type")).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("entity_type"), "employee");
    expect(screen.queryByLabelText("entity_name")).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("transaction_type"), "outgoing");
    expect(screen.getByLabelText("expense_type")).toBeInTheDocument();
  });

  it("an invoice amount brings 18 % VAT and the total", async () => {
    const INV = meta("payables.invoices", "/api/v1/payables/invoices/", [
      fld("net_amount", "decimal"), fld("vat_amount", "decimal"), fld("gross_amount", "decimal", { read_only: true }),
    ]);
    routes({});
    wrap(<ResourceForm meta={INV} onSaved={() => undefined} />);
    await userEvent.type(screen.getByLabelText("net_amount"), "1000");
    expect((screen.getByLabelText("vat_amount") as HTMLInputElement).value).toBe("180,00");
    expect((screen.getByLabelText("gross_amount") as HTMLInputElement).value).toBe("1.180,00");
  });
});

describe("BOQ editor numbering and project rules", () => {
  it("sorts numbers naturally (numbers and Roman numerals by value) and numbers the next rows", async () => {
    const { naturalKey, nextItemNumber, nextSectionNumber } = await import("@/screens/boqEditor");
    const sorted = ["2.10", "III", "2.2", "10", "IX", "2"].sort((a, b) => naturalKey(a).localeCompare(naturalKey(b)));
    expect(sorted).toEqual(["2", "2.2", "2.10", "III", "IX", "10"]);
    expect(nextItemNumber("2", ["2", "2.1", "2.9", "2.10.1", "3.4"])).toBe("2.11");
    expect(nextItemNumber("3", ["3"])).toBe("3.1");
    expect(nextSectionNumber(["1", "2", "7"])).toBe("8");
  });

  it("shift hours are worked out on one day, as the server does", async () => {
    const { shiftHours } = await import("@/forms/projects");
    expect(shiftHours("08:00", "16:00")).toBe("8.00");
    expect(shiftHours("07:30", "12:00")).toBe("4.50");
    expect(shiftHours("16:00", "00:00")).toBeNull();
  });
});

describe("employee list", () => {
  it("adds an employee in a dialog over the list", async () => {
    const { ResourceList } = await import("@/screens/ResourceList");
    const { t } = await import("@/i18n/mk");
    const EMP = meta("master_data.employees", "/api/v1/people/employees/", [fld("name", "string", { label: "Име" }), fld("surname", "string", { label: "Презиме" })]);
    routes({});
    wrap(<ResourceList meta={EMP} />);
    await userEvent.click((await screen.findAllByRole("button", { name: t.add }))[0]);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t.addNew.toLowerCase());
    expect(screen.getByLabelText("Име")).toBeInTheDocument();
  });

  it("adds any other record in the same dialog, and asks before closing it with something typed", async () => {
    const { ResourceList } = await import("@/screens/ResourceList");
    const { t } = await import("@/i18n/mk");
    const VEH = meta("assets.vehicles", "/api/v1/assets/vehicles/", [fld("plate", "string", { label: "Регистрација" })]);
    routes({});
    wrap(<ResourceList meta={VEH} />);
    await userEvent.click((await screen.findAllByRole("button", { name: t.add }))[0]);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t.addNew.toLowerCase());
    await userEvent.type(screen.getByLabelText("Регистрација"), "SK-123");
    await userEvent.click(screen.getByRole("button", { name: t.cancel }));
    expect(await screen.findByText(t.leaveText)).toBeInTheDocument();
  });
});

describe("errors on fields the form does not show", () => {
  it("are spelled out with the field's label instead of an unexplained 'fix the marked fields'", async () => {
    const M = meta("master_data.employees", "/api/v1/people/employees/", [
      fld("name", "string", { label: "Име" }),
      fld("legal_entity", "fk", { label: "Правно лице", related: { endpoint: "/api/v1/org/legal-entities/" } }),
    ]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ detail: "Невалидни податоци.", code: "invalid",
      errors: { legal_entity: ["Нема правно лице за записот."] } }, 400));
    wrap(<ResourceForm meta={M} onSaved={() => undefined} />);
    await userEvent.type(screen.getByLabelText("Име"), "Ана");
    await userEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    expect(await screen.findByText("Правно лице: Нема правно лице за записот.")).toBeInTheDocument();
  });
});

describe("record picker list", () => {
  const EMPLOYEES = { count: 2, page: 1, page_size: 20, pages: 1, results: [{ id: 1, _label: "Ана Петрова" }, { id: 2, _label: "Марко Илиев" }] };

  it("opens over the page (not inside the field's box) and picks a row", async () => {
    const { RelatedSelect } = await import("@/components/inputs");
    routes({ "/api/v1/people/employees/": EMPLOYEES });
    const picked = vi.fn();
    const { container } = wrap(
      <div style={{ overflow: "hidden", height: 40 }}>
        <RelatedSelect id="emp" related={{ endpoint: "/api/v1/people/employees/" }} value={null} onChange={picked} />
      </div>,
    );
    await userEvent.click(screen.getByRole("combobox"));
    const list = await screen.findByRole("listbox");
    expect(container.contains(list)).toBe(false);
    await userEvent.click(await screen.findByRole("option", { name: "Марко Илиев" }));
    expect(picked).toHaveBeenCalledWith(2, expect.objectContaining({ id: 2 }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("in a dialog, stays in the dialog so picking a row does not close it", async () => {
    const { RelatedSelect } = await import("@/components/inputs");
    const { Modal } = await import("@/components/ui");
    routes({ "/api/v1/people/employees/": EMPLOYEES });
    const picked = vi.fn();
    const closed = vi.fn();
    wrap(
      <Modal title="Нов запис" onClose={closed}>
        <RelatedSelect id="emp" related={{ endpoint: "/api/v1/people/employees/" }} value={null} onChange={picked} />
      </Modal>,
    );
    await userEvent.click(screen.getByRole("combobox"));
    const list = await screen.findByRole("listbox");
    expect(screen.getByRole("dialog")).toContainElement(list);
    await userEvent.click(await screen.findByRole("option", { name: "Ана Петрова" }));
    expect(picked).toHaveBeenCalledWith(1, expect.objectContaining({ id: 1 }));
    expect(closed).not.toHaveBeenCalled();
  });

  it("is focused but stays closed when a dialog opens on it, until clicked, typed in or ↓", async () => {
    const { RelatedSelect } = await import("@/components/inputs");
    const { Modal } = await import("@/components/ui");
    routes({ "/api/v1/people/employees/": EMPLOYEES });
    wrap(
      <Modal title="Нова плата" onClose={vi.fn()}>
        <RelatedSelect id="emp" related={{ endpoint: "/api/v1/people/employees/" }} value={null} onChange={vi.fn()} />
      </Modal>,
    );
    const field = screen.getByRole("combobox");
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}");
    expect(await screen.findByRole("option", { name: "Ана Петрова" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.keyboard("Мар");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
  });
});
