import test from "node:test";
import assert from "node:assert/strict";
import { diffSheetRows } from "../../src/features/finance/sheet-diff";
import { sheetWeek } from "../../src/features/finance/sheet-week";

test("weekly comparison is inclusive, private and flags incomplete totals", () => {
  const dates = ["2026-11-29", "2026-11-30", "2026-12-06", "2026-12-07"];
  const grid = [
    ["Fecha"],
    ...dates.map((day) => [
      day,
      "Internal",
      "Private",
      "Concept",
      "Ingreso",
      40000,
      "",
      "Efectivo",
    ]),
    ["2026-12-06", "", "", "", "Egreso", 0, 15000, "efectivo "],
    ["2026-12-01", "", "", "", "Ingreso", "abc", "", "Transferencia"],
    ["2026-12-01", "", "", "", "Ingreso", 120, 20, "Efectivo"],
    ["", "", "", "", "Egreso", 0, 70, "Efectivo"],
    ["2026-12-02", "", "", "", "Ingreso", 20, 0, ""],
    ["2026-12-02"],
  ];
  const { rows } = diffSheetRows("source", grid, new Map());
  assert.deepEqual(sheetWeek(rows, dates[1]), {
    from: dates[1],
    to: dates[2],
    count: 3,
    invalid: [7, 8, 9, 10],
    income: "80000",
    expense: "15000",
    balance: "65000",
    methods: [{ name: "Efectivo", income: "80000", expense: "15000" }],
  });
});

test("weekly comparison preserves large guaraní totals exactly", () => {
  const row = [46001, "", "", "", "Ingreso", 8999999999999, 0, "Transferencia"];
  const { rows } = diffSheetRows(
    "large",
    [["Fecha"], ...Array(1100).fill(row)],
    new Map(),
  );
  const result = sheetWeek(rows, "2025-12-08");
  assert.equal(result.income, String(8999999999999n * 1100n));
});
