import { describe, expect, it } from "vitest";
import { budgetFit, liveLimits, usualSpend } from "@/lib/plan/budget-fit";

const RM = (n: number) => n * 100;
const HOUSING = 1;
const FOOD = 2;
const FUEL = 3;
const FUN = 4;
const GIFTS = 5;

describe("budgetFit", () => {
  const base = {
    income: RM(5400),
    goal: RM(800),
    buffer: RM(100),
    bills: [{ categoryId: HOUSING, amount: RM(1500) }, { categoryId: null, amount: RM(300) }],
  };

  it("takes bills off the pay once: a budget that holds a bill only asks for the part above it", () => {
    const fit = budgetFit({ ...base, budgets: [{ categoryId: HOUSING, name: "Housing", budget: RM(1700) }], usual: new Map() });
    expect(fit.bills).toBe(RM(1800));
    expect(fit.room).toBe(RM(5400 - 1800 - 800 - 100));
    expect(fit.rows[0]).toMatchObject({ billPart: RM(1500), everyday: RM(200), belowBills: false });
    expect(fit.budgeted).toBe(RM(200));
    expect(fit.state).toBe("fits");
  });

  it("counts what usually goes on unbudgeted categories against the room", () => {
    const fit = budgetFit({
      ...base,
      budgets: [{ categoryId: FOOD, name: "Food", budget: RM(1500) }],
      usual: new Map([[FOOD, RM(1200)], [GIFTS, RM(250)]]),
    });
    expect(fit.unbudgeted).toBe(RM(250));
    expect(fit.gap).toBe(RM(2700 - 1500 - 250));
  });

  it("says over, and by how much, when the budgets need more than the room", () => {
    const fit = budgetFit({
      ...base,
      budgets: [
        { categoryId: FOOD, name: "Food", budget: RM(1600) },
        { categoryId: FUEL, name: "Fuel", budget: RM(600) },
        { categoryId: FUN, name: "Fun", budget: RM(800) },
      ],
      usual: new Map([[FOOD, RM(1000)], [FUEL, RM(550)], [FUN, RM(700)]]),
    });
    // room 2700, budgets 3000
    expect(fit.state).toBe("over");
    expect(fit.gap).toBe(-RM(300));
  });

  it("trims the most padded budget towards its usual first", () => {
    const fit = budgetFit({
      ...base,
      budgets: [
        { categoryId: FOOD, name: "Food", budget: RM(1600) },
        { categoryId: FUEL, name: "Fuel", budget: RM(600) },
        { categoryId: FUN, name: "Fun", budget: RM(800) },
      ],
      usual: new Map([[FOOD, RM(1000)], [FUEL, RM(550)], [FUN, RM(700)]]),
    });
    const by = new Map(fit.rows.map((r) => [r.name, r.suggested]));
    expect(by.get("Food")).toBe(RM(1300));
    expect(by.get("Fuel")).toBeNull();
    expect(by.get("Fun")).toBeNull();
  });

  it("cuts every budget by the same share once the padding is gone, and the suggestions always fit", () => {
    const fit = budgetFit({
      ...base,
      goal: RM(2000),
      budgets: [
        { categoryId: FOOD, name: "Food", budget: RM(1000) },
        { categoryId: FUEL, name: "Fuel", budget: RM(500) },
      ],
      usual: new Map([[FOOD, RM(1000)], [FUEL, RM(500)]]),
    });
    // room 5400 - 1800 - 2000 - 100 = 1500, budgets 1500: it fits with nothing to spare, so "tight".
    expect(fit.state).toBe("tight");
    const over = budgetFit({ ...base, goal: RM(2300), budgets: fit.rows.map((r) => ({ categoryId: r.categoryId, name: r.name, budget: r.budget })), usual: new Map([[FOOD, RM(1000)], [FUEL, RM(500)]]) });
    expect(over.state).toBe("over");
    const suggested = over.rows.map((r) => r.suggested ?? r.budget);
    expect(suggested.reduce((s, v) => s + v, 0)).toBeLessThanOrEqual(over.room);
    expect(suggested).toEqual([RM(800), RM(400)]);
  });

  it("flags a budget smaller than its own bills", () => {
    const fit = budgetFit({ ...base, budgets: [{ categoryId: HOUSING, name: "Housing", budget: RM(1200) }], usual: new Map() });
    expect(fit.rows[0]).toMatchObject({ belowBills: true, everyday: 0 });
  });

  it("has nothing to say before pay is known", () => {
    expect(budgetFit({ ...base, income: 0, budgets: [], usual: new Map() }).state).toBe("no-pay");
  });
});

