import type { SourceRow } from "./import-parser";

export function diffSheetRows(
  source: string,
  grid: (string | number | boolean)[][],
  imported: ReadonlyMap<number, unknown>,
) {
  const changed: number[] = [];
  const rows: SourceRow[] = [];
  for (let i = 1; i < Math.max(grid.length, ...imported.keys(), 1); i++) {
    const row = i + 1;
    const cells = Array.from({ length: 8 }, (_, column) => ({
      value: String(grid[i]?.[column] ?? ""),
    }));
    if (imported.has(row)) {
      if (JSON.stringify(imported.get(row)) !== JSON.stringify(cells))
        changed.push(row);
    } else if (cells.some((cell) => cell.value.trim())) {
      rows.push({ source_sheet: source, source_row: row, cells });
    }
  }
  // Reordering the source could otherwise present old movements as new rows.
  return { rows: changed.length ? [] : rows, changed };
}
