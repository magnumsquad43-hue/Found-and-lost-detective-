import { GoogleGenAI, Type } from "@google/genai";

export const GEMINI_FLASH_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";

let genAIClient: GoogleGenAI | null = null;

export function getGenAIClient(): GoogleGenAI {
  if (genAIClient) {
    return genAIClient;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY environment variable.");
  }

  genAIClient = new GoogleGenAI({ apiKey });
  return genAIClient;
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
