import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = getSupabaseServerClient();

    const [itemsRes, claimsRes] = await Promise.all([
      supabase
        .from("items")
        .select(
          "id, type, user_id, category, public_features, hidden_traits, zone_name, zone_lat, zone_lng, event_timestamp, status, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("claims")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);

    if (itemsRes.error) {
      throw new Error(itemsRes.error.message);
    }
    if (claimsRes.error) {
      throw new Error(claimsRes.error.message);
    }

    return NextResponse.json({
      items: itemsRes.data || [],
      claims: claimsRes.data || [],
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to fetch blackboard.";
    return NextResponse.json({ error: message, items: [], claims: [] }, { status: 500 });
  }
}
