import crypto from "node:crypto";
import { selectNearestSafeZone } from "@/lib/scoring";
import { getSupabaseServerClient, type ClaimRow } from "@/lib/supabase";

export type LogisticsAction = "SCAN_DROPOFF" | "VERIFY_PICKUP";

function mintDropoffQr(): string {
  const code = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `DROP-${code}`;
}

function mintPickupOtp(): string {
  const num = crypto.randomInt(100000, 1000000);
  return String(num);
}

export async function initializeRecoveryLogistics(claimId: string): Promise<{
  claim: ClaimRow;
  safe_zone_name: string;
  midpoint: { lat: number; lng: number };
  distance_to_desk_meters: number;
  dropoff_qr: string;
  pickup_otp: string;
}> {
  const supabase = getSupabaseServerClient();

  const { data: claim, error: claimErr } = await supabase
    .from("claims")
    .select("*")
    .eq("id", claimId)
    .single();

  if (claimErr || !claim) {
    throw new Error(`Claim ${claimId} not found.`);
  }

  if (claim.status !== "VERIFIED") {
    const err = new Error(
      `State gate violation: Logistics requires claim.status === 'VERIFIED', got '${claim.status}'.`
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const { data: items, error: itemsErr } = await supabase
    .from("items")
    .select("id, zone_lat, zone_lng, zone_name")
    .in("id", [claim.lost_item_id, claim.found_item_id]);

  if (itemsErr || !items || items.length < 2) {
    throw new Error("Could not load lost and found item coordinates.");
  }

  const lostItem = items.find((i) => i.id === claim.lost_item_id)!;
  const foundItem = items.find((i) => i.id === claim.found_item_id)!;

  const { zone, midpoint, distanceMeters } = selectNearestSafeZone(
    lostItem.zone_lat,
    lostItem.zone_lng,
    foundItem.zone_lat,
    foundItem.zone_lng
  );

  const dropoffQr = mintDropoffQr();
  const pickupOtp = mintPickupOtp();

  const updatedHistory = [
    ...(Array.isArray(claim.chat_history) ? claim.chat_history : []),
    {
      role: "system" as const,
      content: `Agent 4 Logistics assigned safe drop-off desk "${zone.deskName}" (${distanceMeters}m from midpoint). Minted QR ${dropoffQr} & 6-digit Pickup OTP.`,
      timestamp: new Date().toISOString(),
    },
  ];

  const { data: updatedClaim, error: updateErr } = await supabase
    .from("claims")
    .update({
      safe_zone_name: zone.deskName,
      dropoff_qr: dropoffQr,
      pickup_otp: pickupOtp,
      status: "AWAITING_DROPOFF",
      chat_history: updatedHistory,
    })
    .eq("id", claim.id)
    .eq("status", "VERIFIED")
    .select("*")
    .single();

  if (updateErr || !updatedClaim) {
    throw new Error(
      `Failed to transition claim to AWAITING_DROPOFF: ${updateErr?.message}`
    );
  }

  return {
    claim: updatedClaim,
    safe_zone_name: zone.deskName,
    midpoint,
    distance_to_desk_meters: distanceMeters,
    dropoff_qr: dropoffQr,
    pickup_otp: pickupOtp,
  };
}

export async function handleDeskScanAction(
  claimId: string,
  action: LogisticsAction,
  code: string
): Promise<{ claim: ClaimRow; message: string }> {
  const supabase = getSupabaseServerClient();

  const { data: claim, error: claimErr } = await supabase
    .from("claims")
    .select("*")
    .eq("id", claimId)
    .single();

  if (claimErr || !claim) {
    throw new Error(`Claim ${claimId} not found.`);
  }

  const normalizedCode = (code || "").trim();

  if (action === "SCAN_DROPOFF") {
    if (claim.status !== "AWAITING_DROPOFF") {
      const err = new Error(
        `State gate violation: SCAN_DROPOFF requires status 'AWAITING_DROPOFF', got '${claim.status}'.`
      );
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    if (!claim.dropoff_qr || normalizedCode.toUpperCase() !== claim.dropoff_qr.toUpperCase()) {
      const err = new Error("Invalid Drop-Off QR code.");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const updatedHistory = [
      ...(Array.isArray(claim.chat_history) ? claim.chat_history : []),
      {
        role: "system" as const,
        content: `Finder drop-off QR (${claim.dropoff_qr}) scanned at ${claim.safe_zone_name || "Campus Desk"}. Item is now AT_DESK.`,
        timestamp: new Date().toISOString(),
      },
    ];

    const { data: updatedClaim, error: updateErr } = await supabase
      .from("claims")
      .update({
        status: "AT_DESK",
        chat_history: updatedHistory,
      })
      .eq("id", claim.id)
      .select("*")
      .single();

    if (updateErr || !updatedClaim) {
      throw new Error(`Failed to update claim to AT_DESK: ${updateErr?.message}`);
    }

    return {
      claim: updatedClaim,
      message: `Item checked in at ${claim.safe_zone_name}. Ready for owner OTP pickup.`,
    };
  }

  if (action === "VERIFY_PICKUP") {
    if (claim.status !== "AT_DESK") {
      const err = new Error(
        `State gate violation: VERIFY_PICKUP requires status 'AT_DESK', got '${claim.status}'.`
      );
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    if (!claim.pickup_otp || normalizedCode !== claim.pickup_otp) {
      const err = new Error("Invalid 6-digit Pickup OTP.");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const updatedHistory = [
      ...(Array.isArray(claim.chat_history) ? claim.chat_history : []),
      {
        role: "system" as const,
        content: `Owner pickup OTP verified at ${claim.safe_zone_name || "Campus Desk"}. Claim & both items marked RECOVERED.`,
        timestamp: new Date().toISOString(),
      },
    ];

    const { data: updatedClaim, error: updateErr } = await supabase
      .from("claims")
      .update({
        status: "RECOVERED",
        chat_history: updatedHistory,
      })
      .eq("id", claim.id)
      .select("*")
      .single();

    if (updateErr || !updatedClaim) {
      throw new Error(`Failed to update claim to RECOVERED: ${updateErr?.message}`);
    }

    const { error: itemsErr } = await supabase
      .from("items")
      .update({ status: "RECOVERED" })
      .in("id", [claim.lost_item_id, claim.found_item_id]);

    if (itemsErr) {
      throw new Error(`Failed to mark items RECOVERED: ${itemsErr.message}`);
    }

    return {
      claim: updatedClaim,
      message: "Owner OTP verified. Both lost and found items marked RECOVERED.",
    };
  }

  const err = new Error(`Unsupported logistics action: ${String(action)}`);
  (err as Error & { statusCode?: number }).statusCode = 400;
  throw err;
}
