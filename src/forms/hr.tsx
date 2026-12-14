/** HR forms as the reference app fills them in: payroll calculated from attendance as soon as employee and month
 * are chosen with a live breakdown of the total, employee sections by licence / meal / bank / salary type, weekly
 * hours by employment type, cash part of the salary, loan and bailiff instalments, the disciplinary ladder,
 * attendance missing-day and meal rules, work experience at the current company. */
import { formatMoney, formatNumber, todayISO } from "@/lib/format";
import { tr } from "@/i18n";

import { blank, changedAny, dec, idOf, n, type FormBehaviour, type FormContext, type Hint, type Values } from "./behaviour";
import { Breakdown, FigureGrid, mkd } from "./panels";

const dateOrder = (start: string, end: string, text: string) => (v: Values): Record<string, Hint | undefined> =>
  (v[start] && v[end] && String(v[end]) < String(v[start]) ? { [end]: { tone: "danger", block: true, text } } : {});

/** Decimal hours as "8ч 30м" (reference payroll form). */
export function hoursMinutes(h: unknown): string {
  const total = Math.round(n(h) * 60);
  return `${Math.floor(total / 60)}${tr("ч")} ${total % 60}${tr("м")}`;
}

// ---------- payroll ----------

const PAY_FIGURES = ["base_salary", "overtime_pay", "meal_expenses", "late_deduction_pay", "loan_deductions",
  "bailiff_deductions", "total_salary", "amount_paid_in_cash"];
const ATTENDANCE_FIGURES = ["total_days_worked", "total_hours_worked", "overtime_hours", "approved_overtime_hours",
  "overtime_weekday", "overtime_sunday", "overtime_holiday", "late_hours"];

interface Preview extends Record<string, unknown> {
  bailiff_details: { bailiff_name: string; case_name: string; case_number: string; institution_name: string; monthly_installment: string }[];
  advance: string;
}

function payrollTotal(v: Values): Values {
  const total = n(v.base_salary) + n(v.overtime_pay) + n(v.bonuses) + n(v.meal_expenses) + n(v.travel_expenses)
    - n(v.late_deduction_pay)
    - n(v.deductions) - n(v.loan_deductions) - n(v.bailiff_deductions);
  return { total_salary: dec(total), amount_paid_in_cash: dec(Math.max(0, total - n(v.amount_paid_via_bank))) };
}

