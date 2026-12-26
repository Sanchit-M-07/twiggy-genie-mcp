import { HIGH_VALUE_THRESHOLD_INR } from "../shared/index.js";

export interface BudgetCheckResult {
  within_budget: boolean;
  budget: number | null;
  over_by: number;
  high_value: boolean;
}

// Single-function budget & high-value comparator (no fee engine here).
export function checkBudget(
  total: number,
  budget?: number | null,
): BudgetCheckResult {
  const normalizedBudget =
    typeof budget === "number" && Number.isFinite(budget) && budget > 0
      ? Math.floor(budget)
      : null;

  const within_budget = normalizedBudget === null ? true : total <= normalizedBudget;
  const over_by = within_budget || normalizedBudget === null ? 0 : total - normalizedBudget;
  const high_value = total > HIGH_VALUE_THRESHOLD_INR;

  return {
    within_budget,
    budget: normalizedBudget,
    over_by,
    high_value,
  };
}
