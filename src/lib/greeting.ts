import { tr } from "@/i18n";

export type DayPart = "morning" | "day" | "evening";

/** The part of the day by the device's clock: morning until 11:00, day until 18:00, then evening. */
export function dayPart(now = new Date()): DayPart {
  const h = now.getHours();
  return h < 11 ? "morning" : h < 18 ? "day" : "evening";
}

/** "Good morning / day / evening" by the device's clock (the board greeting and the sign-in page). */
export function greeting(now = new Date()): string {
  return { morning: tr("Добро утро"), day: tr("Добар ден"), evening: tr("Добра вечер") }[dayPart(now)];
}