const payroll: FormBehaviour = {
  sections: [
    { title: tr("Вработен и период"), fields: ["employee", "year", "month", "legal_entity"] },
    { title: tr("Пресметка"), fields: ["base_salary", "overtime_pay", "meal_expenses", "bonuses", "travel_expenses", "deductions",
      "late_deduction_pay", "loan_deductions", "bailiff_deductions", "total_salary"] },
    { title: tr("Исплата"), fields: ["amount_paid_via_bank", "amount_paid_in_cash", "notes"] },
  ],
  // employee and period on one row: the name gets half, year and month a quarter each
  widths: { employee: "w-6", year: "w-3", month: "w-3" },
  defaults: () => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  },
  show: [...PAY_FIGURES, ...ATTENDANCE_FIGURES],
  hidden: (name) => ATTENDANCE_FIGURES.includes(name) || name === "notification_dismissed",
  lookups: [{
    name: "preview",
    // calculation from attendance when employee, year and month are chosen (a new payroll, or the period changed)
    url: (v, ctx) => (idOf(v.employee) && n(v.year) && n(v.month) && (ctx.creating || changedPeriod(v, ctx))
      ? "/hr/payroll/preview/" : null),
    query: (v) => ({ employee: idOf(v.employee), year: n(v.year), month: n(v.month) }),
    apply: (data, _v, ctx) => {
      const p = data as Preview;
      const out: Values = {};
      for (const f of [...PAY_FIGURES, ...ATTENDANCE_FIGURES, "amount_paid_via_bank"]) if (f in p) out[f] = p[f];
      // only amounts the calculation found (a 0.00 left in the input would be typed after)
      for (const f of ["bonuses", "deductions"]) if (!ctx.touched.has(f) && n(p[f]) !== 0) out[f] = p[f];
      // the employee's unpaid tolls and other costs of the month, unless typed (another month's amount is replaced)
      if (!ctx.touched.has("travel_expenses") && "travel_expenses" in p) out.travel_expenses = p.travel_expenses;
      return out;
    },
  }],
  derive: (v, changed) => (changed.length === 0 || changedAny(changed, "bonuses", "deductions", "travel_expenses", "amount_paid_via_bank",
    "base_salary", "overtime_pay", "meal_expenses", "loan_deductions", "bailiff_deductions", "late_deduction_pay")
    ? payrollTotal(v) : undefined),
  hints: (v) => (n(v.amount_paid_via_bank) > n(v.total_salary) && n(v.total_salary) >= 0
    ? { amount_paid_via_bank: { tone: "warning", text: tr("Преку банка е повеќе од вкупната плата; разликата ({0}) се води како аванс.",
      formatMoney(n(v.amount_paid_via_bank) - n(v.total_salary))) } }
    : {}),
  help: {
    bonuses: tr("Додавање бонуси ја зголемува вкупната плата."),
    travel_expenses: tr("Неплатените патарини и други трошоци на вработениот за месецот; се враќаат со платата (во готово), без данок. При исплата трошоците се означуваат како платени."),
    deductions: tr("Додавање одбитоци ја намалува вкупната плата."),
    loan_deductions: tr("Ратите за заем автоматски се одбиваат."),
    total_salary: tr("Вкупно = Основна + Прекувремена + Оброк + Бонуси + Патарини и трошоци − Одбитоци − Доцнење − Заеми − Извршувања"),
  },
  panels: [
    {
      after: tr("Вработен и период"),
      render: (v) => (v.total_days_worked === null || v.total_days_worked === undefined ? null : (
        // 4 + 4: the month at a glance, then the overtime by kind (approved, working day, Sunday, holiday)
        <FigureGrid rows={[
          { items: [
            [tr("Работни денови"), `${formatNumber(v.total_days_worked)} ${tr("денови")}`, undefined, !n(v.total_days_worked)],
            [tr("Вкупно часови"), hoursMinutes(v.total_hours_worked), undefined, !n(v.total_hours_worked)],
            [tr("Прекувремено"), hoursMinutes(v.overtime_hours), undefined, !n(v.overtime_hours)],
            [tr("Доцнење"), hoursMinutes(v.late_hours), n(v.late_hours) > 0 ? "danger" : undefined, !n(v.late_hours)],
          ] },
          { caption: tr("Прекувремено по вид"), items: [
            [tr("Одобрено"), hoursMinutes(v.approved_overtime_hours), undefined, !n(v.approved_overtime_hours)],
            [tr("Работен ден"), hoursMinutes(v.overtime_weekday), undefined, !n(v.overtime_weekday)],
            [tr("Недела"), hoursMinutes(v.overtime_sunday), undefined, !n(v.overtime_sunday)],
            [tr("Празник"), hoursMinutes(v.overtime_holiday), undefined, !n(v.overtime_holiday)],
          ] },
        ]} />
      )),
    },
    {
      after: tr("Пресметка"),
      render: (v, ctx) => (
        <>
          <Breakdown total={n(v.total_salary)} parts={[
            [tr("Основна"), n(v.base_salary)], [tr("Прекувремена"), n(v.overtime_pay)], [tr("Оброк"), n(v.meal_expenses)],
            [tr("Бонус"), n(v.bonuses)], [tr("Патарини и трошоци"), n(v.travel_expenses)], [tr("Одбиток"), -n(v.deductions)], [tr("Доцнење"), -n(v.late_deduction_pay)],
            [tr("Заем"), -n(v.loan_deductions)], [tr("Извршител"), -n(v.bailiff_deductions)],
          ]} />
          <BailiffList preview={ctx.data.preview as Preview | undefined} />
        </>
      ),
    },
  ],
};

