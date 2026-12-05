"use server";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createPublicClient } from "@/lib/supabase/public";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import { PRIVACY } from "@/lib/policies";

export type RespondResult =
  | { ok: true; result: "accepted"; bookingNo: string }
  | { ok: true; result: "declined" }
  | { ok: false };

// checkbox wording v1 + the privacy policy it links to (050 consent_records)
const CONSENT_TEXT_VERSION = `v1/${PRIVACY.version}`;

export async function respondProposal(
  token: string,
  nonce: string,
  action: "accept" | "decline",
  note?: string,
  consent?: boolean,
): Promise<RespondResult> {
  if (
    (action !== "accept" && action !== "decline") ||
    typeof token !== "string" ||
    typeof nonce !== "string"
  ) {
    return { ok: false };
  }

  // Durable per-IP and per-token limits (migration 014). A limited call gets
  // the same generic failure as every other error — no signal to probe with.
  // The token is keyed by its SHA-256: the raw link must never be stored.
  const ip = clientIp(await headers());
  const [ipOk, tokenOk] = await Promise.all([
    hitRateLimit(`proposal-ip:${ip}`, 60, 20),
    hitRateLimit(`proposal-token:${createHash("sha256").update(token).digest("hex")}`, 60, 10),
  ]);
  if (!ipOk || !tokenOk) return { ok: false };

  const supabase = createPublicClient();
  // The DB is the consent gate (accept raises without it) — the client-side
  // checkbox is UX only.
  const { data, error } = await supabase.rpc("public_respond_proposal", {
    p_token: token,
    p_nonce: nonce,
    p_action: action,
    p_note: note && note.trim() !== "" ? note.trim() : null,
    p_consent: consent === true,
    p_consent_version: action === "accept" ? CONSENT_TEXT_VERSION : null,
  });

  // All failure modes (expired / revoked / replayed / unknown) collapse into
  // one generic outcome — never leak which.
  if (error || !data) return { ok: false };

  const payload = data as { result?: string; booking_no?: string };
  if (payload.result === "accepted" && payload.booking_no) {
    return { ok: true, result: "accepted", bookingNo: payload.booking_no };
  }
  if (payload.result === "declined") {
    return { ok: true, result: "declined" };
  }
  return { ok: false };
}
