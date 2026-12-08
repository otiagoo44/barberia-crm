import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const sample = {
  ledger: {
    totals: {
      income_minor: "1834000",
      expense_minor: "1490000",
      balance_before_fees_minor: "344000",
      unknown_fees: 0,
    },
    methods: [
      {
        payment_method_id: "cash",
        payment_method: "Efectivo",
        income_minor: "1834000",
        expense_minor: "1490000",
      },
    ],
    items: [
      {
        id: "item",
        local_date: "2026-11-30",
        concept: "Servicio de prueba",
        balance_minor: "344000",
      },
    ],
  },
  cards: { count: 1, gross_pending_minor: "40000" },
  cash: [
    {
      id: "cash-fixture",
      local_date: "2026-11-30",
      expected_cash_minor: 50000,
      actual_cash_minor: 49000,
      difference_minor: -1000,
      status: "closed",
    },
  ],
};
test("Cierre semanal accesible en móvil y escritorio", async ({ page }) => {
  let reviewed = false;
  await page.route("**/api/operacion**", async (route) => {
    if (route.request().method() === "POST") {
      expect(
        route.request().postDataJSON().snapshot.totals
          .balance_before_fees_minor,
      ).toBe("344000");
      reviewed = true;
      return route.fulfill({ json: { reviewed_at: "2026-12-07" } });
    }
    return route.fulfill({
      json: {
        ...sample,
        review: reviewed
          ? {
              snapshot: {
                methods: sample.ledger.methods,
                totals: sample.ledger.totals,
              },
              reviewed_at: "2026-12-07",
            }
          : null,
      },
    });
  });
  await page.goto("/fixture-a/semana");
  await expect(page.getByRole("heading", { name: "Mi semana" })).toBeVisible();
  await expect(page.getByText(/Diferencia.*1.000/)).toBeVisible();
  await expect(
    page.getByText(/cobros con tarjeta por conciliar.*40.000/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Guardar revisión" }).click();
  await expect(page.getByText("Revisión guardada.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Guardar revisión" }),
  ).toBeDisabled();
  await page.screenshot({
    path: test.info().outputPath("semana-escritorio.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Mi semana" })).toBeVisible();
  const fits = await page
    .locator("main")
    .evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(fits).toBe(true);
  const results = await new AxeBuilder({ page }).include("main").analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  await page.screenshot({
    path: test.info().outputPath("semana-movil.png"),
    fullPage: true,
  });
});
test("Embudo y próximo paso de una consulta", async ({ page }) => {
  let contactedAt: string | null = null;
  await page.route("**/api/operacion**", async (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON().action).toBe("contact");
      contactedAt = "2026-12-07";
      return route.fulfill({ json: { id: "lead" } });
    }
    return route.fulfill({
      json: {
        counts: [10, contactedAt ? 6 : 5, 4, 2],
        items: [
          {
            id: "lead",
            name: "Consulta de prueba",
            phone: "+595981000001",
            contacted_at: contactedAt,
          },
        ],
      },
    });
  });
  await page.goto("/fixture-a/consultas");
  await expect(
    page.getByRole("heading", { name: "Consultas y seguimiento" }),
  ).toBeVisible();
  await expect(page.getByText("Mayor caída:", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Registrar contacto" }).click();
  await expect(
    page.getByRole("button", { name: "Reservó", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("consultas.png"),
    fullPage: true,
  });
});
