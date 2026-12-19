"use client";
import { useState } from "react";
import { Field, Notice } from "@/components/ui";
import { useResource } from "@/lib/client";
import { amountLabel, money, type FinanceRow } from "@/features/finance/client";
import type { SheetWeek } from "@/features/finance/sheet-week";

export function CompareSheet({
  url,
  totals,
  currency,
}: {
  url: string;
  totals: FinanceRow;
  currency: string;
}) {
  const [show, setShow] = useState(false);
  const { data, loading, error, reload } = useResource<SheetWeek>(
    show ? url : null,
  );
  const format = (value: string | bigint) =>
    money(currency === "PYG" ? value : Number(value), currency);
  const comparable =
    data &&
    !data.invalid.length &&
    data.count > 0 &&
    [totals.income_minor, totals.expense_minor].every((value) =>
      typeof value === "number"
        ? Number.isSafeInteger(value)
        : typeof value === "string" && /^-?\d+$/.test(value),
    );
  const income = comparable
    ? BigInt(data.income) - BigInt(String(totals.income_minor))
    : null;
  const expense = comparable
    ? BigInt(data.expense) - BigInt(String(totals.expense_minor))
    : null;
  return (
    <div className="panel stack">
      <div className="row between wrap">
        <div>
          <h2>Google Sheets</h2>
          <p className="muted">Consultá la semana sin importar movimientos.</p>
        </div>
        <button
          type="button"
          className="primary"
          disabled={loading}
          aria-busy={loading}
          onClick={() => (show ? reload() : setShow(true))}
        >
          {loading
            ? "Leyendo planilla…"
            : show
              ? "Volver a comparar"
              : "Comparar con la planilla"}
        </button>
      </div>
      {error && <Notice error>{error}</Notice>}
      {data && (
        <div className="stack" aria-live="polite">
          {!!data.invalid.length && (
            <Notice error>
              Comparación incompleta. Revisá fecha, tipo, importe y medio de
              pago en las filas {data.invalid.slice(0, 10).join(", ")}
              {data.invalid.length > 10
                ? " y otras " + (data.invalid.length - 10)
                : ""}
              . Las filas sin fecha válida no se pueden asignar a una semana.
            </Notice>
          )}
          {data.count === 0 ? (
            <p>Sin movimientos válidos en la planilla para esa semana.</p>
          ) : (
            <>
              <strong>
                {data.count} movimientos válidos en Registro Diario
              </strong>
              <div className="ops-funnel">
                <div>
                  Ingreso en planilla<strong>{format(data.income)}</strong>
                </div>
                <div>
                  Egreso en planilla<strong>{format(data.expense)}</strong>
                </div>
                <div>
                  Saldo en planilla<strong>{format(data.balance)}</strong>
                </div>
              </div>
              {income !== null &&
                expense !== null &&
                (income === 0n && expense === 0n ? (
                  <p>
                    Coinciden los totales de ingresos y egresos. Revisá también
                    cada medio de pago.
                  </p>
                ) : (
                  <p>
                    Planilla menos CRM · Ingresos {format(income)} · Egresos{" "}
                    {format(expense)}
                  </p>
                ))}
              {data.methods.map((m) => (
                <div key={m.name} className="row between wrap">
                  <strong>{m.name}</strong>
                  <span>Ingreso {format(m.income)}</span>
                  <span>Egreso {format(m.expense)}</span>
                </div>
              ))}
              <small>
                Se muestra el saldo antes de comisiones. Guardar la revisión
                conserva solo los movimientos del CRM.
              </small>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ReturnEstimate({ currency }: { currency: string }) {
  const [values, setValues] = useState(["", "", "", ""]);
  const [sales, variable, saving, cost] = values.map(Number);
  const valid = values.every((value) => /^\d{0,13}$/.test(value));
  const net = sales - variable + saving - cost;
  return (
    <details className="panel">
      <summary>Estimar el retorno del CRM (ROI)</summary>
      <div className="stack">
        <p>
          Incluí solo lo que recuperaste gracias al seguimiento en esta semana.
          Usá el costo del sistema para el mismo período. Los importes quedan en
          esta pantalla hasta cambiar de semana o salir.
        </p>
        <small>
          {amountLabel(currency)} · Usá números enteros sin separadores.
        </small>
        <div className="ops-funnel">
          {[
            "Ventas recuperadas",
            "Costos de esas ventas",
            "Ahorro de tiempo en dinero (opcional)",
            "Costo semanal del CRM",
          ].map((label, i) => (
            <Field label={label} key={label}>
              <input
                inputMode="numeric"
                autoComplete="off"
                maxLength={14}
                value={values[i]}
                onChange={(e) =>
                  setValues(
                    values.map((v, j) => (j === i ? e.target.value : v)),
                  )
                }
              />
            </Field>
          ))}
        </div>
        <div role="status">
          {!valid ? (
            "Revisá los importes. Ingresá hasta 13 dígitos por campo."
          ) : !values[0] || !values[1] || !values[3] ? (
            "Completá ventas, costos y precio del CRM. Usá 0 si corresponde."
          ) : (
            <>
              <strong>Beneficio neto estimado {money(net, currency)}</strong>
              <p>
                {cost
                  ? "ROI estimado " +
                    new Intl.NumberFormat("es-PY", {
                      style: "percent",
                      maximumFractionDigits: 1,
                    }).format(net / cost)
                  : "Sin costo del CRM no se calcula el porcentaje."}
              </p>
            </>
          )}
        </div>
        <small>
          El retorno divide el beneficio neto por el costo del CRM. El cálculo
          no genera asientos en Caja.
        </small>
      </div>
    </details>
  );
}
