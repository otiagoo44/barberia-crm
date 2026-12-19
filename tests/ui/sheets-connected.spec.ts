import { expect, test } from "@playwright/test";

test("La planilla conectada muestra cambios previos sin cargar el histórico", async ({
  page,
}) => {
  const actions: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const resource = new URL(route.request().url()).pathname.split("/").at(-1);
    if (resource === "import") {
      const input = route.request().postDataJSON();
      actions.push(input);
      return route.fulfill({
        json: { rows: [], already_imported: 4, changed_rows: [6] },
      });
    }
    if (resource === "catalog") {
      return route.fulfill({
        json: {
          payment_methods: [],
          items: [],
          services: [],
          staff: [],
          categories: [],
          fee_rules: [],
          commission_rules: [],
          settings: null,
        },
      });
    }
    return route.fulfill({ json: { totals: {}, methods: [], items: [] } });
  });
  await page.goto("/fixture-a/finanzas?importar=1");
  const dialog = page.getByRole("dialog", {
    name: "Importar Excel / Google Sheets",
  });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Usar la planilla conectada" })
    .click();
  await dialog
    .getByRole("button", { name: "Analizar archivo", exact: true })
    .click();
  await expect(dialog.getByText("4 filas ya importadas.")).toBeVisible();
  await expect(dialog.getByText(/Revisá las filas 6/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /Confirmar importación/ }),
  ).toBeDisabled();
  expect(actions).toEqual([
    expect.objectContaining({ action: "preview", sheet: true, dry_run: true }),
  ]);
});
