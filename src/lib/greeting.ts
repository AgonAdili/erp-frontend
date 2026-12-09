import { tr } from "@/i18n";

/** "Good morning / day / evening" by the device's clock (the board greeting and the sign-in page). */
export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 11 ? tr("Добро утро") : h < 18 ? tr("Добар ден") : tr("Добра вечер");
}
