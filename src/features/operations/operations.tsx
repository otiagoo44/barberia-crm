"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  CalendarCheck,
  ChartNoAxesCombined,
  MessageSquare,
  Wallet,
} from "lucide-react";
import { formatInTimeZone } from "date-fns-tz";
import { useWorkspace } from "@/features/organizations/context";
import { money, financeUrl, type FinanceRow } from "@/features/finance/client";
import { api, useResource } from "@/lib/client";
import { hasCapability } from "@/lib/capabilities";
import { Dashboard } from "@/features/analytics/dashboard";
import { Empty, Field, Loading, Notice } from "@/components/ui";
import { CompareSheet, ReturnEstimate } from "./week-tools";

function shift(date: string, days: number) {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function startOfWeek(date: string) {
  const day = new Date(date + "T12:00:00Z").getUTCDay();
  return shift(date, -((day + 6) % 7));
}
function useOperations() {
  const w = useWorkspace();
  const tz =
    w.branches.find((branch) => branch.id === w.branchId)?.timezone ??
    w.organization.timezone;
  const today = formatInTimeZone(new Date(), tz, "yyyy-MM-dd");
  const scope = { org: w.organization.id, branch: w.branchId };
  const href = (
    view: string,
    week: string,
    extra: Record<string, string> = {},
  ) =>
    w.branchId
      ? "/api/operacion?" +
        new URLSearchParams({ ...scope, view, week, ...extra })
      : null;
  return { w, today, scope, href, base: "/" + w.organization.slug };
}
const stages = ["Consultas nuevas", "Contactadas", "Reservaron", "Asistieron"];
type Lead = {
  id: string;
  name: string;
  phone: string;
  source: string;
  created_at: string;
  contacted_at: string | null;
  booked_at: string | null;
  attended_at: string | null;
  closed_at: string | null;
  next_contact_on: string | null;
};
type Pipeline = { items: Lead[]; counts: number[]; total?: number };
type Snapshot = { totals: FinanceRow; methods: FinanceRow[] };
type Week = {
  ledger: Snapshot & { items: FinanceRow[] };
  review: { reviewed_at: string; snapshot: Snapshot } | null;
  cash: FinanceRow[];
  cards?: { count: number; gross_pending_minor: string };
};

function sameSnapshot(a: Snapshot, b: Snapshot) {
  const stable = (value: unknown) =>
    JSON.stringify(value, (_, item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(
            Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
          )
        : item,
    );
  return stable(a) === stable(b);
}

function Funnel({ data }: { data: Pipeline }) {
  const transitions = data.counts.slice(1).map((value, i) => ({
    value,
    index: i,
    previous: data.counts[i],
    rate: data.counts[i] ? value / data.counts[i] : 1,
  }));
  const biggest = transitions
    .filter((step) => step.previous > step.value)
    .sort((a, b) => a.rate - b.rate)[0];
  return (
    <div className="panel stack">
      <h2>Consultas de los últimos 30 días</h2>
      <div className="ops-funnel">
        {data.counts.map((value, i) => (
          <div key={stages[i]}>
            <span>{stages[i]}</span>
            <strong>{value}</strong>
            <span>
              {i > 0 && data.counts[i - 1] > 0
                ? Math.round((value * 100) / data.counts[i - 1]) +
                  "% del paso anterior"
                : ""}
            </span>
          </div>
        ))}
      </div>
      {biggest && (
        <p>
          Mayor caída:{" "}
          <strong>
            {stages[biggest.index]} → {stages[biggest.index + 1]}
          </strong>
          {" · "}
          {biggest.previous - biggest.value} siguen sin avanzar a esa etapa.
        </p>
      )}
    </div>
  );
}

export function OperationsHome() {
  const { w, base, today, href } = useOperations();
  const leads = useResource<Pipeline>(
    w.role === "finance" ? null : href("leads", shift(today, -29)),
  );
  if (!w.branches.length && w.role !== "finance") return <Dashboard />;
  return (
    <section className="stack ops-screen">
      <div className="page-heading">
        <div>
          <h1>Inicio</h1>
          <p>Elegí qué necesitás resolver hoy.</p>
        </div>
      </div>
      <div className="role-actions ops-actions">
        <Link href={base + "/caja"}>
          <Wallet aria-hidden="true" />
          <strong>Cobrar una atención</strong>
          <small>Ver cobros pendientes y caja abierta</small>
        </Link>
        <Link href={base + "/semana"}>
          <CalendarCheck aria-hidden="true" />
          <strong>Mi semana</strong>
          <small>Revisar ingresos, gastos y diferencias</small>
        </Link>
        {w.role !== "finance" && (
          <Link href={base + "/consultas"}>
            <MessageSquare aria-hidden="true" />
            <strong>Consultas y seguimiento</strong>
            <small>Ver a quién contactar y quién reservó</small>
          </Link>
        )}
      </div>
      {leads.data && <Funnel data={leads.data} />}
      {leads.loading && <Loading />}
      {leads.error && <Notice error>{leads.error}</Notice>}
      <Link
        className="button ops-secondary"
        href={base + (w.role === "finance" ? "/reportes" : "/resumen")}
      >
        <ChartNoAxesCombined size={18} aria-hidden="true" /> Ver reportes
        completos
      </Link>
    </section>
  );
}

export function WeeklyReview() {
  const { w, base, today, scope, href } = useOperations();
  const [selection, setSelection] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const from = shift(startOfWeek(today), (selection - 1) * 7);
  const to = shift(from, 6);
  const r = useResource<Week>(href("week", from));
  const data = r.data;
  const currency = w.organization.currency;
  const snapshot = data && {
    totals: data.ledger.totals,
    methods: data.ledger.methods,
  };
  const matches =
    data?.review && snapshot && sameSnapshot(data.review.snapshot, snapshot);
  async function confirm() {
    if (!snapshot) return;
    setBusy(true);
    setMessage("");
    try {
      await api("/api/operacion", {
        ...scope,
        action: "review",
        week: from,
        snapshot,
      });
      r.reload();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="stack ops-screen">
      <div className="page-heading">
        <div>
          <h1>Mi semana</h1>
          <p>
            {from} al {to}
          </p>
        </div>
        {hasCapability(w.role, "finance.import") && (
          <Link href={base + "/finanzas?importar=1"} className="button">
            Importar historial
          </Link>
        )}
      </div>
      <div className="row wrap" aria-label="Semana">
        <button
          type="button"
          onClick={() => {
            setSelection(selection - 1);
            setMessage("");
          }}
        >
          ← Semana anterior
        </button>
        <button
          type="button"
          onClick={() => {
            setSelection(selection + 1);
            setMessage("");
          }}
          disabled={selection >= 1}
        >
          Semana siguiente →
        </button>
        <button
          type="button"
          onClick={() => {
            setSelection(0);
            setMessage("");
          }}
        >
          Última semana completa
        </button>
      </div>
      {r.loading && <Loading />}
      {(r.error || message) && <Notice error>{r.error || message}</Notice>}
      {data && snapshot && (
        <>
          <div className="kpi-grid">
            {[
              ["Ingreso registrado", "income_minor"],
              ["Gastos y devoluciones", "expense_minor"],
              ["Saldo de movimientos", "balance_before_fees_minor"],
            ].map(([label, key]) => (
              <div className="kpi" key={key}>
                <span>{label}</span>
                <strong>{money(snapshot.totals[key], currency)}</strong>
              </div>
            ))}
          </div>
          {hasCapability(w.role, "finance.import") && (
            <CompareSheet
              key={scope.branch + from}
              currency={currency}
              totals={snapshot.totals}
              url={
                "/api/finance/import?" +
                new URLSearchParams({ ...scope, week: from })
              }
            />
          )}
          {!data.ledger.items.length && (
            <Empty title="Todavía no hay movimientos">
              Podés comparar la planilla antes de importar o registrar los
              cobros en Caja.
            </Empty>
          )}
          <div className="panel stack">
            <h2>Revisar cierre</h2>
            {Number(snapshot.totals.unknown_fees) > 0 && (
              <Notice>
                {String(snapshot.totals.unknown_fees)} movimientos con costo POS
                pendiente.
              </Notice>
            )}
            <h3>Por medio de pago</h3>
            {snapshot.methods.map((row) => (
              <div
                className="row between wrap"
                key={String(row.payment_method_id)}
              >
                <strong>{String(row.payment_method)}</strong>
                <span>Ingreso {money(row.income_minor, currency)}</span>
                <span>Egreso {money(row.expense_minor, currency)}</span>
              </div>
            ))}
            {data.cards && data.cards.count > 0 && (
              <Notice>
                {data.cards.count} cobros con tarjeta por conciliar ·{" "}
                {money(data.cards.gross_pending_minor, currency)} en bruto.
                Revisá la acreditación en Finanzas.
              </Notice>
            )}
            <h3>Control de efectivo</h3>
            {data.cash.length ? (
              data.cash.map((row) => (
                <div className="row between wrap" key={row.id}>
                  <strong>{String(row.local_date)}</strong>
                  <span>
                    Esperado {money(row.expected_cash_minor, currency)}
                  </span>
                  <span>
                    {row.status === "open"
                      ? "Caja abierta"
                      : "Contado " + money(row.actual_cash_minor, currency)}
                  </span>
                  {row.difference_minor != null && (
                    <span>
                      Diferencia {money(row.difference_minor, currency)}
                    </span>
                  )}
                </div>
              ))
            ) : (
              <p>No hay arqueos registrados para esta semana.</p>
            )}
            {data.review && (
              <Notice success={!!matches}>
                {matches
                  ? "Revisión guardada."
                  : "Los movimientos cambiaron después de la última revisión."}
              </Notice>
            )}
            <div className="row wrap">
              <button
                className="primary"
                disabled={
                  busy || !!matches || to >= today || !data.ledger.items.length
                }
                onClick={confirm}
              >
                Guardar revisión
              </button>
              <Link href={base + "/caja"}>Ir a caja</Link>
              <a
                href={financeUrl("export", scope.org, scope.branch, from, to, {
                  view: "movements",
                })}
              >
                Exportar movimientos
              </a>
            </div>
          </div>
          <details className="panel">
            <summary>Movimientos recientes de la semana</summary>
            {data.ledger.items.map((row) => (
              <div key={row.id} className="list-item row between wrap">
                <span>
                  {String(row.local_date)} · {String(row.concept)}
                </span>
                <strong>{money(row.balance_minor, currency)}</strong>
              </div>
            ))}
          </details>
          {hasCapability(w.role, "finance.configure") && (
            <ReturnEstimate
              key={scope.branch + from + "-roi"}
              currency={currency}
            />
          )}
        </>
      )}
    </section>
  );
}

const sources = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  website: "Sitio web",
  phone: "Teléfono",
  walk_in: "Presencial",
  other: "Otro",
};
export function Leads() {
  const { base, today, scope, href } = useOperations();
  const [filter, setFilter] = useState("open");
  const [page, setPage] = useState(0);
  const leads = useResource<Pipeline>(
    href("leads", shift(today, -29), { filter, page: String(page) }),
  );
  const filters = {
    open: "Abiertas",
    new: "Sin contactar",
    contacted: "Contactadas sin reserva",
    booked: "Reservaron",
    history: "Historial",
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await api("/api/operacion", { ...scope, ...body });
      return true;
    } catch (error) {
      setError((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (
      await save({
        action: "create",
        name: values.get("name"),
        phone: String(values.get("phone")).replace(/[ ().-]/g, ""),
        source: values.get("source"),
        next: values.get("next") || today,
      })
    )
      form.reset();
  }
  return (
    <section className="stack ops-screen">
      <div className="page-heading">
        <div>
          <h1>Consultas y seguimiento</h1>
          <p>Agenda el próximo contacto y registrá qué pasó.</p>
        </div>
        <Link href={base + "/retencion"}>Ver clientes que pueden volver</Link>
      </div>
      {(error || leads.error) && <Notice error>{error || leads.error}</Notice>}
      {leads.data && <Funnel data={leads.data} />}
      <details className="panel">
        <summary>Agregar consulta</summary>
        <form onSubmit={create} className="stack">
          <Field label="Nombre">
            <input name="name" required maxLength={120} />
          </Field>
          <Field label="Teléfono con código de país">
            <input type="tel" name="phone" required placeholder="+595…" />
          </Field>
          <Field label="Origen">
            <select name="source">
              {Object.entries(sources).map(([key, value]) => (
                <option key={key} value={key}>
                  {value}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Próximo contacto">
            <input type="date" name="next" defaultValue={today} />
          </Field>
          <button className="primary" disabled={busy}>
            Guardar consulta
          </button>
        </form>
      </details>
      {leads.loading && <Loading />}
      {leads.data && (
        <div className="panel stack">
          <h2>Lista de consultas</h2>
          <Field label="Estado de la consulta">
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              {Object.entries(filters).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          {leads.data.items.length === 0 && (
            <Empty title="No hay consultas con este estado" />
          )}
          {leads.data.items.map((lead) => (
            <div className="list-item stack" key={lead.id}>
              <div className="row between wrap">
                <strong>{lead.name}</strong>
                <span>
                  {lead.attended_at
                    ? "Asistió"
                    : lead.closed_at
                      ? "Cerrada"
                      : lead.booked_at
                        ? "Reservó"
                        : lead.contacted_at
                          ? "Contactada"
                          : "Sin contactar"}
                  {lead.next_contact_on
                    ? " · Próximo contacto " + lead.next_contact_on
                    : ""}
                </span>
              </div>
              {!lead.closed_at && !lead.attended_at && (
                <div className="row wrap">
                  <a
                    href={"https://wa.me/" + lead.phone.slice(1)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Abrir WhatsApp ↗
                  </a>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void save({
                        lead: lead.id,
                        action: lead.booked_at
                          ? "attend"
                          : lead.contacted_at
                            ? "book"
                            : "contact",
                        next: lead.contacted_at ? null : shift(today, 1),
                      })
                    }
                  >
                    {lead.booked_at
                      ? "Asistió"
                      : lead.contacted_at
                        ? "Reservó"
                        : "Registrar contacto"}
                  </button>
                  {!lead.booked_at && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void save({
                          lead: lead.id,
                          action: "schedule",
                          next: shift(today, 1),
                        })
                      }
                    >
                      Pasar a mañana
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() =>
                      void save({ lead: lead.id, action: "close", next: null })
                    }
                  >
                    Cerrar consulta
                  </button>
                </div>
              )}
            </div>
          ))}
          {(page > 0 || (leads.data.total ?? 0) > 25) && (
            <div className="row wrap">
              <button disabled={page === 0} onClick={() => setPage(page - 1)}>
                Anterior
              </button>
              <span>Página {page + 1}</span>
              <button
                disabled={(page + 1) * 25 >= (leads.data.total ?? 0)}
                onClick={() => setPage(page + 1)}
              >
                Siguiente
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
