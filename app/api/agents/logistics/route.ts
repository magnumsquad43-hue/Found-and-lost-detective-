import { NextRequest, NextResponse } from "next/server";
import {
  handleDeskScanAction,
  initializeRecoveryLogistics,
  type LogisticsAction,
} from "@/lib/agents/logistics-service";

export const maxDuration = 60;

interface LogisticsRequestBody {
  claim_id?: string;
  action?: LogisticsAction;
  code?: string;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as LogisticsRequestBody;
    const claimId = body?.claim_id;

    if (!claimId) {
      return NextResponse.json(
        { error: "claim_id is required." },
        { status: 400 }
      );
    }

    if (body.action) {
      if (body.action !== "SCAN_DROPOFF" && body.action !== "VERIFY_PICKUP") {
        return NextResponse.json(
          { error: "action must be 'SCAN_DROPOFF' or 'VERIFY_PICKUP'." },
          { status: 400 }
        );
      }

      if (!body.code) {
        return NextResponse.json(
          { error: "code is required for desk scan actions." },
          { status: 400 }
        );
      }

      const result = await handleDeskScanAction(claimId, body.action, body.code);
      return NextResponse.json(result, { status: 200 });
    }

    const result = await initializeRecoveryLogistics(claimId);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    const statusCode =
      (error as Error & { statusCode?: number }).statusCode || 500;
    const message =
      error instanceof Error ? error.message : "Logistics agent failed.";
    console.error("[Agent 4 Logistics Error]:", error);
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