function changedPeriod(v: Values, ctx: FormContext): boolean {
  const r = ctx.row;
  return Boolean(r) && (idOf(v.employee) !== idOf(r!.employee) || n(v.year) !== n(r!.year) || n(v.month) !== n(r!.month));
}

function BailiffList({ preview }: { preview?: Preview }) {
  if (!preview?.bailiff_details?.length) return null;
  return (
    <ul className="small tone-danger" style={{ margin: 0, paddingLeft: "1.1em" }}>
      {preview.bailiff_details.map((b, i) => (
        <li key={i}>
          <strong>{b.bailiff_name}</strong> · {b.case_name} · {tr("Бр.")} {b.case_number} · {b.institution_name}
          {" — "}−{mkd(n(b.monthly_installment))}
        </li>
      ))}
    </ul>
  );
}

// ---------- employee ----------

const LICENCE = ["license_number", "license_expiry_date", "license_categories", "license_document"];
/** What each licence category covers (E = with a trailer), shown as the option's tooltip. */
const LICENCE_CATEGORIES = {
  AM: { hint: tr("Мопеди") },
  A1: { hint: tr("Лесни мотоцикли (до 125 cm³)") },
  A2: { hint: tr("Мотоцикли до 35 kW") },
  A: { hint: tr("Мотоцикли") },
  B1: { hint: tr("Четирицикли") },
  B: { hint: tr("Патнички возила") },
  BE: { hint: tr("Патнички возила со приколка") },
  C1: { hint: tr("Лесни товарни возила (3,5–7,5 t)") },
  C1E: { hint: tr("Лесни товарни возила со приколка") },
  C: { hint: tr("Товарни возила") },
  CE: { hint: tr("Товарни возила со приколка") },
  D1: { hint: tr("Мали автобуси (до 16 седишта)") },
  D1E: { hint: tr("Мали автобуси со приколка") },
  D: { hint: tr("Автобуси") },
  DE: { hint: tr("Автобуси со приколка") },
  F: { hint: tr("Трактори") },
};
const BANK = ["salary_paid_via_bank", "daily_salary_paid_via_bank", "bank", "bank_account_number"];
const MONTHLY = ["net_salary", "salary_paid_via_bank", "monthly_cash"];
const DAILY = ["daily_net_salary", "daily_salary_paid_via_bank", "daily_cash"];
const HOURS_BY_TYPE: Record<string, string> = {
  REGULAR_FIXED: "40.00", REGULAR_INDEFINITE: "40.00", REGULAR_FIXED_45: "45.00", REGULAR_INDEFINITE_45: "45.00",
  REGULAR_FIXED_54: "54.00", REGULAR_INDEFINITE_54: "54.00",
};