describe("liveLimits", () => {
  const food = { categoryId: FOOD, budget: RM(1000), spent: RM(400), billsPaid: 0, billsDue: 0 };
  const fun = { categoryId: FUN, budget: RM(500), spent: RM(200), billsPaid: 0, billsDue: 0 };

  it("leaves the limits alone when the money is there", () => {
    const l = liveLimits({ budgets: [food, fun], safe: RM(2000), goal: RM(800), moved: RM(800), unbudgetedUsual: 0, pace: 0.5 });
    expect(l.state).toBe("fits");
    expect(l.budgetsLeft).toBe(RM(900));
    expect(l.byCategory.get(FOOD)).toEqual({ left: RM(600), onGoal: RM(600) });
  });

  it("holds back the part of the goal not moved yet and cuts every budget by the same share", () => {
    // 900 left in budgets; safe 1400 - goal still to move 800 = 600 available
    const l = liveLimits({ budgets: [food, fun], safe: RM(1400), goal: RM(800), moved: 0, unbudgetedUsual: 0, pace: 0.5 });
    expect(l.state).toBe("short");
    expect(l.goalOutstanding).toBe(RM(800));
    expect(l.shortBy).toBe(RM(300));
    expect(l.byCategory.get(FOOD)!.onGoal).toBe(RM(400));
    expect(l.byCategory.get(FUN)!.onGoal).toBe(RM(200));
  });

  it("expects the unbudgeted categories to take their usual share of the days left", () => {
    const l = liveLimits({ budgets: [food], safe: RM(800), goal: 0, moved: 0, unbudgetedUsual: RM(400), pace: 0.75 });
    expect(l.otherExpected).toBe(RM(100));
    expect(l.available).toBe(RM(700));
    expect(l.state).toBe("fits");
  });

  it("does not count a bill as everyday spending, paid or still due", () => {
    const housing = { categoryId: HOUSING, budget: RM(1700), spent: RM(1550), billsPaid: RM(1500), billsDue: 0 };
    const l = liveLimits({ budgets: [housing], safe: RM(1000), goal: 0, moved: 0, unbudgetedUsual: 0, pace: 0.5 });
    expect(l.byCategory.get(HOUSING)!.left).toBe(RM(150));
  });

  it("goes to zero, never negative, when the goal is already eaten into", () => {
    const l = liveLimits({ budgets: [food, fun], safe: RM(300), goal: RM(800), moved: 0, unbudgetedUsual: 0, pace: 0.5 });
    expect(l.available).toBeLessThan(0);
    expect(l.share).toBe(0);
    expect(l.byCategory.get(FOOD)!.onGoal).toBe(0);
  });
});

describe("usualSpend", () => {
  it("averages everyday spending over the periods, empty ones counted, bills left out", () => {
    const periods = [
      { start: "2026-09-26", end: "2026-10-25" },
      { start: "2026-10-26", end: "2026-11-25" },
    ];
    const txs = [
      { id: 1, date: "2026-10-01", amount: RM(300), type: "expense", categoryId: FOOD },
      { id: 2, date: "2026-11-01", amount: RM(100), type: "expense", categoryId: FOOD },
      { id: 3, date: "2026-10-02", amount: RM(1500), type: "expense", categoryId: HOUSING },
      { id: 4, date: "2026-10-03", amount: RM(80), type: "expense", categoryId: GIFTS },
      { id: 5, date: "2026-12-01", amount: RM(999), type: "expense", categoryId: FOOD },
      { id: 6, date: "2026-10-04", amount: RM(500), type: "transfer", categoryId: null },
    ];
    const u = usualSpend(periods, txs, new Set([3]));
    expect(u.get(FOOD)).toBe(RM(200));
    expect(u.get(GIFTS)).toBe(RM(40));
    expect(u.has(HOUSING)).toBe(false);
  });
});

describe("budgetFit when nothing is left for budgets", () => {
  it("suggests no trims (cutting every budget to zero would not fit either) and says what has to give", async () => {
    const { fitHeadline } = await import("@/lib/plan/budget-fit-text");
    const fit = budgetFit({
      income: RM(3000),
      goal: RM(2500),
      buffer: RM(100),
      bills: [{ categoryId: null, amount: RM(800) }],
      budgets: [{ categoryId: FOOD, name: "Food", budget: RM(600) }],
      usual: new Map([[FOOD, RM(500)]]),
    });
    expect(fit.state).toBe("over");
    expect(fit.noRoom).toBe(true);
    expect(fit.rows[0].suggested).toBeNull();
    expect(fitHeadline(fit).text).toMatch(/lower the goal or a bill/);
  });
});
