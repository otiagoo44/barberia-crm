import { createRoot } from "react-dom/client";
import { AuthForm } from "../../src/features/auth/auth-form";
import { MfaForm } from "../../src/features/auth/mfa-form";
import { WorkspaceProvider } from "../../src/features/organizations/context";
import { Shell } from "../../src/components/shell";
import {
  Leads,
  WeeklyReview,
  OperationsHome,
} from "../../src/features/operations/operations";
import { Agenda } from "../../src/features/appointments/agenda";
import { Customers } from "../../src/features/customers/customers";
import { DayOverview } from "../../src/features/analytics/day-overview";
import { CheckoutDialog } from "../../src/features/finance/checkout";
import { FinancialDashboard } from "../../src/features/finance/dashboard";
import { PartnerDistributions } from "../../src/features/finance/partner-distributions";
import { Goals } from "../../src/features/goals/goals";
import { Configuration } from "../../src/features/configuration/configuration";
import { usePathname } from "./navigation";
import type { Workspace } from "../../src/lib/types";
const workspace: Workspace = {
  organization: {
    id: "org-qa",
    name: "Barbería · QA aislado",
    slug: window.location.pathname.endsWith("/cash-distributions")
      ? "1717-barberia"
      : "fixture-a",
    timezone: "Etc/UTC",
    currency: "PYG",
    brand_color: "#D7B56D",
    logo_url: null,
  },
  branches: [
    {
      id: "branch-qa",
      name: "Centro · QA",
      slug: "centro",
      timezone: "Etc/UTC",
      active: true,
    },
  ],
  role: "organization_owner",
  profileId: "user-qa",
  fullName: "Operador QA",
  platformAdmin: false,
  staffId: null,
};
function Screen() {
  const path = usePathname();
  if (path.endsWith("/cash-distributions"))
    return (
      <PartnerDistributions from="2026-01-01" to="2026-01-31" catalog={null} />
    );
  if (path.endsWith("/semana")) return <WeeklyReview />;
  if (path.endsWith("/consultas")) return <Leads />;
  if (path.endsWith("/operacion")) return <OperationsHome />;
  if (path.endsWith("/agenda")) return <Agenda />;
  if (path.endsWith("/clientes")) return <Customers />;
  if (path.endsWith("/metas")) return <Goals />;
  if (path.endsWith("/finanzas")) return <FinancialDashboard />;
  if (path.endsWith("/configuracion"))
    return <Configuration module="configuracion" />;
  if (path.endsWith("/servicios")) return <Configuration module="servicios" />;
  if (path.endsWith("/equipo")) return <Configuration module="equipo" />;
  if (path.endsWith("/manual-checkout"))
    return (
      <>
        <h1>Venta manual · QA aislado</h1>
        <CheckoutDialog branchId="branch-qa" onClose={() => {}} />
      </>
    );
  if (path.endsWith("/checkout"))
    return (
      <>
        <h1>Cobro · QA aislado</h1>
        <CheckoutDialog
          checkoutId="checkout-qa"
          branchId="branch-qa"
          onClose={() => {}}
        />
      </>
    );
  return (
    <section>
      <h1>Inicio · QA aislado</h1>
      <DayOverview />
    </section>
  );
}
function Fixture() {
  const path = usePathname();
  if (path === "/login")
    return (
      <main id="content" className="auth-page">
        <AuthForm />
      </main>
    );
  if (path === "/mfa") {
    const registered = new URLSearchParams(window.location.search).has(
      "registered",
    );
    return (
      <main id="content" className="auth-page">
        <MfaForm
          level={registered ? "aal1" : "aal2"}
          factors={[
            { id: "simulated-totp", name: "Autenticador", status: "verified" },
          ]}
          devices={
            registered
              ? [
                  {
                    id: "computer-fixture",
                    name: "Llave de prueba",
                    status: "verified",
                  },
                ]
              : []
          }
          deviceEnabled
          failed={false}
        />
      </main>
    );
  }
  return (
    <WorkspaceProvider workspace={workspace}>
      <Shell>
        <Screen />
      </Shell>
    </WorkspaceProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