const employee: FormBehaviour = {
  sections: [
    { title: tr("Лични податоци"), fields: ["name", "surname", "birth_date", "personal_id", "phone_number", "email",
      "address", "municipality_ref", "municipality", "municipality_code", "photo", "has_drivers_license"] },
    { title: tr("Возачка дозвола"), fields: LICENCE },
    { title: tr("Податоци за вработувањето"), fields: ["legal_entity", "department", "position", "hiring_date",
      "leaving_date", "employment_contract_number", "employment_type", "working_hours_per_week", "status", "is_registered"] },
    { title: tr("Податоци за платата"), fields: ["salary_type", "net_salary", "salary_paid_via_bank", "monthly_cash",
      "daily_net_salary", "daily_salary_paid_via_bank", "daily_cash", "meal_included", "meal_price", "bank", "bank_account_number"] },
  ],
  avatar: { field: "photo", name: (v) => `${v.name ?? ""} ${v.surname ?? ""}`.trim() },
  options: { license_categories: LICENCE_CATEGORIES },
  // the instruction is part of the label (no help line under the options)
  labels: { license_categories: tr("Категории (Сите категории кои ги има вработениот)") },
  help: { license_categories: "" },
  // the categories (two rows) and the licence document share a row
  widths: { license_categories: "w-6", license_document: "w-6" },
  show: ["working_hours_per_week"],
  virtual: [
    { name: "monthly_cash", label: tr("Плата во готово"), suffix: "MKD", compute: (v) => n(v.net_salary) - n(v.salary_paid_via_bank) },
    { name: "daily_cash", label: tr("Дневница во готово"), suffix: "MKD", compute: (v) => n(v.daily_net_salary) - n(v.daily_salary_paid_via_bank) },
  ],
  derive: (v, changed) => {
    const out: Values = {};
    if (changed.length === 0 || changed.includes("employment_type")) {
      const t = String(v.employment_type ?? "");
      if (HOURS_BY_TYPE[t]) out.working_hours_per_week = HOURS_BY_TYPE[t];
      else if (t === "PART_TIME" && (blank(v.working_hours_per_week) || n(v.working_hours_per_week) === 40)) out.working_hours_per_week = "20.00";
    }
    // not registered: nothing is paid through the bank
    if (changed.includes("is_registered") && !v.is_registered) {
      Object.assign(out, { salary_paid_via_bank: "0", daily_salary_paid_via_bank: "0", bank: "", bank_account_number: "" });
    }
    return out;
  },
  hidden: (name, v) => {
    if (LICENCE.includes(name)) return !v.has_drivers_license;
    if (BANK.includes(name) && !v.is_registered) return true;
    if (v.salary_type === "DAILY") return MONTHLY.includes(name);
    return DAILY.includes(name);
  },
  // the meal price is always shown; it can be entered only while a meal is included
  disabled: (name, v) => name === "meal_price" && !v.meal_included,
  hints: (v) => {
    const out: Record<string, Hint | undefined> = {};
    if (n(v.salary_paid_via_bank) > n(v.net_salary) && n(v.net_salary) > 0) {
      out.salary_paid_via_bank = { tone: "warning", text: tr("Износот преку банка е поголем од нето платата.") };
    }
    if (n(v.daily_salary_paid_via_bank) > n(v.daily_net_salary) && n(v.daily_net_salary) > 0) {
      out.daily_salary_paid_via_bank = { tone: "warning", text: tr("Износот преку банка е поголем од дневната нето плата.") };
    }
    return { ...out, ...dateOrder("hiring_date", "leaving_date", tr("Датумот на заминување е пред датумот на вработување."))(v) };
  },
};

// ---------- loans and bailiffs ----------

function instalment(amount: string) {
  return (v: Values) => {
    const months = Math.max(1, Math.trunc(n(v.repayment_months)) || 1);
    return { monthly_installment: dec(n(v[amount]) > 0 ? n(v[amount]) / months : 0) };
  };
}

const loan: FormBehaviour = {
  sections: [
    { title: tr("Заем / аванс"), fields: ["employee", "loan_amount", "repayment_months", "legal_entity"] },
    { title: tr("Автоматско пресметување"), fields: ["monthly_installment", "issue_date", "start_deduction_date", "notes"] },
  ],
  // 3 × 2: who and how much, then the instalment and its dates; notes below across the width
  widths: { employee: "w-4", loan_amount: "w-4", repayment_months: "w-4", monthly_installment: "w-4", issue_date: "w-4",
    start_deduction_date: "w-4" },
  defaults: () => ({ issue_date: todayISO() }),
  show: ["monthly_installment"],
  derive: instalment("loan_amount"),
  disabled: (name) => name === "monthly_installment",
};

const bailiff: FormBehaviour = {
  sections: [
    { title: tr("Предмет за извршување"), fields: ["employee", "case_name", "case_number", "bailiff_partner", "bailiff_name",
      "institution_name", "total_amount", "repayment_months", "legal_entity"] },
    { title: tr("Автоматско пресметување"), fields: ["monthly_installment", "start_date", "start_deduction_date", "notes"] },
  ],
  // the instalment and its two dates on one row
  widths: { monthly_installment: "w-4", start_date: "w-4", start_deduction_date: "w-4" },
  defaults: () => ({ start_date: todayISO() }),
  show: ["monthly_installment"],
  derive: instalment("total_amount"),
};

