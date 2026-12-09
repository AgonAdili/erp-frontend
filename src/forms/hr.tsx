/** HR forms as the reference app fills them in: payroll calculated from attendance as soon as employee and month
 * are chosen with a live breakdown of the total, employee sections by licence / meal / bank / salary type, weekly
 * hours by employment type, cash part of the salary, loan and bailiff instalments, the disciplinary ladder,
 * attendance missing-day and meal rules, work experience at the current company. */
import { formatMoney, formatNumber, todayISO } from "@/lib/format";
import { tr } from "@/i18n";

import { blank, changedAny, dec, idOf, n, type FormBehaviour, type FormContext, type Hint, type Values } from "./behaviour";
import { Breakdown, Figures, mkd } from "./panels";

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
    ? { amount_paid_via_bank: { tone: "warning", text: tr(`Преку банка е повеќе од вкупната плата; разликата (${formatMoney(n(v.amount_paid_via_bank) - n(v.total_salary))}) се води како аванс.`) } }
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
        <Figures items={[
          [tr("Работни денови"), `${formatNumber(v.total_days_worked)} ${tr("денови")}`],
          [tr("Вкупно часови"), hoursMinutes(v.total_hours_worked)],
          [tr("Прекувремено"), hoursMinutes(v.overtime_hours)],
          [tr("Одобрено прекувремено"), hoursMinutes(v.approved_overtime_hours)],
          [tr("Прекувремено (работен ден)"), hoursMinutes(v.overtime_weekday)],
          [tr("Прекувремено (недела)"), hoursMinutes(v.overtime_sunday)],
          [tr("Прекувремено (празник)"), hoursMinutes(v.overtime_holiday)],
          [tr("Доцнење"), hoursMinutes(v.late_hours), n(v.late_hours) > 0 ? "danger" : undefined],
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
  derive: (v, changed) => (changed.includes("is_current_company") && v.is_current_company ? { end_date: null } : undefined),
  disabled: (name, v) => name === "end_date" && Boolean(v.is_current_company),
  hints: dateOrder("start_date", "end_date", tr("Датумот на крај е пред датумот на почеток.")),
};

interface EmployeeRow { meal_included?: boolean; meal_price?: string }

const attendance: FormBehaviour = {
  sections: [
    { title: tr("Евиденција"), fields: ["employee", "work_date", "check_in", "check_out", "project", "legal_entity"] },
    { title: tr("Отсуство"), fields: ["is_missing", "missing_reason"] },
    { title: tr("Оброк"), fields: ["meal_amount"] },
  ],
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
  hidden: (name, v) => (name === "missing_reason" ? !v.is_missing : false),
  disabled: (name, v) => (name === "check_in" || name === "check_out") && Boolean(v.is_missing),
  required: (name, v) => (v.is_missing ? name === "missing_reason" : name === "check_in" || name === "check_out"),
};

const leave: FormBehaviour = {
  hints: dateOrder("start_date", "end_date", tr("Датумот на крај е пред датумот на почеток.")),
  show: ["working_days"],
};

const employeeDocument: FormBehaviour = {
  hints: dateOrder("issue_date", "expiry_date", tr("Датумот на истек е пред датумот на издавање.")),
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
};

