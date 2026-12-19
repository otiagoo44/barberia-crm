import { expect, test } from "@playwright/test";

test("Correo y contraseña admiten reintento y preservan el formulario", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/auth/signin", async (route) => {
    attempts++;
    expect(route.request().postDataJSON().email).toBe(
      "simulacion@example.invalid",
    );
    await route.fulfill(
      attempts === 1
        ? { status: 400, json: { error: "Revisá tu contraseña." } }
        : { json: { ok: true } },
    );
  });
  await page.goto("/login");
  await page
    .getByLabel("Correo electrónico")
    .fill("simulacion@example.invalid");
  await page.getByLabel("Contraseña").fill("Demo-ficticia-2026");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByText("Revisá tu contraseña.")).toBeVisible();
  await expect(page.getByLabel("Correo electrónico")).toHaveValue(
    "simulacion@example.invalid",
  );
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3007\/\?entrar=1$/);
  expect(attempts).toBe(2);
});

test("La llave de computadora completa el alta y verifica después del ingreso", async ({
  page,
  context,
}) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const bytes = Buffer.from("fixture-challenge-32-bytes------").toString(
    "base64url",
  );
  let credential = "";
  const checked: string[] = [];
  await page.route("**/api/auth/mfa/device-*", async (route) => {
    const action = new URL(route.request().url()).pathname.split("/").at(-1);
    const body = route.request().postDataJSON();
    if (action === "device-enroll")
      return route.fulfill({ json: { factor: "computer-fixture" } });
    if (action === "device-challenge") {
      expect(body.factor).toBe("computer-fixture");
      return route.fulfill({
        json: credential
          ? {
              type: "request",
              challenge: "challenge-authenticate",
              publicKey: {
                challenge: bytes,
                rpId: "localhost",
                userVerification: "required",
                allowCredentials: [{ type: "public-key", id: credential }],
              },
            }
          : {
              type: "create",
              challenge: "challenge-register",
              publicKey: {
                challenge: bytes,
                rp: { id: "localhost", name: "Barbería QA" },
                user: {
                  id: Buffer.from("auth-test-user").toString("base64url"),
                  name: "Esteban QA",
                  displayName: "Esteban QA",
                },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                authenticatorSelection: {
                  authenticatorAttachment: "platform",
                  userVerification: "required",
                },
              },
            },
      });
    }
    checked.push(body.type);
    if (body.type === "create") {
      expect(body.credential.response.attestationObject).toBeTruthy();
      credential = body.credential.id;
    } else {
      expect(body.credential.id).toBe(credential);
      expect(body.credential.response.signature).toBeTruthy();
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("http://localhost:3007/mfa");
  await Promise.all([
    page.waitForEvent("framenavigated", { timeout: 12000 }),
    page
      .getByRole("button", { name: "Agregar llave de esta computadora" })
      .click(),
  ]);
  expect(checked).toEqual(["create"]);
  await page.goto("http://localhost:3007/mfa?registered");
  await expect(
    page.getByRole("button", { name: "Verificar con esta computadora" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Verificar y continuar" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Verificar con esta computadora" })
    .click();
  await expect(page).toHaveURL(/localhost:3007\/$/);
  expect(checked).toEqual(["create", "request"]);
});
