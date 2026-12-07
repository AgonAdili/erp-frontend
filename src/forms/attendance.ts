/** Attendance rows of the day sheet and the monthly grid (reference attendance_bulk / attendance_monthly scripts). */
import { num } from "@/lib/format";

export interface Schedule { default_check_in: string; default_check_out: string; meal_included: boolean; meal_price: string }

/** One attendance row after a change, as the reference forms behave: absent clears the times and the meal and
 * opens the reason; the disciplinary step only for an unannounced absence; the meal follows the times (the
 * employee's meal price when there is attendance, 0 when there is none). */
export function attendanceRow<T extends { check_in: string | null; check_out: string | null; is_missing: boolean;
  missing_reason: string; meal_amount: string | null; disciplinary_action?: string }>(row: T, patch: Partial<T>, s?: Schedule): T {
  const next = { ...row, ...patch };
  if ("is_missing" in patch) {
    if (next.is_missing) Object.assign(next, { check_in: null, check_out: null, meal_amount: "0.00" });
    else Object.assign(next, { missing_reason: "", disciplinary_action: "" });
  }
  if ("missing_reason" in patch && next.missing_reason !== "UNANNOUNCED") next.disciplinary_action = "";
  if ("check_in" in patch || "check_out" in patch) {
    const present = Boolean(next.check_in || next.check_out);
    if (!present) next.meal_amount = "0.00";
    else if (s?.meal_included && num(s.meal_price) > 0 && !num(next.meal_amount)) next.meal_amount = num(s.meal_price).toFixed(2);
  }
  return next;
}

