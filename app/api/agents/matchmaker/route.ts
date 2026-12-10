import { NextRequest, NextResponse } from "next/server";
import { runMatchmaker } from "@/lib/agents/matchmaker-service";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { item_id?: string };
    const itemId = body?.item_id;

    if (!itemId) {
      return NextResponse.json(
        { error: "item_id is required." },
        { status: 400 }
      );
    }

    const result = await runMatchmaker(itemId);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Matchmaker agent failed.";
    console.error("[Agent 2 Matchmaker Error]:", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
