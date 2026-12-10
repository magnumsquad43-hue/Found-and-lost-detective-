import { NextRequest, NextResponse } from "next/server";
import type { Part } from "@google/genai";
import { runMatchmaker } from "@/lib/agents/matchmaker-service";
import {
  GEMINI_FLASH_MODEL,
  generateEmbedding,
  getGenAIClient,
  Type,
} from "@/lib/gemini";
import {
  getSupabaseServerClient,
  type HiddenTrait,
  type ItemType,
} from "@/lib/supabase";

export const maxDuration = 60;

interface ProfilerRequestBody {
  type: ItemType;
  user_id: string;
  category: string;
  description: string;
  imageBase64?: string;
  mimeType?: string;
  zone_name: string;
  zone_lat: number;
  zone_lng: number;
  event_timestamp?: string;
}

interface ProfilerExtraction {
  is_ambiguous: boolean;
  clarifying_tags: string[];
  public_features: string;
  hidden_traits: HiddenTrait[];
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as ProfilerRequestBody;

    if (
      !body ||
      (body.type !== "LOST" && body.type !== "FOUND") ||
      !body.user_id ||
      !body.category ||
      !body.description ||
      !body.zone_name ||
      typeof body.zone_lat !== "number" ||
      typeof body.zone_lng !== "number"
    ) {
      return NextResponse.json(
        {
          error:
            "Missing required fields: type ('LOST'|'FOUND'), user_id, category, description, zone_name, zone_lat, zone_lng.",
        },
        { status: 400 }
      );
    }

    const ai = getGenAIClient();
    const parts: Part[] = [
      {
        text: `You are Agent 1 (Multimodal Profiler) for a campus Lost & Found Detective system.
Analyze the submitted ${body.type} item report.

Category: ${body.category}
User Description: ${body.description}
Zone: ${body.zone_name}

Instructions:
1. is_ambiguous: Set true if the image is blurry/unclear OR the text description is too generic to identify reliably (e.g., "black bag", "silver laptop", "keys", "water bottle" without brand/color/distinctive features). Otherwise false.
2. clarifying_tags: If is_ambiguous is true, provide EXACTLY 3 concise quick-tap refinement chips (e.g., ["Brand/Logo", "Distinctive Color/Trim", "Visible Damage/Sticker"]). If is_ambiguous is false, return [].
3. public_features: Write a clear, safe public summary of externally visible features (item type, brand, general color, form factor) WITHOUT revealing secret identifiers, serial numbers, internal contents, personal engravings, or hidden marks.
4. hidden_traits: ${
          body.type === "FOUND"
            ? "Extract specific verifiable secret traits from the text and/or image (scratches, engravings, stickers, keychains, internal contents, dents, lockscreen/case marks) as { category, secret_value }. Keep category short snake_case (e.g., 'engraving', 'sticker_mark', 'internal_contents', 'hinge_scratch')."
            : "This is a LOST report. Return an empty array [] for hidden_traits."
        }`,
      },
    ];

    if (body.imageBase64 && body.imageBase64.trim().length > 0) {
      const cleanBase64 = body.imageBase64.replace(
        /^data:[^;]+;base64,/,
        ""
      );
      parts.push({
        inlineData: {
          data: cleanBase64,
          mimeType: body.mimeType || "image/jpeg",
        },
      });
    }

    const extractionResponse = await ai.models.generateContent({
      model: GEMINI_FLASH_MODEL,
      contents: [{ role: "user", parts }],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            is_ambiguous: {
              type: Type.BOOLEAN,
              description:
                "True if image is blurry or description is overly generic.",
            },
            clarifying_tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "3 quick-tap refinement chips if ambiguous, else [].",
            },
            public_features: {
              type: Type.STRING,
              description:
                "Safe public description without secret identifiers.",
            },
            hidden_traits: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  category: { type: Type.STRING },
                  secret_value: { type: Type.STRING },
                },
                required: ["category", "secret_value"],
              },
              description:
                "Secret verification traits (ONLY populated for FOUND items; [] for LOST).",
            },
          },
          required: [
            "is_ambiguous",
            "clarifying_tags",
            "public_features",
            "hidden_traits",
          ],
        },
      },
    });

    const rawText = extractionResponse.text;
    if (!rawText) {
      throw new Error("Gemini Profiler returned empty response.");
    }

    const parsed = JSON.parse(rawText) as ProfilerExtraction;

    const clarifyingTags = parsed.is_ambiguous
      ? (parsed.clarifying_tags || []).slice(0, 3)
      : [];

    const hiddenTraits: HiddenTrait[] =
      body.type === "FOUND" ? parsed.hidden_traits || [] : [];

    const publicFeatures =
      parsed.public_features?.trim() || body.description.trim();

    const embeddingVector = await generateEmbedding(
      `${body.category}: ${publicFeatures}`
    );

    const supabase = getSupabaseServerClient();
    const initialStatus = body.type === "FOUND" ? "INDEXED" : "SEARCHING";
    const eventTimestamp = body.event_timestamp || new Date().toISOString();

    const { data: insertedItem, error: insertError } = await supabase
      .from("items")
      .insert({
        type: body.type,
        user_id: body.user_id,
        category: body.category,
        public_features: publicFeatures,
        hidden_traits: hiddenTraits,
        embedding: JSON.stringify(embeddingVector),
        zone_name: body.zone_name,
        zone_lat: body.zone_lat,
        zone_lng: body.zone_lng,
        event_timestamp: eventTimestamp,
        status: initialStatus,
      })
      .select("*")
      .single();

    if (insertError || !insertedItem) {
      throw new Error(
        `Failed to insert item into blackboard: ${insertError?.message}`
      );
    }

    // Immediately trigger Agent 2 (/api/agents/matchmaker) with the new item.id
    let matchmakerResult;
    try {
      const matchmakerUrl = new URL("/api/agents/matchmaker", request.url);
      const matchRes = await fetch(matchmakerUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_id: insertedItem.id }),
      });

      if (matchRes.ok) {
        matchmakerResult = await matchRes.json();
      } else {
        matchmakerResult = await runMatchmaker(insertedItem.id);
      }
    } catch {
      matchmakerResult = await runMatchmaker(insertedItem.id);
    }

    return NextResponse.json(
      {
        item: insertedItem,
        extraction: {
          is_ambiguous: Boolean(parsed.is_ambiguous),
          clarifying_tags: clarifyingTags,
          public_features: publicFeatures,
          hidden_traits_count: hiddenTraits.length,
        },
        matchmaker: matchmakerResult,
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Profiler agent failed.";
    console.error("[Agent 1 Profiler Error]:", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
