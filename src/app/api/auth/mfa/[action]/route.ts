import { z } from "zod";
import { requireIdentity } from "@/lib/auth";
import { correlationId, fail, HttpError, readJson, response } from "@/lib/http";

export const dynamic = "force-dynamic";
function providerFailure(
  error: { code?: string; status?: number } | null,
  requestId: string,
): never {
  const code = error?.code;
  console.warn(
    JSON.stringify({
      level: "warn",
      request_id: requestId,
      event: "auth.mfa_failed",
      provider_code:
        code && /^[a-z0-9_]{1,60}$/i.test(code) ? code : "unavailable",
    }),
  );
  throw new HttpError(error?.status === 429 ? 429 : 400, "mfa_failed");
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  const id = correlationId(request);
  try {
    const { action } = await params;
    const raw = await readJson(
      request,
      action === "device-verify" ? 16384 : 2048,
    );
    const { db, security } = await requireIdentity();
    const webAuthn = action.startsWith("device-");
    if (webAuthn) {
      if (process.env.AUTH_DEVICE_MFA !== "true")
        throw new HttpError(404, "not_found");
      const origin = new URL(process.env.APP_URL ?? "");
      const rp = { rpId: origin.hostname, rpOrigins: [origin.origin] };
      if (action === "device-enroll") {
        if (security.level !== "aal2") throw new HttpError(403, "mfa_required");
        const result = await db.auth.mfa.enroll({
          factorType: "webauthn",
          friendlyName: "Llave de computadora",
        });
        if (result.error) providerFailure(result.error, id);
        return response({ factor: result.data.id }, id);
      }
      if (action === "device-challenge") {
        const p = z.object({ factor: z.uuid() }).strict().parse(raw);
        const result = await db.auth.mfa.challenge({
          factorId: p.factor,
          webauthn: rp,
        });
        if (result.error) providerFailure(result.error, id);
        if (result.data.type !== "webauthn")
          throw new HttpError(400, "mfa_failed");
        const { type, credential_options } = result.data.webauthn;
        if (type === "create" && security.level !== "aal2")
          throw new HttpError(403, "mfa_required");
        const options = JSON.parse(
          JSON.stringify(credential_options, (_, value) =>
            value instanceof ArrayBuffer
              ? Buffer.from(value).toString("base64url")
              : value,
          ),
        );
        const publicKey = options.publicKey;
        if (type === "create") {
          publicKey.authenticatorSelection = {
            ...publicKey.authenticatorSelection,
            authenticatorAttachment: "platform",
            userVerification: "required",
          };
        } else publicKey.userVerification = "required";
        return response({ challenge: result.data.id, type, publicKey }, id);
      }
      if (action === "device-verify") {
        const p = z
          .object({
            factor: z.uuid(),
            challenge: z.uuid(),
            type: z.enum(["create", "request"]),
            credential: z.record(z.string(), z.unknown()),
          })
          .strict()
          .parse(raw);
        if (p.type === "create" && security.level !== "aal2")
          throw new HttpError(403, "mfa_required");
        // The SDK forwards standard WebAuthn JSON through this serializer and
        // installs the upgraded Supabase session only after Auth verifies it.
        const credential = {
          toJSON: () => p.credential,
        } as unknown as PublicKeyCredential;
        const result = await db.auth.mfa.verify({
          factorId: p.factor,
          challengeId: p.challenge,
          webauthn: {
            ...rp,
            type: p.type,
            credential_response: credential,
          } as Extract<
            Parameters<typeof db.auth.mfa.verify>[0],
            { webauthn: unknown }
          >["webauthn"],
        });
        if (result.error) providerFailure(result.error, id);
        return response({ ok: true }, id);
      }
      throw new HttpError(404, "not_found");
    }
    if (action === "enroll") {
      const p = z
        .object({ name: z.string().trim().min(1).max(60) })
        .strict()
        .parse(raw);
      const factors = await db.auth.mfa.listFactors();
      if (factors.error) providerFailure(factors.error, id);
      if (
        factors.data.all.some((f) => f.status === "verified") &&
        security.level !== "aal2"
      )
        throw new HttpError(403, "mfa_required");
      const { data, error } = await db.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: p.name,
        issuer: "Barbería OS",
      });
      if (error) providerFailure(error, id);
      return response(
        { id: data.id, qr: data.totp.qr_code, secret: data.totp.secret },
        id,
      );
    }
    if (action === "verify") {
      const p = z
        .object({ factor: z.uuid(), code: z.string().regex(/^\d{6}$/) })
        .strict()
        .parse(raw);
      const { error } = await db.auth.mfa.challengeAndVerify({
        factorId: p.factor,
        code: p.code,
      });
      if (error) providerFailure(error, id);
      return response({ ok: true }, id);
    }
    if (action === "unenroll") {
      const p = z.object({ factor: z.uuid() }).strict().parse(raw);
      const { data, error } = await db.auth.mfa.listFactors();
      if (error) providerFailure(error, id);
      const target = data.all.find((f) => f.id === p.factor);
      if (!target) throw new HttpError(404, "not_found");
      if (target.status === "verified") {
        if (security.level !== "aal2") throw new HttpError(403, "mfa_required");
        if (
          security.required &&
          data.all.filter((f) => f.status === "verified").length < 2
        )
          throw new HttpError(409, "mfa_last_factor");
      }
      const result = await db.auth.mfa.unenroll({ factorId: p.factor });
      if (result.error) providerFailure(result.error, id);
      return response({ ok: true }, id);
    }
    throw new HttpError(404, "not_found");
  } catch (error) {
    return fail(error, id);
  }
}
