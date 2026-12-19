import { z } from "zod";
import {
  googleSheetRows,
  readGoogleRegister,
} from "@/features/finance/google-sheet";
import { diffSheetRows } from "@/features/finance/sheet-diff";
import { sheetWeek } from "@/features/finance/sheet-week";
import { requireUser } from "@/lib/auth";
import { correlationId, fail, response, readJson, HttpError } from "@/lib/http";
import { uuid } from "@/lib/validation";
import { hasCapability } from "@/lib/capabilities";
import { confirmedImportCorrections } from "@/features/finance/confirmed-import";
import { importCorrectionsSchema } from "@/features/finance/import-validation";
import {
  MAX_IMPORT_UPLOAD_BYTES,
  MAX_IMPORT_JSON_BYTES,
  MAX_IMPORT_BASE64_LENGTH,
} from "@/features/finance/import-limits";
import {
  parseCsv,
  parseXlsx,
  normalizeRows,
  sourceHash,
  type ImportCatalog,
  type ImportMapping,
  type ImportCorrections,
} from "@/features/finance/import-parser";
export const dynamic = "force-dynamic";
async function requireImporter(
  { db, user }: Awaited<ReturnType<typeof requireUser>>,
  org: string,
) {
  const { data: member } = await db
    .from("organization_memberships")
    .select("role")
    .eq("organization_id", org)
    .eq("profile_id", user.id)
    .eq("active", true)
    .maybeSingle();
  if (!hasCapability(member?.role, "finance.import"))
    throw new HttpError(403, "forbidden");
}

export async function GET(request: Request) {
  const id = correlationId(request);
  try {
    const context = await requireUser();
    const { org, branch, week } = z
      .object({
        org: uuid,
        branch: uuid,
        week: z.iso
          .date()
          .refine((date) => new Date(date + "T00:00:00Z").getUTCDay() === 1),
      })
      .strict()
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    await requireImporter(context, org);
    const { source, grid } = await readGoogleRegister(context.db, org, branch);
    const { rows } = diffSheetRows(source, grid, new Map());
    return response(sheetWeek(rows, week), id);
  } catch (error) {
    return fail(error, id);
  }
}

export async function POST(request: Request) {
  const id = correlationId(request);
  try {
    const context = await requireUser();
    const { db } = context;
    const p = z
      .object({
        org: uuid,
        branch: uuid,
        key: uuid,
        action: z.enum(["preview", "confirm"]),
        sheet: z.boolean().optional(),
        filename: z.string().min(1).max(250).optional(),
        content: z.string().max(MAX_IMPORT_BASE64_LENGTH).optional(),
        mapping: z.record(z.string(), z.record(z.string(), uuid)).optional(),
        excluded_rows: z
          .array(z.number().int().min(2).max(2000))
          .max(2000)
          .optional(),
        id: uuid.optional(),
        preview_hash: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        dry_run: z.boolean().optional(),
        corrections: importCorrectionsSchema.optional(),
      })
      .strict()
      .parse(await readJson(request, MAX_IMPORT_JSON_BYTES));
    if (p.action === "confirm") {
      const { data, error } = await db.rpc("finance_import", {
        p_org: p.org,
        p_branch: p.branch,
        p_action: "confirm",
        p_data: {
          id: uuid.parse(p.id),
          preview_hash: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .parse(p.preview_hash),
        },
        p_key: p.key,
      });
      if (error) throw error;
      return response(data, id);
    }
    // Verify the privileged role before parsing a potentially large upload.
    await requireImporter(context, p.org);
    const sheet = p.sheet ? await googleSheetRows(db, p.org, p.branch) : null;
    const filename =
      sheet?.source ??
      z
        .string()
        .regex(/\.(xlsx|csv)$/i)
        .parse(p.filename);
    const content = sheet ? "" : z.string().min(1).parse(p.content);
    if (content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content))
      throw new HttpError(400, "invalid_file_encoding");
    const bytes = Buffer.from(content, "base64");
    if (bytes.byteLength > MAX_IMPORT_UPLOAD_BYTES)
      throw new HttpError(413, "import_file_too_large");
    if (bytes.toString("base64") !== content)
      throw new HttpError(400, "invalid_file_encoding");
    const today = new Date().toISOString().slice(0, 10);
    const { data: catalog, error: catalogError } = await db.rpc(
      "finance_read",
      {
        p_org: p.org,
        p_branch: p.branch,
        p_view: "catalog",
        p_from: today,
        p_to: today,
      },
    );
    if (catalogError) throw catalogError;
    let parsed;
    try {
      parsed = sheet
        ? sheet.rows
        : filename.toLowerCase().endsWith(".csv")
          ? parseCsv(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
          : parseXlsx(bytes);
    } catch {
      throw new HttpError(400, "invalid_import_file");
    }
    const hash = sourceHash(
      sheet
        ? Buffer.from(
            JSON.stringify([p.org, p.branch, sheet.source, sheet.rows]),
          )
        : bytes,
    );
    const { data: organization, error: organizationError } = await db
      .from("organizations")
      .select("slug")
      .eq("id", p.org)
      .single();
    if (organizationError) throw organizationError;
    const corrections = confirmedImportCorrections(
      organization.slug,
      hash,
      (p.corrections ?? {}) as ImportCorrections,
    );
    const mapping = {
      ...sheet?.mapping,
      ...Object.fromEntries(
        Object.entries(p.mapping ?? {}).map(([kind, values]) => [
          kind,
          { ...sheet?.mapping[kind], ...values },
        ]),
      ),
    };
    const rows = normalizeRows(
      parsed,
      catalog as ImportCatalog,
      mapping as ImportMapping,
      p.excluded_rows ?? [],
      corrections,
    );
    const preview = {
      source_file: filename.replace(/^.*[\\/]/, ""),
      source_sha256: hash,
      mapping,
      already_imported: sheet?.alreadyImported,
      changed_rows: sheet?.changed,
      rows,
      corrections,
    };
    if (p.dry_run) return response({ ...preview, dry_run: true }, id);
    if (!rows.length) throw new HttpError(409, "sheet_no_new_rows");
    const { data, error } = await db.rpc("finance_import", {
      p_org: p.org,
      p_branch: p.branch,
      p_action: "preview",
      p_data: preview,
      p_key: p.key,
    });
    if (error) throw error;
    return response(data, id);
  } catch (e) {
    return fail(e, id);
  }
}
