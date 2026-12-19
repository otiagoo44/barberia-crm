import { canonical, excelDate, integer, type SourceRow } from "./import-parser";

// Reconciliation includes previously imported rows. It never proposes a write.
export function sheetWeek(rows: SourceRow[], from: string) {
  const end = new Date(from + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 6);
  const to = end.toISOString().slice(0, 10);
  const invalid: number[] = [];
  const methods = new Map<
    string,
    { name: string; income: bigint; expense: bigint }
  >();
  let income = 0n,
    expense = 0n,
    count = 0;
  for (const row of rows) {
    const cells = row.cells.map((c) => c.value.trim());
    if (!cells.slice(1).some(Boolean)) continue;
    const day = excelDate(cells[0]);
    if (day && (day < from || day > to)) continue;
    const type = canonical(cells[4]);
    const received = integer(cells[5] || "0");
    const spent = integer(cells[6] || "0");
    if (
      !day ||
      !cells[7] ||
      received === null ||
      spent === null ||
      !(
        (type === "ingreso" && received > 0 && spent === 0) ||
        (type === "egreso" && spent > 0 && received === 0)
      )
    ) {
      invalid.push(row.source_row);
      continue;
    }
    const key = canonical(cells[7]);
    const method = methods.get(key) ?? {
      name: cells[7],
      income: 0n,
      expense: 0n,
    };
    method.income += BigInt(received);
    method.expense += BigInt(spent);
    methods.set(key, method);
    income += BigInt(received);
    expense += BigInt(spent);
    count++;
  }
  return {
    from,
    to,
    invalid,
    count,
    income: String(income),
    expense: String(expense),
    balance: String(income - expense),
    methods: Array.from(methods.values(), (m) => ({
      name: m.name,
      income: String(m.income),
      expense: String(m.expense),
    })),
  };
}
export type SheetWeek = ReturnType<typeof sheetWeek>;
