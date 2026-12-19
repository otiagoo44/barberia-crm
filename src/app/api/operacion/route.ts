import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { correlationId, fail, HttpError, readJson, response } from "@/lib/http";

export const dynamic = "force-dynamic";

const scope = z.object({ org: z.uuid(), branch: z.uuid() });
const weekInput = scope.extend({ week: z.iso.date() });
const leadInput = scope.extend({
  source: z.enum([
    "whatsapp",
    "instagram",
    "website",
    "phone",
    "walk_in",
    "other",
  ]),
  name: z.string().trim().min(1).max(120),
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  next: z.iso.date().nullable(),
});
const stepInput = scope.extend({
  lead: z.uuid(),
  action: z.enum(["contact", "book", "attend", "close", "schedule"]),
  next: z.iso.date().nullable(),
});
const leadFields =
  "id,name,phone,source,created_at,contacted_at,booked_at,attended_at,closed_at,next_contact_on";

export async function GET(request: Request) {
  const id = correlationId(request);
  try {
    const { db } = await requireUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const { org, branch, week } = weekInput.parse(query);
    if (query.view === "week") {
      const { data, error } = await db.rpc("read_finance_week", {
        p_org: org,
        p_branch: branch,
        p_from: week,
      });
      if (error) throw error;
      return response(data, id);
    }
    if (query.view !== "leads") throw new HttpError(404, "not_found");
    const leadCount = (step?: string) => {
      const q = db
        .from("leads")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org)
        .eq("branch_id", branch)
        .gte("created_at", week + "T00:00:00");
      return step ? q.not(step, "is", null) : q;
    };
    const filter = z
      .enum(["open", "new", "contacted", "booked", "history"])
      .parse(query.filter ?? "open");
    const page = z.coerce
      .number()
      .int()
      .min(0)
      .max(3999)
      .parse(query.page ?? 0);
    let list = db
      .from("leads")
      .select(leadFields, { count: "exact" })
      .eq("organization_id", org)
      .eq("branch_id", branch);
    if (filter === "history") {
      list = list
        .or("closed_at.not.is.null,attended_at.not.is.null")
        .order("created_at", { ascending: false });
    } else {
      list = list.is("closed_at", null).is("attended_at", null);
      if (filter === "new") list = list.is("contacted_at", null);
      if (filter === "contacted")
        list = list.not("contacted_at", "is", null).is("booked_at", null);
      if (filter === "booked") list = list.not("booked_at", "is", null);
      list = list
        .order("next_contact_on", { ascending: true, nullsFirst: false })
        .order("created_at");
    }
    const [items, ...counts] = await Promise.all([
      list.order("id").range(page * 25, page * 25 + 24),
      leadCount(),
      leadCount("contacted_at"),
      leadCount("booked_at"),
      leadCount("attended_at"),
    ]);
    for (const result of [items, ...counts])
      if (result.error) throw result.error;
    return response(
      {
        items: items.data,
        total: items.count ?? 0,
        counts: counts.map((result) => result.count ?? 0),
      },
      id,
    );
  } catch (error) {
    return fail(error, id);
  }
}

export async function POST(request: Request) {
  const id = correlationId(request);
  try {
    const body = z
      .record(z.string(), z.unknown())
      .parse(await readJson(request, 32768));
    const { db } = await requireUser();
    if (body.action === "review") {
      const { org, branch, week, snapshot } = weekInput
        .extend({ snapshot: z.record(z.string(), z.unknown()) })
        .parse(body);
      const { data, error } = await db.rpc("review_finance_week", {
        p_org: org,
        p_branch: branch,
        p_from: week,
        p_expected: snapshot,
      });
      if (error?.code === "40001")
        throw new HttpError(409, "week_movement_changed");
      if (error) throw error;
      return response(data, id);
    }
    if (body.action === "create") {
      const p = leadInput.parse(body);
      const { data, error } = await db
        .from("leads")
        .insert({
          organization_id: p.org,
          branch_id: p.branch,
          name: p.name,
          phone: p.phone,
          source: p.source,
          next_contact_on: p.next,
        })
        .select(leadFields)
        .single();
      if (error?.code === "23505") throw new HttpError(409, "open_lead_exists");
      if (error) throw error;
      return response(data, id, 201);
    }
    const p = stepInput.parse(body);
    const step = {
      contact: "contacted_at",
      book: "booked_at",
      attend: "attended_at",
      close: "closed_at",
    } as const;
    const now = new Date().toISOString();
    const patch =
      p.action === "schedule"
        ? { next_contact_on: p.next }
        : {
            [step[p.action]]: now,
            next_contact_on: p.action === "contact" ? p.next : null,
          };
    let update = db
      .from("leads")
      .update(patch)
      .eq("id", p.lead)
      .eq("organization_id", p.org)
      .eq("branch_id", p.branch)
      .is("closed_at", null)
      .is("attended_at", null);
    if (p.action !== "schedule") update = update.is(step[p.action], null);
    const { data, error } = await update.select(leadFields).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(409, "lead_already_updated");
    return response(data, id);
  } catch (error) {
    return fail(error, id);
  }
}
