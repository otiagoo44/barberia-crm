import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, isolatedDatabase } from "./database";
import { fixtures } from "./fixtures";

const db = await isolatedDatabase();
try {
  const f = await fixtures(db.pool);
  const scope = [f.orgA, f.branches.a1];
  const add =
    "insert into public.leads(organization_id,branch_id,name,phone,source) values($1,$2,'Consulta de prueba','+595981000001','website') returning id";
  const [lead] = await asUser<{ id: string }>(
    db.pool,
    f.users.receptionA,
    add,
    scope,
  );
  await assert.rejects(() => asUser(db.pool, f.users.ownerA, add, scope), {
    code: "23505",
  });
  await assert.rejects(() => asUser(db.pool, f.users.ownerB, add, scope), {
    code: "42501",
  });
  assert.equal(
    (await asUser(db.pool, f.users.ownerB, "select id from public.leads"))
      .length,
    0,
  );
  assert.equal(
    (await asUser(db.pool, f.users.barberA, "select id from public.leads"))
      .length,
    0,
  );
  await assert.rejects(
    () =>
      asUser(
        db.pool,
        f.users.ownerA,
        "update public.leads set attended_at=now() where id=$1",
        [lead.id],
      ),
    { code: "23514" },
  );
  await asUser(
    db.pool,
    f.users.ownerA,
    "update public.leads set contacted_at=now(),booked_at=now(),attended_at=now() where id=$1",
    [lead.id],
  );
  await asUser(db.pool, f.users.receptionA, add, scope);
  const from = "2026-11-23",
    to = "2026-11-29";
  const [{ ledger }] = await asUser<{
    ledger: { totals: unknown; methods: unknown };
  }>(
    db.pool,
    f.users.ownerA,
    "select public.finance_read_exact($1,$2,'daybook',$3,$4) ledger",
    [...scope, from, to],
  );
  const snapshot = JSON.stringify({
    totals: ledger.totals,
    methods: ledger.methods,
  });
  const close = "select public.review_finance_week($1,$2,$3,$4) as review";
  await assert.rejects(
    () => asUser(db.pool, f.users.ownerB, close, [...scope, from, snapshot]),
    { code: "42501" },
  );
  await assert.rejects(
    () => asUser(db.pool, f.users.ownerA, close, [...scope, from, "{}"]),
    { code: "40001" },
  );
  const first = await asUser(db.pool, f.users.ownerA, close, [
    ...scope,
    from,
    snapshot,
  ]);
  assert.deepEqual(
    await asUser(db.pool, f.users.ownerA, close, [...scope, from, snapshot]),
    first,
  );
  assert.equal(
    (
      await asUser(
        db.pool,
        f.users.ownerB,
        "select * from public.weekly_finance_reviews",
      )
    ).length,
    0,
  );
  assert.equal(
    (
      await asUser(
        db.pool,
        f.users.ownerA,
        "select * from public.weekly_finance_reviews",
      )
    ).length,
    1,
  );
  const command = async (action: string, data: object) => {
    const [{ result }] = await asUser<{ result: { id: string } }>(
      db.pool,
      f.users.ownerA,
      "select public.finance_command($1,$2,$3,$4,$5) result",
      [...scope, action, JSON.stringify(data), randomUUID()],
    );
    return result;
  };
  const card = await command("configure", {
    entity: "payment_methods",
    name: "Débito QA",
    code: "debit-qa",
    type: "card",
  });
  const [{ price_minor: price }] = (
    await db.pool.query(
      "select price_minor from public.branch_services where organization_id=$1 and branch_id=$2 and service_id=$3",
      [...scope, f.services.cut],
    )
  ).rows;
  const checkout = await command("record_income", {
    service_id: f.services.cut,
    staff_id: f.staff.a1,
    amount_minor: Number(price),
    payment_method_id: card.id,
  });
  const [{ week }] = (
    await db.pool.query(
      "select date_trunc('week',now() at time zone 'Etc/UTC')::date::text week",
    )
  ).rows;
  const read = "select public.read_finance_week($1,$2,$3) details";
  const current = async () =>
    (
      await asUser<{
        details: { cards: { count: number; gross_pending_minor: string } };
      }>(db.pool, f.users.ownerA, read, [...scope, week])
    )[0].details;
  assert.deepEqual((await current()).cards, {
    count: 1,
    gross_pending_minor: String(price),
  });
  await assert.rejects(
    () => asUser(db.pool, f.users.ownerB, read, [...scope, week]),
    { code: "42501" },
  );
  await assert.rejects(
    () =>
      asUser(db.pool, f.users.managerA1, read, [f.orgA, f.branches.a2, week]),
    { code: "42501" },
  );
  await command("reverse_financial_transaction", {
    entity_type: "checkout",
    id: checkout.id,
    reason: "Reversión de prueba",
  });
  assert.deepEqual((await current()).cards, {
    count: 0,
    gross_pending_minor: "0",
  });
  console.log(
    "PASS weekly review and leads: branch/tenant role boundaries, duplicate phone, stage order, changed totals, idempotent review, card pending and reversal",
  );
} finally {
  await db.stop();
}