// ---------- disciplinary, work experience, attendance, leave, documents ----------

interface Available { actions: { value: string; label: string }[] }

const disciplinary: FormBehaviour = {
  sections: [
    { title: tr("Мерка"), fields: ["employee", "action_type", "date_issued", "issued_by", "reason", "legal_entity"] },
    { title: tr("Детали за одбиток од плата"), fields: ["deduction_amount", "deduction_months"] },
    { title: tr("Детали за раскинување на договорот"), fields: ["termination_effective_date"] },
    { title: tr("Белешки"), fields: ["notes"] },
  ],
  defaults: () => ({ date_issued: todayISO() }),
  lookups: [{
    name: "available",
    // only the next steps of the escalation ladder can be chosen for a new measure
    url: (v, ctx) => (ctx.creating && idOf(v.employee) ? "/hr/disciplinary-actions/available/" : null),
    query: (v) => ({ employee: idOf(v.employee) }),
    apply: (data, v) => {
      const allowed = (data as Available).actions.map((a) => a.value);
      return v.action_type && !allowed.includes(String(v.action_type)) ? { action_type: null } : undefined;
    },
  }],
  choices: (name, _v, ctx) => (name === "action_type" && ctx.data.available
    ? (ctx.data.available as Available).actions : undefined),
  hidden: (name, v) => {
    if (name === "deduction_amount" || name === "deduction_months") return v.action_type !== "SALARY_DEDUCTION";
    if (name === "termination_effective_date") return v.action_type !== "CONTRACT_TERMINATION";
    return false;
  },
  required: (name, v) => (v.action_type === "SALARY_DEDUCTION" && (name === "deduction_amount" || name === "deduction_months"))
    || (v.action_type === "CONTRACT_TERMINATION" && name === "termination_effective_date"),
};

const workExperience: FormBehaviour = {
  // 3 × 2: whose, where and as what; from – to and whether still there; the description across the width
  sections: [{ title: tr("Работно искуство"), fields: ["employee", "company_name", "job_position", "start_date", "end_date",
    "is_current_company", "description"] }],
  widths: { employee: "w-4", company_name: "w-4", job_position: "w-4", start_date: "w-4", end_date: "w-4",
    is_current_company: "w-4", description: "w-12" },
  // the server's help for these only repeats the label; the end date's is said shorter
  help: { company_name: "", job_position: "", start_date: "", end_date: tr("Празно ако сè уште работи таму.") },
  derive: (v, changed) => (changed.includes("is_current_company") && v.is_current_company ? { end_date: null } : undefined),
  disabled: (name, v) => name === "end_date" && Boolean(v.is_current_company),
  hints: dateOrder("start_date", "end_date", tr("Датумот на крај е пред датумот на почеток.")),
};

interface EmployeeRow { meal_included?: boolean; meal_price?: string }

const attendance: FormBehaviour = {
  // 3 × 2: who, when and where, then the times and the meal they earn; the absence below (its reason beside the switch)
  sections: [
    { title: tr("Евиденција"), fields: ["employee", "work_date", "project", "check_in", "check_out", "meal_amount", "legal_entity"] },
    { title: tr("Отсуство"), fields: ["is_missing", "missing_reason"] },
  ],
  widths: { employee: "w-4", work_date: "w-4", project: "w-4", check_in: "w-4", check_out: "w-4", meal_amount: "w-4",
    is_missing: "w-4", missing_reason: "w-8" },
  help: { project: "" },
  defaults: () => ({ work_date: todayISO() }),
  lookups: [{ name: "employee", url: (v) => (idOf(v.employee) ? `/people/employees/${idOf(v.employee)}/` : null) }],
  derive: (v, changed, ctx) => {
    if (changed.includes("is_missing") && v.is_missing) return { check_in: null, check_out: null, meal_amount: "0.00" };
    if (changed.includes("is_missing") && !v.is_missing) return { missing_reason: null };
    if (changedAny(changed, "check_in", "check_out", "employee")) {
      const e = ctx.data.employee as EmployeeRow | undefined;
      const present = Boolean(v.check_in || v.check_out);
      if (!present) return { meal_amount: "0.00" };
      if (e?.meal_included && n(e.meal_price) > 0 && blank(v.meal_amount)) return { meal_amount: dec(n(e.meal_price)) };
    }
    return undefined;
  },
  // the leave request a day came from is set by the leave itself (shown on the record), not chosen here
  hidden: (name, v) => (name === "missing_reason" ? !v.is_missing : name === "leave"),
  disabled: (name, v) => (name === "check_in" || name === "check_out") && Boolean(v.is_missing),
  required: (name, v) => (v.is_missing ? name === "missing_reason" : name === "check_in" || name === "check_out"),
};

