import "server-only";
import { GoogleAuth } from "google-auth-library";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/http";
import { sourceHash } from "./import-parser";
import { diffSheetRows } from "./sheet-diff";

const columns = [
  "fecha",
  "barbero",
  "cliente/proveedor",
  "concepto",
  "tipo",
  "ingresos",
  "egresos",
  "medio de pago",
];
const connections = z.record(
  z.string(),
  z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
);
const cell = z.union([z.string().max(1500), z.number(), z.boolean()]);

export async function readGoogleRegister(
  db: SupabaseClient,
  organization: string,
  branch: string,
) {
  const parsed = connections.safeParse(
    JSON.parse(process.env.FINANCE_GOOGLE_SHEETS ?? "{}"),
  );
  const sheetId = parsed.success
    ? parsed.data[organization + ":" + branch]
    : undefined;
  const key = process.env.FINANCE_GOOGLE_READER;
  if (!sheetId || !key) throw new HttpError(409, "sheet_not_connected");
  const { data: local, error: branchError } = await db
    .from("branches")
    .select("id")
    .eq("organization_id", organization)
    .eq("id", branch)
    .eq("active", true)
    .maybeSingle();
  if (branchError || !local) throw new HttpError(403, "forbidden");
  const source =
    "Google Sheets:" + sourceHash(Buffer.from(sheetId)).slice(0, 32);
  const credentials = z
    .object({ client_email: z.email(), private_key: z.string().min(1) })
    .parse(JSON.parse(key));
  const url =
    "https://sheets.googleapis.com/v4/spreadsheets/" +
    sheetId +
    "/values/" +
    encodeURIComponent("'Registro Diario'!A1:H2001") +
    "?valueRenderOption=UNFORMATTED_VALUE";
  const google = new GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const response = await google
    .request({ url, timeout: 10000, retry: false })
    .catch(() => null);
  const grid = z
    .object({ values: z.array(z.array(cell).max(8)).max(2001) })
    .safeParse(response?.data);
  if (
    !grid.success ||
    grid.data.values.length > 2000 ||
    columns.some(
      (name, i) =>
        String(grid.data.values[0]?.[i] ?? "")
          .trim()
          .toLowerCase() !== name,
    )
  ) {
    throw new HttpError(409, "sheet_unavailable");
  }
  return { source, grid: grid.data.values };
}

export async function googleSheetRows(
  db: SupabaseClient,
  organization: string,
  branch: string,
) {
  const { source, grid } = await readGoogleRegister(db, organization, branch);
  const past = new Map<number, unknown>();
  for (let offset = 0; offset < 2000; offset += 500) {
    const { data, error } = await db
      .from("finance_import_rows")
      .select("source_row,raw_values")
      .eq("organization_id", organization)
      .eq("branch_id", branch)
      .eq("source_sheet", source)
      .eq("review_status", "IMPORTED")
      .order("source_row")
      .range(offset, offset + 499);
    if (error) throw error;
    for (const record of data) past.set(record.source_row, record.raw_values);
    if (data.length < 500) break;
  }
  const { data: batch, error: batchError } = await db
    .from("finance_import_batches")
    .select("mapping")
    .eq("organization_id", organization)
    .eq("branch_id", branch)
    .eq("source_file", source)
    .eq("status", "imported")
    .order("imported_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (batchError) throw batchError;
  const { rows, changed } = diffSheetRows(source, grid, past);
  return {
    source,
    rows,
    changed,
    alreadyImported: past.size,
    mapping: (batch?.mapping ?? {}) as Record<string, Record<string, string>>,
  };
}
