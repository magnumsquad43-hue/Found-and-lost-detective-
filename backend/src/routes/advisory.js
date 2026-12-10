const express = require('express');
const router = express.Router();
const { z } = require('zod');
const { createClient } = require('@supabase/supabase-js');
const { GoogleGenAI } = require('@google/genai');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Zod Schema
const generateAdvisorySchema = z.object({
  farm_id: z.string().uuid(),
  crop_id: z.string().uuid(),
  weather: z.string().min(2),
  temperature: z.number(),
  observations: z.string(),
  crop_stage: z.string()
});

// Middleware for checking auth
const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' });
  }

  const token = authHeader.split(' ')[1];
  const { data: { user }, error } = await supabase.auth.getUser(token);

  if (error || !user) {
    return res.status(401).json({ error: 'Invalid token' });
  }
  req.user = user;
  next();
};

router.post('/generate', authMiddleware, async (req, res) => {
  try {
    const validatedData = generateAdvisorySchema.parse(req.body);
    
    // Fetch Farm and Crop details from DB
    const { data: farm, error: farmError } = await supabase
      .from('farms')
      .select('*')
      .eq('id', validatedData.farm_id)
      .eq('user_id', req.user.id)
      .single();

    if (farmError || !farm) {
      return res.status(404).json({ error: 'Farm not found or access denied' });
    }

    const { data: crop, error: cropError } = await supabase
      .from('crops')
      .select('*')
      .eq('id', validatedData.crop_id)
      .eq('farm_id', farm.id)
      .single();

    if (cropError || !crop) {
      return res.status(404).json({ error: 'Crop not found or access denied' });
    }

    // Call Gemini API
    const systemInstruction = `You are an expert Agronomist and Agricultural AI Assistant. Your goal is to provide precise, actionable, and scientific advice to farmers based on their farm profile, crop details, and current observations.
Always prioritize sustainable farming practices.
Do not provide generic advice; tailor your response strictly to the provided region, soil type, weather, and crop stage.
Output your response strictly as a JSON object matching the requested schema.`;

    const userPrompt = `Farm Context: Region: ${farm.region}, Soil Type: ${farm.soil_type}
Crop Context: ${crop.crop_type}, Stage: ${validatedData.crop_stage}
Current Weather: ${validatedData.weather}, Temp: ${validatedData.temperature}
Farmer Observations: ${validatedData.observations}

Generate a comprehensive advisory report.`;

    const responseSchema = {
      type: "OBJECT",
      properties: {
        summary: { type: "STRING", description: "1-2 sentence overview" },
        immediate_actions: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Urgent steps to take within 24-48 hours"
        },
        irrigation_advice: { type: "STRING" },
        pest_disease_management: { type: "STRING" },
        fertilizer_recommendation: { type: "STRING" },
        risk_level: { type: "STRING", enum: ["Low", "Medium", "High", "Critical"] }
      },
      required: ["summary", "immediate_actions", "irrigation_advice", "pest_disease_management", "fertilizer_recommendation", "risk_level"]
    };

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-pro',
      contents: userPrompt,
      config: {
        systemInstruction: systemInstruction,
        responseMimeType: "application/json",
        responseSchema: responseSchema
      }
    });

    const aiResponseJson = JSON.parse(response.text);

    // Save to DB
    const { data: advisory, error: advisoryError } = await supabase
      .from('advisories')
      .insert({
        farm_id: farm.id,
        crop_id: crop.id,
        user_input: validatedData,
        ai_response: aiResponseJson
      })
      .select()
      .single();

    if (advisoryError) {
      console.error('Error saving advisory:', advisoryError);
      return res.status(500).json({ error: 'Failed to save advisory' });
    }

    res.json(advisory);
  } catch (error) {
    console.error('Advisory generation error:', error);
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