const leave: FormBehaviour = {
  // who and what kind of leave, then from – to and the working days it covers; the reason across the width
  sections: [
    { title: tr("Отсуство"), fields: ["employee", "category", "start_date", "end_date", "working_days", "reason", "legal_entity"] },
  ],
  widths: { employee: "w-6", category: "w-6", start_date: "w-4", end_date: "w-4", working_days: "w-4", reason: "w-12" },
  hints: dateOrder("start_date", "end_date", tr("Датумот на крај е пред датумот на почеток.")),
  show: ["working_days"],
  // counted on the server as saving counts them (the employee's schedule, public holidays), as soon as both dates are in
  lookups: [{
    name: "workingDays",
    url: (v) => (v.start_date && v.end_date && String(v.end_date) >= String(v.start_date) ? "/hr/leaves/working-days/" : null),
    query: (v) => ({ employee: idOf(v.employee) || undefined, start_date: String(v.start_date), end_date: String(v.end_date) }),
    apply: (data) => ({ working_days: (data as { working_days: number }).working_days }),
  }],
  derive: (v, changed) => (changedAny(changed, "start_date", "end_date")
    && !(v.start_date && v.end_date && String(v.end_date) >= String(v.start_date)) ? { working_days: null } : undefined),
};

const employeeDocument: FormBehaviour = {
  // whose and what kind; its title with the dates it is valid; the file and the notes across the width
  sections: [{ title: tr("Документ"), fields: ["employee", "document_type", "title", "issue_date", "expiry_date", "file", "notes"] }],
  widths: { employee: "w-6", document_type: "w-6", title: "w-6", issue_date: "w-3", expiry_date: "w-3", file: "w-12", notes: "w-12" },
  hints: dateOrder("issue_date", "expiry_date", tr("Датумот на истек е пред датумот на издавање.")),
};

const holiday: FormBehaviour = {
  // the holiday and its date; who keeps it and how it applies; the description across the width
  sections: [{ title: tr("Празник"), fields: ["name", "date", "ethnicity", "is_recurring", "is_active", "description"] }],
  widths: { name: "w-8", date: "w-4", ethnicity: "w-4", is_recurring: "w-4", is_active: "w-4", description: "w-12" },
  // the server's help for these two only repeats the label
  help: { name: "", date: "" },
};

const rateSet: FormBehaviour = {
  // in halves like the employee: from when beside its description, the gazette it comes from across; the income tax
  // rate beside the allowance; the three amounts of the contribution base in one row
  sections: [
    { title: tr("Важење"), fields: ["effective_from", "label", "source"] },
    { title: tr("Данок на доход"), fields: ["income_tax_rate", "personal_allowance"] },
    { title: tr("Основица за придонеси"), fields: ["average_salary", "min_base", "max_base"] },
  ],
  widths: { effective_from: "w-6", label: "w-6", source: "w-12", income_tax_rate: "w-6", personal_allowance: "w-6",
    average_salary: "w-4", min_base: "w-4", max_base: "w-4" },
  help: { average_salary: tr("Просечна бруто плата во државата.") },
};

