import { describe, expect, it } from "vitest";
import { checkBudget } from "../src/guard/budget.js";

describe("guard/budget", () => {
  it("checks total against budget and handles null/missing budget", () => {
    expect(checkBudget(280, 300)).toEqual({
      within_budget: true,
      budget: 300,
      over_by: 0,
      high_value: false,
    });

    expect(checkBudget(300, 300).within_budget).toBe(true);

    expect(checkBudget(350, 300)).toEqual({
      within_budget: false,
      budget: 300,
      over_by: 50,
      high_value: false,
    });

    expect(checkBudget(900, null)).toEqual({
      within_budget: true,
      budget: null,
      over_by: 0,
      high_value: false,
    });
  });

  it("flags orders strictly above INR 2000 as high_value", () => {
    expect(checkBudget(2000, 5000).high_value).toBe(false);
    expect(checkBudget(2001, 5000).high_value).toBe(true);
  });
});
