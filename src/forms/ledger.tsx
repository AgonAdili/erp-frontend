/** What the reference forms offered in their pickers (accounting, invoices, stock, documents): journal lines
 * post to active posting accounts; a supplier invoice to expense or asset accounts; a customer invoice to
 * revenue accounts; stock lines take active items; documents are given to active users. Fixed assets, their
 * depreciation groups and classes take posting accounts only: a summary account (029) cannot be posted to. */
import type { Query } from "@/api/client";

import type { FormBehaviour } from "./behaviour";

const POSTING: Query = { is_active: true, is_posting_account: true };
const EXPENSE: Query = { ...POSTING, account_type__in: "EXPENSE,ASSET" };
const REVENUE: Query = { ...POSTING, account_type: "REVENUE" };

const picks = (map: Record<string, Query>): FormBehaviour => ({ filters: (name) => map[name] });

/** Merge picker filters into a behaviour another module already defines. */
export function withFilters(base: FormBehaviour | undefined, map: Record<string, Query>): FormBehaviour {
  if (!base) return picks(map);
  return { ...base, filters: (name, v, ctx) => ({ ...map[name], ...base.filters?.(name, v, ctx) }) };
}

export const LEDGER_FILTERS: Record<string, Record<string, Query>> = {
  "accounting.journal_entries": { "lines.account": POSTING },
  "payables.invoices": { expense_account: EXPENSE, "lines.account": EXPENSE },
  "procurement.invoices": { expense_account: EXPENSE, "lines.account": EXPENSE },
  "receivables.invoices": { revenue_account: REVENUE, "lines.account": REVENUE },
  "inventory.document_lines": { item: { is_active: true } },
  "accounting.fixed_assets": { depreciation_expense_account: POSTING, accumulated_depreciation_account: POSTING },
  "assets.depreciation_groups": { depreciation_expense_account: POSTING, accumulated_depreciation_account: POSTING },
  "assets.classes": { asset_account: POSTING },
  "dms.documents": { responsible: { is_active: true } },
  "dms.document_center": { responsible: { is_active: true } },
};
