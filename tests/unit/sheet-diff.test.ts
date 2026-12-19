import test from "node:test";
import assert from "node:assert/strict";
import { diffSheetRows } from "../../src/features/finance/sheet-diff";

const grid = [
  ["Fecha"],
  [46001, "Demo", "", "Corte", "ingreso", 40000, "", "Efectivo"],
];
const source = "Google Sheets:fixture";
const previous = new Map(
  diffSheetRows(source, grid, new Map()).rows.map((row) => [
    row.source_row,
    row.cells,
  ]),
);

test("A repeated Google Sheet import only proposes appended rows", () => {
  assert.equal(diffSheetRows(source, grid, previous).rows.length, 0);
  const appended = diffSheetRows(source, [...grid, [], grid[1]], previous);
  assert.deepEqual(
    appended.rows.map((row) => row.source_row),
    [4],
  );
  assert.deepEqual(appended.changed, []);
});

test("A correction or deletion identifies the affected row and blocks appends", () => {
  assert.deepEqual(
    diffSheetRows(source, [grid[0], [46001, "Edited"], grid[1]], previous),
    { rows: [], changed: [2] },
  );
  assert.deepEqual(diffSheetRows(source, [grid[0]], previous), {
    rows: [],
    changed: [2],
  });
});
