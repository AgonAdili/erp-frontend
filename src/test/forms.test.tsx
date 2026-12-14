/** Form behaviours (forms/*): auto-fill from look-ups, values worked out while typing, fields shown by other fields. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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

describe("loan form", () => {
  it("lays the dialog out in 3 columns and 2 rows, notes across the width", () => {
    const LOANS = meta("hr.loans", "/api/v1/hr/loans/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" } }), fld("loan_amount", "decimal"),
      fld("repayment_months", "integer"), fld("monthly_installment", "decimal", { read_only: true }), fld("issue_date", "date"),
      fld("start_deduction_date", "date"), fld("notes", "text"),
    ]);
    routes({});
    wrap(<ResourceForm meta={LOANS} compact onSaved={() => undefined} />);
    const width = (label: RegExp) => screen.getByLabelText(label).closest(".form-grid > *")?.className;
    expect([/^employee/, /^loan_amount/, /^repayment_months/, /^monthly_installment/, /^issue_date/, /^start_deduction_date/]
      .map(width)).toEqual(Array(6).fill("w-4"));
    expect(width(/^notes/)).toBe("w-12");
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
    // attendance as 4 + 4 figures: the month, then overtime by kind; the overtime not given reads as zero, quietly
    const grid = document.querySelector(".ea-figgrid")!;
    expect([...grid.querySelectorAll("dl")].map((dl) => dl.children.length)).toEqual([4, 4]);
    expect(screen.getByText("Прекувремено по вид")).toBeInTheDocument();
    expect(screen.getByText("Празник").closest("div")).toHaveClass("is-zero");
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

describe("attendance form", () => {
  it("lays the dialog out 3 × 2 with the absence below, its reason beside the switch", async () => {
    const ATT = meta("hr.attendance", "/api/v1/hr/attendance/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" } }), fld("work_date", "date"),
      fld("check_in", "time"), fld("check_out", "time"), fld("is_missing", "boolean"),
      fld("missing_reason", "choice", { choices: [{ value: "SICK", label: "Боледување" }] }), fld("meal_amount", "decimal"),
      fld("project", "fk", { related: { endpoint: "/api/v1/projects/projects/" }, help_text: "Проект на кој работел вработениот" }),
      fld("leave", "fk", { related: { endpoint: "/api/v1/hr/leaves/" } }),
    ]);
    routes({});
    wrap(<ResourceForm meta={ATT} compact onSaved={() => undefined} />);
    const width = (label: RegExp) => screen.getByLabelText(label).closest(".form-grid > *")?.className;
    const record = screen.getByRole("region", { name: "Евиденција" });
    expect([...record.querySelectorAll(".form-grid > *")].map((el) => el.className)).toEqual(Array(6).fill("w-4"));
    expect(record).toHaveTextContent(/employee.*work_date.*project.*check_in.*check_out.*meal_amount/);
    const missing = screen.getAllByLabelText(/^is_missing/)[0];
    expect(missing.closest(".form-grid > *")?.className).toBe("w-4");
    expect(screen.queryByLabelText(/^leave/)).not.toBeInTheDocument();
    expect(screen.queryByText("Останати податоци")).not.toBeInTheDocument();
    expect(screen.queryByText("Проект на кој работел вработениот")).not.toBeInTheDocument();
    await userEvent.click(missing);
    expect(width(/^missing_reason/)).toBe("w-8");
  });
});

describe("bailiff form", () => {
  it("keeps the monthly instalment, start and deductions-from dates on one row", () => {
    const BAILIFFS = meta("hr.bailiffs", "/api/v1/hr/bailiffs/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" } }), fld("total_amount", "decimal"),
      fld("repayment_months", "integer"), fld("monthly_installment", "decimal", { read_only: true }),
      fld("start_date", "date"), fld("start_deduction_date", "date"), fld("notes", "text"),
    ]);
    routes({});
    wrap(<ResourceForm meta={BAILIFFS} compact onSaved={() => undefined} />);
    const width = (label: RegExp) => screen.getByLabelText(label).closest(".form-grid > *")?.className;
    expect([width(/^monthly_installment/), width(/^start_date/), width(/^start_deduction_date/)]).toEqual(["w-4", "w-4", "w-4"]);
  });
});

describe("employee document form", () => {
  it("lays the dialog out in full rows: who and kind, title and dates, then file and notes", () => {
    const DOCS = meta("hr.employee_documents", "/api/v1/hr/employee-documents/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" }, required: true }),
      fld("document_type", "choice", { required: true, choices: [{ value: "CONTRACT", label: "Договор" }] }),
      fld("title", "string", { required: true, max_length: 200 }), fld("file", "file", { required: true }),
      fld("issue_date", "date"), fld("expiry_date", "date"), fld("notes", "text"),
    ]);
    routes({});
    wrap(<ResourceForm meta={DOCS} compact onSaved={() => undefined} />);
    const cells = [...document.querySelectorAll(".form-grid > *")].map((el) => el.className);
    expect(cells).toEqual(["w-6", "w-6", "w-6", "w-3", "w-3", "w-12", "w-12"]);
    expect(screen.getByLabelText(/^title/).closest(".form-grid > *")?.className).toBe("w-6");
    expect(screen.getByLabelText(/^expiry_date/).closest(".form-grid > *")?.className).toBe("w-3");
  });
});

describe("holiday form", () => {
  it("lays the dialog out as name and date, then group, every year and active, then the description", () => {
    const HOLIDAYS = meta("hr.holidays", "/api/v1/hr/holidays/", [
      fld("name", "string", { required: true, max_length: 200, help_text: "Назив на државниот празник" }),
      fld("date", "date", { required: true, help_text: "Датум на празникот" }),
      fld("ethnicity", "choice", { choices: [{ value: "ALL", label: "Сите граѓани (државен)" }] }),
      fld("is_recurring", "boolean"), fld("is_active", "boolean"), fld("description", "text"),
    ]);
    routes({});
    wrap(<ResourceForm meta={HOLIDAYS} compact onSaved={() => undefined} />);
    expect([...document.querySelectorAll(".form-grid > *")].map((el) => el.className))
      .toEqual(["w-8", "w-4", "w-4", "w-4", "w-4", "w-12"]);
    expect(screen.queryByText("Назив на државниот празник")).not.toBeInTheDocument();
    expect(screen.queryByText("Датум на празникот")).not.toBeInTheDocument();
  });
});

describe("rate set form", () => {
  it("lays the dialog out in halves: the date beside the description, the source across", () => {
    const RATES = meta("hr.rate_sets", "/api/v1/hr/rate-sets/", [
      fld("effective_from", "date", { required: true }), fld("label", "string", { max_length: 120 }),
      fld("income_tax_rate", "decimal"), fld("personal_allowance", "decimal"), fld("average_salary", "decimal"),
      fld("min_base", "decimal"), fld("max_base", "decimal"), fld("source", "string", { max_length: 255 }),
    ]);
    routes({});
    wrap(<ResourceForm meta={RATES} compact onSaved={() => undefined} />);
    const rows = ["Важење", "Данок на доход", "Основица за придонеси"].map((name) =>
      [...screen.getByRole("region", { name }).querySelectorAll(".form-grid > *")].map((el) => el.className));
    expect(rows).toEqual([["w-6", "w-6", "w-12"], ["w-6", "w-6"], ["w-4", "w-4", "w-4"]]);
  });
});

describe("employment record form", () => {
  it("lays the dialog out in full rows: the change and its period, then the job and the note", () => {
    const RECORDS = meta("people.employment_records", "/api/v1/people/employment-records/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" }, required: true }),
      fld("change_type", "choice", { choices: [{ value: "HIRE", label: "Вработување" }] }),
      fld("start_date", "date", { required: true }), fld("end_date", "date"),
      fld("position", "string", { max_length: 120 }), fld("department", "fk", { related: { endpoint: "/api/v1/org/departments/" } }),
      fld("employment_type", "choice", { choices: [{ value: "FULL", label: "Полно работно време" }] }),
      fld("contract_number", "string", { max_length: 100 }), fld("note", "string", { max_length: 255 }),
    ]);
    routes({});
    wrap(<ResourceForm meta={RECORDS} compact onSaved={() => undefined} />);
    const rows = ["Промена", "Работно место"].map((name) =>
      [...screen.getByRole("region", { name }).querySelectorAll(".form-grid > *")].map((el) => el.className));
    expect(rows).toEqual([["w-6", "w-6", "w-3", "w-3", "w-6"], ["w-4", "w-4", "w-4", "w-12"]]);
  });
});

describe("KPI form", () => {
  it("puts employee and month on one row and previews the month's figures before saving", async () => {
    const KPI = meta("hr.kpi", "/api/v1/hr/kpi/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" }, required: true }),
      fld("year", "integer", { required: true }), fld("month", "integer", { required: true }),
      ...["expected_working_days", "actual_working_days", "attendance_percentage", "missing_days", "total_overtime_hours",
        "approved_overtime_hours", "total_late_hours", "total_early_leave_hours"].map((x) => fld(x, "decimal", { read_only: true })),
    ]);
    const fetchMock = routes({ "/api/v1/hr/kpi/preview/": {
      expected_working_days: "23.00", actual_working_days: "21.00", attendance_percentage: "91.30", missing_days: 2,
      total_overtime_hours: "4.50", approved_overtime_hours: "4.00", total_late_hours: "0.33", total_early_leave_hours: "0.00" } });
    wrap(<ResourceForm meta={KPI} defaults={{ employee: 7, year: 2026, month: 12 }} compact onSaved={() => undefined} />);
    const width = (label: RegExp) => screen.getByLabelText(label).closest(".form-grid > *")?.className;
    expect([width(/^employee/), width(/^year/), width(/^month/)]).toEqual(["w-6", "w-3", "w-3"]);
    expect(await screen.findByText("91,3 %")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/hr/kpi/preview/?employee=7&year=2026&month=12"))).toBe(true);
    const grid = document.querySelector(".ea-figgrid")!;
    expect([...grid.querySelectorAll("dl")].map((dl) => dl.children.length)).toEqual([4, 4]);
    expect(screen.getByText("21 денови")).toBeInTheDocument();
    expect(screen.getByText("0ч 20м")).toHaveClass("tone-danger");
    // the calculated figures are shown in the grid, not as inputs
    expect(screen.queryByLabelText(/^actual_working_days/)).not.toBeInTheDocument();
  });
});

describe("contribution rate form", () => {
  it("lays the dialog out in two full rows", () => {
    const RATES = meta("hr.contribution_rates", "/api/v1/hr/contribution-rates/", [
      fld("rate_set", "fk", { related: { endpoint: "/api/v1/hr/rate-sets/" }, required: true }),
      fld("code", "string", { required: true, max_length: 20 }), fld("name", "string", { required: true, max_length: 150 }),
      fld("rate", "decimal", { required: true }), fld("sort_order", "integer"),
    ]);
    routes({});
    wrap(<ResourceForm meta={RATES} compact onSaved={() => undefined} />);
    const width = (label: RegExp) => screen.getByLabelText(label).closest(".form-grid > *")?.className;
    expect([/^rate_set/, /^code/, /^sort_order/, /^name/, /^rate$|^rate\W/].map(width)).toEqual(["w-6", "w-3", "w-3", "w-8", "w-4"]);
  });
});

describe("work experience form", () => {
  it("lays the dialog out 3 × 2 with the description below, and the end date gives way to the current employer", async () => {
    const EXP = meta("hr.work_experience", "/api/v1/hr/work-experience/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" }, required: true }),
      fld("company_name", "string", { required: true, max_length: 200, help_text: "Назив на работодавачот" }),
      fld("job_position", "string", { required: true, max_length: 150, help_text: "Позиција / улога" }),
      fld("start_date", "date", { required: true, help_text: "Почеток на вработувањето" }),
      fld("end_date", "date", { help_text: "Крај на вработувањето (празно ако сè уште работи)" }),
      fld("is_current_company", "boolean"), fld("description", "text"),
    ]);
    routes({});
    wrap(<ResourceForm meta={EXP} compact onSaved={() => undefined} />);
    expect([...document.querySelectorAll(".form-grid > *")].map((el) => el.className))
      .toEqual(["w-4", "w-4", "w-4", "w-4", "w-4", "w-4", "w-12"]);
    for (const gone of ["Назив на работодавачот", "Позиција / улога", "Почеток на вработувањето"]) {
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
    }
    expect(screen.getByText("Празно ако сè уште работи таму.")).toBeInTheDocument();
    await userEvent.click(screen.getAllByLabelText(/^is_current_company/)[0]);
    expect(screen.getByLabelText(/^end_date/)).toBeDisabled();
  });
});

describe("project form", () => {
  it("groups the fields by topic with every row full", () => {
    const partner = { related: { endpoint: "/api/v1/partners/partners/" } };
    const PROJECTS = meta("master_data.projects", "/api/v1/projects/projects/", [
      fld("status", "choice", { choices: [{ value: "ACTIVE", label: "Активен" }] }),
      fld("role", "choice", { choices: [{ value: "CONTRACTOR", label: "Изведувач" }] }),
      fld("name", "string", { required: true, max_length: 200 }), fld("project_code", "string", { max_length: 30 }),
      fld("location", "string", { required: true, max_length: 200 }), fld("customer", "fk", partner),
      fld("investor", "string", { max_length: 200 }), fld("main_contractor_partner", "fk", partner),
      fld("main_contractor", "string", { max_length: 200 }), fld("supervisor_partner", "fk", partner),
      fld("supervisor_name", "string", { max_length: 200 }), fld("supervisor_company", "string", { max_length: 200 }),
      fld("contract_number", "string", { max_length: 100 }), fld("contract_signed_date", "date"),
      fld("bank", "fk", { related: { endpoint: "/api/v1/finance/banks/" } }), fld("client_contract_number", "string", { max_length: 100 }),
      fld("client_contract_date", "date"), fld("contract", "file"), fld("contract_deadline", "date"), fld("start_date", "date"),
      fld("finish_date", "date"), fld("contract_value", "decimal"), fld("annex_contract", "file"), fld("annex_value", "decimal"),
      fld("annex_deadline", "date"), fld("retention_type", "choice", { choices: [{ value: "NONE", label: "Нема" }] }),
      fld("retention_percentage", "decimal"), fld("cost_center", "fk", { related: { endpoint: "/api/v1/accounting/cost-centers/" } }),
      fld("cost_center_code", "string", { max_length: 50 }), fld("gps_lat", "decimal"), fld("gps_lng", "decimal"),
    ]);
    routes({});
    wrap(<ResourceForm meta={PROJECTS} compact onSaved={() => undefined} />);
    const span: Record<string, number> = { "w-3": 3, "w-4": 4, "w-6": 6, "w-8": 8, "w-12": 12 };
    for (const name of ["Проект", "Учесници", "Договор", "Рокови и анекс", "Документи", "Локација"]) {
      const cells = [...screen.getByRole("region", { name }).querySelectorAll(".form-grid > *")].map((el) => span[el.className]);
      expect(cells.every(Boolean), name).toBe(true);
      expect(cells.reduce((a, b) => a + b, 0) % 12, name).toBe(0);
    }
    expect(screen.queryByText("Останати податоци")).not.toBeInTheDocument();
  });
});

describe("budget form", () => {
  const BUDGETS = meta("budget.budgets", "/api/v1/budget/budgets/", [
    fld("project", "fk", { related: { endpoint: "/api/v1/projects/projects/" }, required: true }),
    fld("total_budget", "decimal"), fld("alert_threshold", "integer"), fld("notes", "text"),
    fld("lines", "json", { write_only: true, help_text: "{категорија: износ}" }),
    fld("category_lines", "json", { read_only: true }),
  ]);

  it("edits the amounts per category as six fields, sums them against the total and sends them as lines", async () => {
    const fetchMock = routes({ "/api/v1/budget/budgets/": { id: 1 } });
    wrap(<ResourceForm meta={BUDGETS} defaults={{ project: 3 }} compact onSaved={() => undefined} />);
    const width = (label: RegExp) => screen.getByLabelText(label).closest(".form-grid > *")?.className;
    expect([width(/^project/), width(/^total_budget/), width(/^alert_threshold/)]).toEqual(["w-12", "w-6", "w-6"]);
    expect(screen.queryByText("{категорија: износ}")).not.toBeInTheDocument();
    const cats = screen.getByText("По категории").parentElement!;
    expect(cats.querySelectorAll(".form-grid > .w-6")).toHaveLength(6);
    await userEvent.type(screen.getByLabelText(/^total_budget/), "100000");
    await userEvent.type(screen.getByLabelText("Материјали"), "60000");
    await userEvent.type(screen.getByLabelText("Работна сила"), "30000");
    expect(screen.getByText(/нераспоредено/)).toHaveTextContent("10.000,00");
    await userEvent.type(screen.getByLabelText("Останато"), "15000");
    expect(screen.getByText(/над вкупниот буџет за/)).toHaveTextContent("5.000,00");
    await userEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    const body = JSON.parse(String(post?.[1]?.body));
    expect(body.project).toBe(3);
    expect(body.lines).toEqual({ MATERIALS: "60000", LABOR: "30000", OTHER: "15000" });
  });
});

describe("leave form", () => {
  it("lays the dialog out as who and kind, then from, to and working days, then the reason", () => {
    const LEAVES = meta("hr.leaves", "/api/v1/hr/leaves/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" }, required: true }),
      fld("category", "choice", { required: true, choices: [{ value: "PAID", label: "Платено отсуство" }] }),
      fld("start_date", "date", { required: true }), fld("end_date", "date", { required: true }),
      fld("reason", "text"), fld("working_days", "integer", { read_only: true }),
    ]);
    routes({});
    wrap(<ResourceForm meta={LEAVES} compact onSaved={() => undefined} />);
    const widths = [...document.querySelectorAll(".form-grid > *")].map((el) => [el.querySelector("label")?.textContent?.replace(/\W*\*$/, ""), el.className]);
    expect(widths).toEqual([["employee", "w-6"], ["category", "w-6"], ["start_date", "w-4"], ["end_date", "w-4"],
      ["working_days", "w-4"], ["reason", "w-12"]]);
  });

  it("counts the working days as soon as both dates are in, and again when they change", async () => {
    const LEAVES = meta("hr.leaves", "/api/v1/hr/leaves/", [
      fld("employee", "fk", { related: { endpoint: "/api/v1/people/employees/" } }),
      fld("start_date", "date"), fld("end_date", "date"), fld("working_days", "integer", { read_only: true }),
    ]);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input), "http://x");
      if (url.pathname === "/api/v1/hr/leaves/working-days/") {
        return json({ working_days: url.searchParams.get("end_date") === "2026-12-13" ? 5 : 10 });
      }
      return json({ count: 0, page: 1, page_size: 25, pages: 0, results: [] });
    });
    wrap(<ResourceForm meta={LEAVES} defaults={{ employee: 7 }} compact onSaved={() => undefined} />);
    const days = screen.getByLabelText(/^working_days/) as HTMLInputElement;
    await userEvent.type(screen.getByLabelText(/^start_date/), "07122026");
    await userEvent.type(screen.getByLabelText(/^end_date/), "13122026");
    await waitFor(() => expect(days.value).toBe("5"));
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("working-days/?employee=7&start_date=2026-12-07&end_date=2026-12-13"))).toBe(true);
    const end = screen.getByLabelText(/^end_date/);
    await userEvent.clear(end);
    await userEvent.type(end, "18122026");
    await waitFor(() => expect(days.value).toBe("10"));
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

describe("project documents as in fleet_hr", () => {
  const counts = (name: string, label: string) => fld(name, "rows", { label, children: [fld("classification", "string"), fld("count", "integer")] });
  const INFO = { name: "Пат Тетово", investor: "Општина Тетово", location: "Тетово, ул. 1", contractor: "ЕАКОМ ДООЕЛ",
    supervisor: "Н. Надзор (Надзор ДОО)", start_date: "2026-03-01" };
  const row = (id: number, number: string, title: string, row_type: "SECTION" | "ITEM", parent: number | null, extra = {}) => ({
    id, number, title, row_type, parent, depth: number.split(".").length - 1, unit: "", quantity: null, unit_price: null, ...extra });
  const BOQ = { rows: [
    row(1, "1", "Земјени работи", "SECTION", null),
    row(2, "1.1", "Ископ", "ITEM", 1, { unit: "m3", quantity: "100.000", unit_price: "250.00" }),
    row(5, "1.2", "Подсекција", "SECTION", 1),
    row(3, "1.3", "Насип", "ITEM", null, { unit: "m3", quantity: "20.000", unit_price: "300.00" }),
    row(6, "2", "Бетон", "SECTION", null),
    row(4, "2.1", "Плоча", "ITEM", null, { unit: "m2" }),
    row(7, "3", "Завршни работи", "SECTION", null),
  ] };
  const posted = (fetchMock: ReturnType<typeof routes>) =>
    JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === "POST")?.[1]?.body));

  it("diary page: the book's next page, the project's header, shifts, counts and worked items, as fleet_hr enters them", async () => {
    const DIARY = meta("projects.diary_entries", "/api/v1/projects/diary-entries/", [
      counts("workforce", "Работна сила"), counts("transport", "Транспорт"), counts("machinery", "Механизација"),
      fld("item_titles", "json"), fld("page", "integer", { required: true, nullable: false }), fld("date", "date", { required: true, nullable: false }),
      ...[1, 2, 3].flatMap((i) => [fld(`shift${i}_from`, "time"), fld(`shift${i}_to`, "time")]),
      fld("electricity_meter", "string"), fld("water_meter", "string"), fld("temp_min", "decimal"), fld("temp_max", "decimal"),
      fld("weather", "choice", { choices: [{ value: "SUNNY", label: "Сончево" }] }), fld("note", "text"),
      fld("book", "fk", { related: { endpoint: "/api/v1/projects/diary-books/" }, required: true, nullable: false }),
      fld("worked_items", "m2m", { related: { endpoint: "/api/v1/projects/boq-items/" } }),
    ]);
    const fetchMock = routes({
      "/api/v1/projects/diary-books/4/": { id: 4, project: 9, number: 2 },
      "/api/v1/projects/diary-entries/next-page/": { page: 7 },
      "/api/v1/projects/projects/9/document-info/": INFO,
      "/api/v1/projects/projects/9/boq/": BOQ,
      "/api/v1/projects/diary-entries/": { id: 50 },
    });
    wrap(<ResourceForm meta={DIARY} defaults={{ book: 4 }} compact onSaved={() => undefined} />);
    // opened from the book: its number instead of a picker; the page follows the last one and is not typed
    expect(screen.queryByLabelText(/^book/)).not.toBeInTheDocument();
    await waitFor(() => expect((screen.getByLabelText("Книга бр.") as HTMLInputElement).value).toBe("2"));
    await waitFor(() => expect((screen.getByLabelText(/^page/) as HTMLInputElement).value).toBe("7"));
    expect(screen.getByLabelText(/^page/)).toBeDisabled();
    await waitFor(() => expect((screen.getByLabelText("Изведувач") as HTMLInputElement).value).toBe("ЕАКОМ ДООЕЛ"));
    expect((screen.getByLabelText("Инвеститор") as HTMLInputElement).value).toBe("Општина Тетово");
    expect((screen.getByLabelText("Градба") as HTMLInputElement).value).toBe("Пат Тетово");
    expect((screen.getByLabelText("Адреса / Локација") as HTMLInputElement).value).toBe("Тетово, ул. 1");
    expect(screen.getByLabelText("Струјомер")).toHaveAttribute("placeholder", "пр. 12450 kWh");
    expect(screen.getByRole("option", { name: "— изберете —" })).toBeInTheDocument();
    expect([...document.querySelectorAll(".section-title")].map((h) => h.textContent)).toEqual([
      "Идентификација", "Работни смени", "Состојба на мерила", "Временски услови", "Работна сила", "Транспортни средства",
      "Механизација (тешка)", "Запис на изведувачот", "Работени ставки (Предмер)"]);

    // a shift row: the standard times one click away, its hours beside it
    expect(screen.getByLabelText("1. Смена вкупно часа")).toHaveTextContent("—");
    await userEvent.click(screen.getByRole("button", { name: "08:00 – 16:00" }));
    expect((screen.getByLabelText("1. Смена од") as HTMLInputElement).value).toBe("08:00");
    expect(screen.getByLabelText("1. Смена вкупно часа")).toHaveTextContent("8,00 ч.");

    // workforce: one empty row to start, rows added (focused) and removed, the last one only emptied
    const workforce = within(screen.getByRole("region", { name: "Работна сила" }));
    expect(workforce.getByLabelText("Класификација 1")).toHaveAttribute("placeholder", "пр. Ѕидар, Армирачар…");
    await userEvent.type(workforce.getByLabelText("Класификација 1"), "Ѕидар");
    await userEvent.type(workforce.getByLabelText("Број 1"), "3");
    await userEvent.click(workforce.getByRole("button", { name: "Додај ред" }));
    expect(workforce.getByLabelText("Класификација 2")).toHaveFocus();
    await userEvent.click(workforce.getByRole("button", { name: "Отстрани 2" }));
    expect(workforce.queryByLabelText("Класификација 2")).not.toBeInTheDocument();
    const machinery = within(screen.getByRole("region", { name: "Механизација (тешка)" }));
    await userEvent.type(machinery.getByLabelText("Класификација 1"), "Багер");
    await userEvent.click(machinery.getByRole("button", { name: "Отстрани 1" }));
    expect((machinery.getByLabelText("Класификација 1") as HTMLInputElement).value).toBe("");

    // worked items: sections and items to click, searchable; the chosen ones with their title for the PDF
    const items = within(screen.getByRole("region", { name: "Работени ставки (Предмер)" }));
    await userEvent.type(items.getByLabelText("Пребарај ставки…"), "иск");
    expect(items.getAllByRole("checkbox")).toHaveLength(1);
    await userEvent.click(items.getByRole("checkbox", { name: /Ископ/ }));
    expect(items.getByRole("checkbox", { name: /Ископ/ })).toHaveAttribute("aria-checked", "true");
    const title = items.getByLabelText("Наслов за 1.1") as HTMLTextAreaElement;
    expect(title.value).toBe("Ископ");
    await userEvent.type(title, " — прв дел");

    await userEvent.click(screen.getByRole("button", { name: "Зачувај Дневник" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const body = posted(fetchMock);
    expect(body).toMatchObject({ book: 4, page: 7, shift1_from: "08:00", shift1_to: "16:00", worked_items: [2],
      item_titles: { 2: "Ископ — прв дел" } });
    expect(body.workforce).toEqual([{ classification: "Ѕидар", count: 3 }]);
  });

  it("diary page: a date before the site handover is refused, as fleet_hr does", async () => {
    const DIARY = meta("projects.diary_entries", "/api/v1/projects/diary-entries/", [
      fld("page", "integer"), fld("date", "date"), fld("book", "fk", { related: { endpoint: "/api/v1/projects/diary-books/" } }),
    ]);
    const fetchMock = routes({
      "/api/v1/projects/diary-books/4/": { id: 4, project: 9, number: 2 },
      "/api/v1/projects/projects/9/document-info/": INFO,
    });
    wrap(<ResourceForm meta={DIARY} defaults={{ book: 4, date: "2026-02-15" }} compact onSaved={() => undefined} />);
    expect(await screen.findByText("Датумот не може да биде пред датумот на воведување (01.03.2026).")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Зачувај Дневник" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("construction-book page: first-level sections, their items (with the unlinked ones numbered under them), filled from the BOQ", async () => {
    const PAGES = meta("projects.measurement_pages", "/api/v1/projects/measurement-pages/", [
      fld("page", "integer", { required: true, nullable: false }),
      fld("month", "choice", { required: true, nullable: false, choices: [{ value: 12, label: "Декември" }] }),
      fld("year", "integer", { required: true, nullable: false }),
      fld("agreed_quantity", "decimal", { decimal_places: 3 }), fld("quantity", "decimal", { decimal_places: 3 }),
      fld("unit", "string"), fld("unit_price", "decimal"), fld("ordinal", "string"), fld("item_description", "text"),
      fld("book", "fk", { related: { endpoint: "/api/v1/projects/measurement-books/" }, required: true, nullable: false }),
      fld("section", "fk", { related: { endpoint: "/api/v1/projects/boq-items/" } }),
      fld("boq_item", "fk", { related: { endpoint: "/api/v1/projects/boq-items/" } }),
      fld("attachment", "file"),
    ]);
    const fetchMock = routes({
      "/api/v1/projects/measurement-books/6/": { id: 6, project: 9, number: 1 },
      "/api/v1/projects/measurement-pages/next-page/": { page: 3 },
      "/api/v1/projects/projects/9/document-info/": INFO,
      "/api/v1/projects/projects/9/boq/": BOQ,
      "/api/v1/projects/projects/9/measurement-carry-over/": { 2: "40.000" },
      "/api/v1/projects/measurement-pages/": { id: 80 },
    });
    wrap(<ResourceForm meta={PAGES} defaults={{ book: 6 }} compact onSaved={() => undefined} />);
    await waitFor(() => expect((screen.getByLabelText(/^page/) as HTMLInputElement).value).toBe("3"));
    // a new page's number is typed once: its read-only copy is shown only on a saved page
    expect(screen.queryByLabelText("Страна број")).toBeNull();
    await waitFor(() => expect((screen.getByLabelText("Надзор") as HTMLInputElement).value).toBe("Н. Надзор (Надзор ДОО)"));
    expect((screen.getByLabelText("Книга број") as HTMLInputElement).value).toBe("1");
    expect((screen.getByLabelText("Адреса и назив на градилиште") as HTMLInputElement).value).toBe("Тетово, ул. 1");

    const section = screen.getByLabelText(/^section/) as HTMLSelectElement;
    const item = screen.getByLabelText(/^boq_item/) as HTMLSelectElement;
    await waitFor(() => expect([...section.options].map((o) => o.text)).toEqual(["— Избери секција —", "1 — Земјени работи", "2 — Бетон", "3 — Завршни работи"]));
    expect([...item.options].map((o) => o.text)).toEqual(["— Прво избери секција —"]);
    await userEvent.selectOptions(section, "1");
    expect([...item.options].map((o) => o.text)).toEqual(["— Избери ставка —", "1.1 — Ископ", "1.3 — Насип"]);
    await userEvent.selectOptions(item, "2");
    expect((screen.getByLabelText(/^Реден број/) as HTMLInputElement).value).toBe("1.1");
    expect(screen.getByLabelText(/^Реден број/)).toBeDisabled();
    expect((screen.getByLabelText("Број на пресметка") as HTMLInputElement).value).toBe("1");
    expect((screen.getByLabelText(/^Договорена количина/) as HTMLInputElement).value).toBe("100,000");
    expect((screen.getByLabelText(/^Единечна цена/) as HTMLInputElement).value).toBe("250,00");
    expect((screen.getByLabelText(/^unit$|^unit\W/) as HTMLInputElement).value).toBe("m3");
    expect((screen.getByLabelText(/^Опис на секција/) as HTMLTextAreaElement).value).toBe("Ископ");
    expect((screen.getByLabelText("Пренос (претходно)") as HTMLInputElement).value).toBe("40,000");
    expect((screen.getByLabelText("Вкупно (кол. × цена)") as HTMLInputElement).value).toBe("");
    expect(screen.getByLabelText(/^quantity/)).toHaveAttribute("placeholder", "Употребена количина");
    await userEvent.type(screen.getByLabelText(/^quantity/), "10");
    expect((screen.getByLabelText("Вкупно пренос + кол.") as HTMLInputElement).value).toBe("50,000");
    expect((screen.getByLabelText("Вкупно (кол. × цена)") as HTMLInputElement).value).toBe("2.500,00");
    // another section empties the item; an empty section says so
    await userEvent.selectOptions(section, "6");
    expect(item.value).toBe("");
    expect([...item.options].map((o) => o.text)).toEqual(["— Избери ставка —", "2.1 — Плоча"]);
    await userEvent.selectOptions(section, "7");
    expect([...item.options].map((o) => o.text)).toEqual(["— Нема ставки за оваа секција —"]);
    await userEvent.selectOptions(section, "1");
    await userEvent.selectOptions(item, "2");

    await userEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(posted(fetchMock)).toMatchObject({ book: 6, page: 3, section: 1, boq_item: 2, ordinal: "1.1", agreed_quantity: "100.000",
      unit: "m3", unit_price: "250.00", quantity: "10", item_description: "Ископ" });
  });

  it("certificate: the representative picked from the project's engineers and the book chosen on a card", async () => {
    const CERTS = meta("projects.certificates", "/api/v1/projects/certificates/", [
      fld("project", "fk", { related: { endpoint: "/api/v1/projects/projects/" }, required: true, nullable: false }),
      fld("number", "integer"), fld("date", "date", { required: true, nullable: false }), fld("contractor_name", "string"),
      fld("representative", "string"), fld("director", "string"), fld("bank_account", "string"), fld("vat_number", "string"),
      fld("measurement_book", "fk", { related: { endpoint: "/api/v1/projects/measurement-books/" } }),
    ]);
    const fetchMock = routes({
      "/api/v1/projects/projects/9/certificate-defaults/": { number: 3, contractor_name: "ЕАКОМ", director: "Д. Директор", vat_number: "MK123",
        bank_account: "Банка 300", engineers: [{ id: 1, name: "Инж. Ана" }, { id: 2, name: "Инж. Бојан" }] },
      "/api/v1/projects/measurement-books/": { count: 1, page: 1, page_size: 200, pages: 1, results: [{ id: 6, number: 1, name: "Главна", pages_count: 12 }] },
      "/api/v1/projects/certificates/": { id: 70 },
    });
    wrap(<ResourceForm meta={CERTS} defaults={{ project: 9 }} compact onSaved={() => undefined} />);
    expect(screen.queryByLabelText(/^project/)).not.toBeInTheDocument();
    await waitFor(() => expect((screen.getByLabelText(/^Број на ситуација/) as HTMLInputElement).value).toBe("3"));
    expect((screen.getByLabelText(/^contractor_name/) as HTMLInputElement).value).toBe("ЕАКОМ");
    const rep = screen.getByLabelText(/^representative/) as HTMLSelectElement;
    expect([...rep.options].map((o) => o.text)).toEqual(["— Избери инженер —", "Инж. Ана", "Инж. Бојан"]);
    expect(rep.value).toBe("");
    expect(await screen.findByRole("radio", { name: "Без книга (без количини)" })).toBeChecked();
    expect(screen.getByText("12 страни")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /Книга 1 — Главна/ }));
    expect(screen.getByRole("radio", { name: /Книга 1 — Главна/ })).toBeChecked();
    await userEvent.selectOptions(rep, "Инж. Бојан");
    await userEvent.click(screen.getByRole("button", { name: "Зачувај ситуација" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(posted(fetchMock)).toMatchObject({ project: 9, number: 3, representative: "Инж. Бојан", measurement_book: 6,
      director: "Д. Директор", vat_number: "MK123", bank_account: "Банка 300" });
  });

  it("a new book is numbered after the project's last one and created with 'Создај'", async () => {
    const BOOKS = meta("projects.diary_books", "/api/v1/projects/diary-books/", [
      fld("number", "integer", { required: true, nullable: false }), fld("note", "string"),
      fld("project", "fk", { related: { endpoint: "/api/v1/projects/projects/" }, required: true, nullable: false }),
    ]);
    routes({ "/api/v1/projects/projects/9/next-numbers/": { diary_book: 4, measurement_book: 2, certificate: 3 } });
    wrap(<ResourceForm meta={BOOKS} defaults={{ project: 9 }} compact onSaved={() => undefined} />);
    await waitFor(() => expect((screen.getByLabelText(/^number/) as HTMLInputElement).value).toBe("4"));
    expect(screen.getByRole("button", { name: "Создај" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^project/)).not.toBeInTheDocument();
  });
});

describe("BOQ editor as in fleet_hr", () => {
  type R = Record<string, unknown>;
  /** A small server: the BOQ rows kept in memory, created / changed / deleted as the editor asks. */
  function boqServer(start: R[]) {
    const rows: R[] = start.map((r) => ({ ...r }));
    let next = 100;
    const calls: { method: string; url: string; body: R | null }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as R : null;
      calls.push({ method, url, body });
      if (url.startsWith("/api/v1/projects/boqs/")) return json({ id: 1, title: "Пат Чаир", description: "Фаза 1", version: 1, source_file: null });
      if (url.startsWith("/api/v1/files/")) return json({ id: 55, name: "predmer.xlsx" });
      if (url.includes("/import-boq/")) return json({ ok: true, total: 3, message: "Успешно увезени 3 редови од Excel." });
      if (url.startsWith("/api/v1/projects/boq-items/bulk/")) {
        const ids = (body?.ids as number[]) ?? [];
        for (const id of ids) rows.splice(rows.findIndex((r) => r.id === id), 1);
        return json({ ok: ids.length });
      }
      const one = url.match(/boq-items\/(\d+)\//);
      if (one && method === "PATCH") {
        const row = rows.find((r) => r.id === Number(one[1]))!;
        Object.assign(row, body, { version: Number(row.version ?? 1) + 1 });
        return json(row);
      }
      if (method === "POST") {
        const row = { id: next++, version: 1, description: "", unit: "", quantity: null, unit_price: null, parent: null, ...body };
        rows.push(row);
        return json(row, 201);
      }
      return json({ count: rows.length, page: 1, page_size: 1000, pages: 1, results: rows });
    });
    return { rows, calls };
  }
  const posts = (calls: { method: string; url: string; body: R | null }[]) =>
    calls.filter((c) => c.method === "POST" && c.url.startsWith("/api/v1/projects/boq-items/") && !c.url.includes("bulk")).map((c) => c.body);

  async function editor(start: R[]) {
    const { BoqEditor } = await import("@/screens/boqEditor");
    const server = boqServer(start);
    wrap(<BoqEditor config={{ endpoint: "/projects/boq-items/", link: "boq", linkId: 1, parentField: "parent", versioned: true, canEdit: true,
      boq: { id: 1, projectId: 9, projectName: "Пат Чаир" } }} />);
    return server;
  }

  it("rapid entry: S makes a section, its items follow one another with Enter, numbered and focused on the description", async () => {
    const { calls } = await editor([]);
    expect(await screen.findByText("Предмерот е празен")).toBeInTheDocument();
    expect(await screen.findByText("Предмер за работите за Пат Чаир")).toBeInTheDocument();
    expect(screen.getByText("Пат Чаир · Фаза 1")).toBeInTheDocument();

    await userEvent.keyboard("s");
    const number = screen.getByLabelText("Број") as HTMLInputElement;
    expect(number.value).toBe("1");
    expect(number).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("Земјени работи{Enter}");
    await screen.findByText("Земјени работи");
    expect(posts(calls)[0]).toMatchObject({ boq: 1, row_type: "SECTION", number: "1", title: "Земјени работи" });

    await userEvent.click(screen.getByRole("button", { name: /Ставка во 1/ }));
    expect((screen.getByLabelText("Број") as HTMLInputElement).value).toBe("1.1");
    expect(screen.getByLabelText("Опис / Назив")).toHaveFocus();
    await userEvent.keyboard("Машински ископ");
    await userEvent.tab();
    await userEvent.keyboard("м3");
    await userEvent.tab();
    await userEvent.keyboard("100");
    await userEvent.tab();
    await userEvent.keyboard("250");
    await userEvent.keyboard("{Enter}");
    // saved, and the next item of the section is open at once
    await waitFor(() => expect((screen.getByLabelText("Број") as HTMLInputElement).value).toBe("1.2"));
    expect(screen.getByLabelText("Опис / Назив")).toHaveFocus();
    expect(posts(calls)[1]).toMatchObject({ row_type: "ITEM", number: "1.1", title: "Машински ископ", unit: "м3", quantity: "100",
      unit_price: "250", parent: 100 });
    expect(screen.getByText("Машински ископ")).toBeInTheDocument();
    expect(screen.getByText(/Вкупно:/).closest(".boq-total")).toHaveTextContent("25.000,00");

    // a row without its description is not saved, the field is marked
    await userEvent.keyboard("{Enter}");
    expect(screen.getByLabelText("Опис / Назив")).toHaveAttribute("aria-invalid", "true");
    expect(posts(calls)).toHaveLength(2);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByLabelText("Опис / Назив")).not.toBeInTheDocument();
  });

  it("a section is edited with its description; deleting it deletes its items; a click on a row ticks it", async () => {
    const { calls } = await editor([
      { id: 1, row_type: "SECTION", number: "1", title: "Земјени работи", description: "", parent: null, version: 1 },
      { id: 2, row_type: "ITEM", number: "1.1", title: "Ископ", unit: "м3", quantity: "10.00", unit_price: "5.00", parent: 1, version: 1 },
      { id: 3, row_type: "SECTION", number: "2", title: "Бетон", description: "", parent: null, version: 1 },
      { id: 4, row_type: "ITEM", number: "2.1", title: "Плоча", unit: "м2", quantity: null, unit_price: null, parent: 3, version: 1 },
    ]);
    await screen.findByText("Ископ");
    const sectionRow = screen.getByText("Земјени работи").closest("tr")!;
    await userEvent.click(within(sectionRow).getByRole("button", { name: "Уреди" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(/Опис/), "Ископи и насипи");
    await userEvent.click(within(dialog).getByRole("button", { name: "Зачувај" }));
    expect(await screen.findByText("Ископи и насипи")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ number: "1", title: "Земјени работи", description: "Ископи и насипи" });

    await userEvent.click(screen.getByText("Плоча"));
    expect(screen.getByLabelText("Избери 2.1")).toBeChecked();
    await userEvent.click(within(screen.getByText("Бетон").closest("tr")!).getByRole("button", { name: "Избриши" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Избриши" }));
    await waitFor(() => expect(screen.queryByText("Бетон")).not.toBeInTheDocument());
    expect(calls.find((c) => c.url.includes("bulk"))?.body).toMatchObject({ action: "delete", ids: [3, 4] });
  });

  it("a project's Предмер has its own tab; Details no longer shows it", async () => {
    const { ResourceDetail } = await import("@/screens/ResourceDetail");
    const PROJECT = meta("master_data.projects", "/api/v1/projects/projects/", [fld("name", "string")]);
    boqServer([{ id: 1, row_type: "SECTION", number: "1", title: "Земјени работи", description: "", parent: null, version: 1 }]);
    const fetchMock = vi.mocked(globalThis.fetch);
    const inner = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/v1/projects/projects/9/overview/")) return json({ project_value: "0", value_source: "", executed_total: "0",
        invoiced_total: "0", unforeseen_total: "0", engineers_active: 0, over: [], under: [] });
      if (url.startsWith("/api/v1/projects/projects/9/boq/")) return json({ boq: { id: 1 }, rows: [], total: "0" });
      if (url.startsWith("/api/v1/projects/projects/9/")) return json({ id: 9, version: 1, name: "Пат Чаир", _label: "Пат Чаир" });
      if (url.startsWith("/api/v1/records/")) return json([]);
      return inner(input, init);
    });
    wrap(<ResourceDetail meta={PROJECT} id="9" />);
    const tab = await screen.findByRole("tab", { name: "Предмер" });
    expect(screen.queryByText("Предмер за работите за Пат Чаир")).not.toBeInTheDocument();
    expect(screen.queryByText("Земјени работи")).not.toBeInTheDocument();
    await userEvent.click(tab);
    expect(await screen.findByText("Земјени работи")).toBeInTheDocument();
    expect(screen.getByText("Предмер за работите за Пат Чаир")).toBeInTheDocument();
  });

  it("imports an .xlsx into the project's BOQ", async () => {
    const { calls } = await editor([]);
    await userEvent.click(await screen.findByRole("button", { name: "Увези Excel" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Увези" })).toBeDisabled();
    await userEvent.upload(within(dialog).getByLabelText("Excel фајл"), new File(["x"], "predmer.xlsx"));
    await userEvent.click(within(dialog).getByLabelText("Избриши ги постоечките ставки пред увоз"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Увези" }));
    expect(await screen.findByText("Успешно увезени 3 редови од Excel.")).toBeInTheDocument();
    expect(calls.find((c) => c.url.includes("/import-boq/"))?.body).toEqual({ file: 55, replace: true });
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

describe("date field", () => {
  it("picks a date on the calendar, and typing still works", async () => {
    const { DateInput } = await import("@/components/inputs");
    const changed = vi.fn();
    wrap(<DateInput id="d" aria-label="Датум" value="2026-12-09" onChange={changed} />);
    const field = screen.getByLabelText("Датум");
    await userEvent.click(field);
    const cal = await screen.findByRole("dialog", { name: "Избери датум" });
    expect(cal).toHaveTextContent("декември");
    await userEvent.click(screen.getByRole("button", { name: "15.12.2026" }));
    expect(changed).toHaveBeenLastCalledWith("2026-12-15");
    expect(field).toHaveValue("15.12.2026");
    expect(screen.queryByRole("dialog", { name: "Избери датум" })).not.toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "01022027");
    expect(changed).toHaveBeenLastCalledWith("2027-02-01");
  });

  it("is driven by the keyboard: ↓ opens on the chosen day, arrows and Page Down move, Enter picks", async () => {
    const { DateInput } = await import("@/components/inputs");
    const changed = vi.fn();
    wrap(<DateInput id="d" aria-label="Датум" value="2026-12-09" onChange={changed} />);
    screen.getByLabelText("Датум").focus();
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => expect(screen.getByRole("button", { name: "09.12.2026" })).toHaveFocus());
    await userEvent.keyboard("{ArrowRight}{ArrowDown}{PageDown}");
    expect(screen.getByRole("button", { name: "17.01.2027" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(changed).toHaveBeenLastCalledWith("2027-01-17");
    expect(screen.getByLabelText("Датум")).toHaveFocus();
  });

  it("in a dialog, Esc closes the calendar but not the dialog", async () => {
    const { DateInput } = await import("@/components/inputs");
    const { Modal } = await import("@/components/ui");
    const closed = vi.fn();
    wrap(<Modal title="Нов заем" onClose={closed}><DateInput id="d" aria-label="Датум" value="" onChange={vi.fn()} /></Modal>);
    await userEvent.click(screen.getByRole("button", { name: "Избери датум" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Избери датум" })).toBeInTheDocument());
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Избери датум" })).not.toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
  });
});

describe("retired choices", () => {
  const METHOD = fld("method", "choice", { choices: [{ value: "BANK", label: "Банка" },
    { value: "COMPENSATION", label: "Компензација", retired: true }, { value: "OTHER", label: "Друго" }] });
  const RECEIPTS = meta("finance.receipts", "/api/v1/receivables/receipts/", [METHOD]);
  const options = () => Array.from((screen.getByLabelText("method") as HTMLSelectElement).options).map((o) => o.value);

  it("are not offered for a new record", () => {
    routes({});
    wrap(<ResourceForm meta={RECEIPTS} onSaved={() => undefined} />);
    expect(options()).toEqual(["", "BANK", "OTHER"]);
  });

  it("stay on a record that already has them", () => {
    routes({});
    wrap(<ResourceForm meta={RECEIPTS} defaults={{ method: "COMPENSATION" }} onSaved={() => undefined} />);
    expect(options()).toContain("COMPENSATION");
  });
});