const employmentRecord: FormBehaviour = {
  // who and what changed; from – to with the contract; the job; the note across the width
  sections: [
    { title: tr("Промена"), fields: ["employee", "change_type", "start_date", "end_date", "contract_number", "legal_entity"] },
    { title: tr("Работно место"), fields: ["position", "department", "employment_type", "note"] },
  ],
  widths: { employee: "w-6", change_type: "w-6", start_date: "w-3", end_date: "w-3", contract_number: "w-6",
    position: "w-4", department: "w-4", employment_type: "w-4", note: "w-12" },
  hints: dateOrder("start_date", "end_date", tr("Датумот на крај е пред датумот на почеток.")),
};

// ---------- KPI: calculated from attendance, never typed in ----------

interface KpiPreview {
  expected_working_days: string; actual_working_days: string; attendance_percentage: string; missing_days: number;
  total_overtime_hours: string; approved_overtime_hours: string; total_late_hours: string; total_early_leave_hours: string;
}

const kpi: FormBehaviour = {
  // employee and month on one row; saving calculates and stores the month (again, if it was stored before)
  widths: { employee: "w-6", year: "w-3", month: "w-3" },
  defaults: () => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  },
  lookups: [{
    name: "kpi",
    url: (v) => (idOf(v.employee) && n(v.year) && n(v.month) ? "/hr/kpi/preview/" : null),
    query: (v) => ({ employee: idOf(v.employee), year: n(v.year), month: n(v.month) }),
  }],
  panels: [{
    // what saving will store, worked out live: 4 + 4 like the payroll's attendance
    render: (_v, ctx) => {
      const k = ctx.data.kpi as KpiPreview | undefined;
      if (!k) return null;
      const days = (x: unknown) => `${formatNumber(n(x), 0)} ${tr("денови")}`;
      return (
        <FigureGrid rows={[
          { items: [
            [tr("Очекувани денови"), days(k.expected_working_days), undefined, !n(k.expected_working_days)],
            [tr("Одработени денови"), days(k.actual_working_days), undefined, !n(k.actual_working_days)],
            [tr("Присуство"), `${formatNumber(n(k.attendance_percentage), 1)} %`, undefined, !n(k.attendance_percentage)],
            [tr("Денови отсуство"), days(k.missing_days), n(k.missing_days) > 0 ? "warning" : undefined, !n(k.missing_days)],
          ] },
          { caption: tr("Часови"), items: [
            [tr("Прекувремено"), hoursMinutes(k.total_overtime_hours), undefined, !n(k.total_overtime_hours)],
            [tr("Одобрено"), hoursMinutes(k.approved_overtime_hours), undefined, !n(k.approved_overtime_hours)],
            [tr("Доцнење"), hoursMinutes(k.total_late_hours), n(k.total_late_hours) > 0 ? "danger" : undefined, !n(k.total_late_hours)],
            [tr("Предвремено заминување"), hoursMinutes(k.total_early_leave_hours),
              n(k.total_early_leave_hours) > 0 ? "danger" : undefined, !n(k.total_early_leave_hours)],
          ] },
        ]} />
      );
    },
  }],
};

const contributionRate: FormBehaviour = {
  // which set, its code and place in the list; then the fund's name and its rate
  sections: [{ title: tr("Придонес"), fields: ["rate_set", "code", "sort_order", "name", "rate"] }],
  widths: { rate_set: "w-6", code: "w-3", sort_order: "w-3", name: "w-8", rate: "w-4" },
};

export const HR_FORMS: Record<string, FormBehaviour> = {
  "hr.payroll": payroll,
  "master_data.employees": employee,
  "hr.loans": loan,
  "hr.bailiffs": bailiff,
  "hr.disciplinary": disciplinary,
  "hr.work_experience": workExperience,
  "hr.attendance": attendance,
  "hr.leaves": leave,
  "hr.employee_documents": employeeDocument,
  "hr.holidays": holiday,
  "hr.rate_sets": rateSet,
  "people.employment_records": employmentRecord,
  "hr.kpi": kpi,
  "hr.contribution_rates": contributionRate,
};

