import { useCallback, useState } from "react";
import { DEFAULT_BUDGET, DEFAULT_MONTHS, validBudget, validMonths, parseAmount } from "@/lib/holiday-discovery";

// Budget and tenure follow the visitor from the home page to /holidays within
// this tab only. They stay out of the address bar, so they never appear in a
// shared link, a page-view record or an indexable filter page.
const KEY = "sk_holiday_plan";

function stored() {
  try {
    const [b, m] = (sessionStorage.getItem(KEY) ?? "").split("-").map(Number);
    if (validBudget(b) && validMonths(m)) return { raw: String(b), months: m as number };
  } catch { /* storage unavailable */ }
  return { raw: String(DEFAULT_BUDGET), months: DEFAULT_MONTHS as number };
}

export function useHolidayPlan() {
  const [plan, setPlan] = useState(stored);
  const update = useCallback((next: { raw?: string; months?: number }) => setPlan(prev => {
    const value = { ...prev, ...next };
    try {
      if (validBudget(parseAmount(value.raw))) sessionStorage.setItem(KEY, value.raw + "-" + value.months);
    } catch { /* storage unavailable */ }
    return value;
  }), []);
  return { raw: plan.raw, months: plan.months, budget: parseAmount(plan.raw), update };
}
