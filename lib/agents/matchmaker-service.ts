import { GEMINI_FLASH_MODEL, getGenAIClient, generateEmbedding, Type } from "@/lib/gemini";
import {
  calculateDeterministicScore,
  calculateDeterministicScoreBreakdown,
  haversineMeters,
} from "@/lib/scoring";
import {
  getSupabaseServerClient,
  type ClaimRow,
  type ItemRow,
  type MatchedItemCandidate,
} from "@/lib/supabase";

export interface MatchCandidateResult {
  candidate_id: string;
  lost_item_id: string;
  found_item_id: string;
  visual_similarity: number;
  visual_reasoning: string;
  haversine_meters: number;
  hours_elapsed: number;
  total_score: number;
  breakdown: ReturnType<typeof calculateDeterministicScoreBreakdown>;
  claim_created: boolean;
  claim?: ClaimRow;
}

async function computeVisualSimilarity(
  lostItem: Pick<ItemRow, "category" | "public_features" | "zone_name">,
  foundItem: Pick<ItemRow, "category" | "public_features" | "zone_name">
): Promise<{ visual_similarity: number; reasoning: string }> {
  const ai = getGenAIClient();

  const response = await ai.models.generateContent({
    model: GEMINI_FLASH_MODEL,
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Compare these two campus Lost & Found item profiles using ONLY their public descriptions. Return a visual/feature similarity score from 0 to 100.

LOST ITEM:
- Category: ${lostItem.category}
- Public Features: ${lostItem.public_features}
- Zone: ${lostItem.zone_name}

FOUND ITEM:
- Category: ${foundItem.category}
- Public Features: ${foundItem.public_features}
- Zone: ${foundItem.zone_name}

Score guidelines:
- 85-100: Strong match in item type, color, brand/model, and visible distinguishing traits.
- 60-84: Compatible item type and color/size, no contradictions, some missing details.
- 0-59: Clear contradictions (different brand, color, form factor) or unlikely match.`,
          },
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          visual_similarity: {
            type: Type.NUMBER,
            description: "Similarity score from 0 to 100.",
          },
          reasoning: {
            type: Type.STRING,
            description: "Brief explanation of feature alignment or mismatch.",
          },
        },
        required: ["visual_similarity", "reasoning"],
      },
    },
  });

  const text = response.text;
  if (!text) {
    return { visual_similarity: 0, reasoning: "No LLM response received." };
  }

  const parsed = JSON.parse(text) as {
    visual_similarity: number;
    reasoning: string;
  };

  const clamped = Math.min(100, Math.max(0, Number(parsed.visual_similarity) || 0));
  return {
    visual_similarity: clamped,
    reasoning: parsed.reasoning || "",
  };
}

export async function runMatchmaker(itemId: string): Promise<{
  source_item_id: string;
  candidates_evaluated: number;
  claims_created: number;
  results: MatchCandidateResult[];
}> {
  const supabase = getSupabaseServerClient();

  const { data: sourceItem, error: fetchError } = await supabase
    .from("items")
    .select("*")
    .eq("id", itemId)
    .single();

  if (fetchError || !sourceItem) {
    throw new Error(
      `Failed to load item ${itemId}: ${fetchError?.message || "Not found"}`
    );
  }

  let queryEmbedding: string;
  if (typeof sourceItem.embedding === "string" && sourceItem.embedding.length > 0) {
    queryEmbedding = sourceItem.embedding;
  } else if (Array.isArray(sourceItem.embedding)) {
    queryEmbedding = JSON.stringify(sourceItem.embedding);
  } else {
    const vector = await generateEmbedding(
      `${sourceItem.category}: ${sourceItem.public_features}`
    );
    queryEmbedding = JSON.stringify(vector);
  }

  const targetType = sourceItem.type === "LOST" ? "FOUND" : "LOST";

  const { data: candidates, error: rpcError } = await supabase.rpc(
    "match_opposite_items",
    {
      query_embedding: queryEmbedding,
      target_type: targetType,
      target_category: sourceItem.category,
      ref_timestamp: sourceItem.event_timestamp,
    }
  );

  if (rpcError) {
    throw new Error(`match_opposite_items RPC failed: ${rpcError.message}`);
  }

  const candidateList = (candidates || []) as MatchedItemCandidate[];

  const results = await Promise.all(
    candidateList.map(async (candidate): Promise<MatchCandidateResult> => {
      const lostItem = sourceItem.type === "LOST" ? sourceItem : candidate;
      const foundItem = sourceItem.type === "FOUND" ? sourceItem : candidate;

      const { visual_similarity, reasoning } = await computeVisualSimilarity(
        lostItem,
        foundItem
      );

      const distanceMeters = haversineMeters(
        lostItem.zone_lat,
        lostItem.zone_lng,
        foundItem.zone_lat,
        foundItem.zone_lng
      );

      const hoursElapsed =
        (new Date(foundItem.event_timestamp).getTime() -
          new Date(lostItem.event_timestamp).getTime()) /
        (1000 * 60 * 60);

      const totalScore = calculateDeterministicScore(
        visual_similarity,
        distanceMeters,
        hoursElapsed
      );

      const breakdown = calculateDeterministicScoreBreakdown(
        visual_similarity,
        distanceMeters,
        hoursElapsed
      );

      let claimCreated = false;
      let createdClaim: ClaimRow | undefined;

      if (totalScore >= 70) {
        const { data: existingClaim } = await supabase
          .from("claims")
          .select("*")
          .eq("lost_item_id", lostItem.id)
          .eq("found_item_id", foundItem.id)
          .maybeSingle();

        if (existingClaim) {
          createdClaim = existingClaim;
        } else {
          const { data: insertedClaim, error: insertError } = await supabase
            .from("claims")
            .insert({
              lost_item_id: lostItem.id,
              found_item_id: foundItem.id,
              match_score: totalScore,
              status: "MATCH_PENDING",
              chat_history: [
                {
                  role: "system",
                  content: `Agent 2 Matchmaker paired items (Score: ${totalScore}/100 | Visual: ${visual_similarity}, Geo: ${breakdown.geoScore} (${breakdown.haversineMeters}m), Time: ${breakdown.timeScore} (${breakdown.hoursElapsed}h)).`,
                  timestamp: new Date().toISOString(),
                },
              ],
            })
            .select("*")
            .single();

          if (!insertError && insertedClaim) {
            claimCreated = true;
            createdClaim = insertedClaim;
          }
        }
      }

      return {
        candidate_id: candidate.id,
        lost_item_id: lostItem.id,
        found_item_id: foundItem.id,
        visual_similarity,
        visual_reasoning: reasoning,
        haversine_meters: breakdown.haversineMeters,
        hours_elapsed: breakdown.hoursElapsed,
        total_score: totalScore,
        breakdown,
        claim_created: claimCreated,
        claim: createdClaim,
      };
    })
  );

  const claimsCreated = results.filter((r) => r.claim_created).length;

  return {
    source_item_id: itemId,
    candidates_evaluated: candidateList.length,
    claims_created: claimsCreated,
    results,
  };
}
