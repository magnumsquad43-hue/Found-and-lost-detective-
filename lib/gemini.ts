import {
  GoogleGenAI,
  Type,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from "@google/genai";

export const GEMINI_FLASH_MODEL = "gemini-3.5-flash";
export const GEMINI_FALLBACK_MODELS = [
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-flash-latest",
] as const;
export const GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";

let genAIClient: GoogleGenAI | null = null;

export function getGenAIClient(): GoogleGenAI {
  if (genAIClient) {
    return genAIClient;
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY environment variable.");
  }

  genAIClient = new GoogleGenAI({ apiKey });
  return genAIClient;
}

function isRetryableModelError(error: unknown): boolean {
  const msg =
    error instanceof Error ? error.message : JSON.stringify(error || "");
  return /404|429|500|503|UNAVAILABLE|RESOURCE_EXHAUSTED|NOT_FOUND|high demand/i.test(
    msg
  );
}

export async function generateContentWithFallback(
  params: Omit<GenerateContentParameters, "model">
): Promise<GenerateContentResponse> {
  const ai = getGenAIClient();
  let lastError: unknown;

  for (const model of GEMINI_FALLBACK_MODELS) {
    try {
      return await ai.models.generateContent({
        ...params,
        model,
      });
    } catch (error) {
      lastError = error;
      if (!isRetryableModelError(error)) {
        throw error;
      }
      console.warn(
        `[Gemini Fallback] Model ${model} failed with retryable error, trying next fallback...`
      );
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All Gemini Flash models failed.");
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const ai = getGenAIClient();
  const response = await ai.models.embedContent({
    model: GEMINI_EMBEDDING_MODEL,
    contents: text,
    config: {
      outputDimensionality: 768,
    },
  });

  const values = response.embeddings?.[0]?.values;
  if (!values || values.length === 0) {
    throw new Error("Gemini gemini-embedding-001 returned an empty embedding.");
  }

  return values;
}

export { Type };
