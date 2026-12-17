/** Form behaviours of every module, by the server's resource key (see behaviour.ts). */
import { ASSET_FORMS } from "./assets";
import type { FormBehaviour } from "./behaviour";
import { FINANCE_FORMS } from "./finance";
import { FLEET_FORMS } from "./fleet";
import { HR_FORMS } from "./hr";
import { LEDGER_FILTERS, withFilters } from "./ledger";
import { MASTER_FORMS } from "./masters";
import { OPERATIONS_FORMS } from "./operations";
import { PROCUREMENT_FORMS } from "./procurement";
import { PROJECT_FORMS } from "./projects";

const forms: Record<string, FormBehaviour | undefined> = {
  ...FLEET_FORMS,
  ...HR_FORMS,
  ...PROCUREMENT_FORMS,
  ...OPERATIONS_FORMS,
  ...FINANCE_FORMS,
  ...MASTER_FORMS,
  ...PROJECT_FORMS,
  ...ASSET_FORMS,
};
for (const [key, map] of Object.entries(LEDGER_FILTERS)) forms[key] = withFilters(forms[key], map);

export const FORM_BEHAVIOURS = forms;
