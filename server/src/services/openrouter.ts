import fetch from 'node-fetch';

// Configuration
const API_KEY = process.env.OPENROUTER_API_KEY;
const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODEL = 'qwen/qwen-2.5-vl-7b-instruct';

// Prompt template
const PROMPT_TEMPLATE = `Analyze this image and provide:
1. Is this image AI-generated? Answer with "Yes" or "No" and your confidence level.
2. Describe this image in no more than 300 words.

Format your response as:
AI-Generated: [Yes/No] (Confidence: [High/Medium/Low])

Description:
[Your description here]`;

// TypeScript interfaces
export interface AnalysisResult {
  responseText: string;
  isAiGenerated: string;  // 'yes' | 'no' | 'unknown'
  confidence: string;      // 'high' | 'medium' | 'low' | 'unknown'
  description: string;
  apiCost?: number | null;
}

interface ParsedAnalysis {
  isAiGenerated: string;
  confidence: string;
  description: string;
}

/**
 * Convert buffer to base64 data URL
 * @param buffer - Image buffer
 * @param mimeType - MIME type of the image
 * @returns Base64 data URL
 */
function bufferToBase64DataUrl(buffer: Buffer, mimeType: string): string {
  const base64 = buffer.toString('base64');
  return `data:${mimeType};base64,${base64}`;
}

/**
 * Parse the AI response to extract structured data
 * @param responseText - Raw response from LLM
 * @returns Parsed analysis data
 */
function parseResponse(responseText: string): ParsedAnalysis {
  let isAiGenerated = 'unknown';
  let confidence = 'unknown';
  let description = responseText;

  // Extract AI-Generated status
  const aiGenMatch = responseText.match(/AI-Generated:\s*(Yes|No)/i);
  if (aiGenMatch) {
    isAiGenerated = aiGenMatch[1].toLowerCase();
  }

  // Extract confidence
  const confidenceMatch = responseText.match(/Confidence:\s*(High|Medium|Low)/i);
  if (confidenceMatch) {
    confidence = confidenceMatch[1].toLowerCase();
  }

  // Extract description
  const descMatch = responseText.match(/Description:\s*([\s\S]*)/i);
  if (descMatch) {
    description = descMatch[1].trim();
  }

  return {
    isAiGenerated,
    confidence,
    description,
  };
}

/**
 * Analyze an image using OpenRouter API
 * @param buffer - Image buffer
 * @param mimeType - MIME type of the image
 * @returns Analysis result
 */
export async function analyzeImage(
  buffer: Buffer,
  mimeType: string
): Promise<AnalysisResult> {
  if (!API_KEY) {
    throw new Error('OPENROUTER_API_KEY is not configured');
  }

  const imageDataUrl = bufferToBase64DataUrl(buffer, mimeType);

  const requestBody = {
    model: MODEL,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: PROMPT_TEMPLATE,
          },
          {
            type: 'image_url',
            image_url: {
              url: imageDataUrl,
            },
          },
        ],
      },
    ],
    max_tokens: 1000,
  };

  const response = await fetch(API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_KEY}`,
      'HTTP-Referer': 'http://localhost:3000',
      'X-Title': 'AI Image Detector',
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error((errorData as any).error?.message || 'API request failed');
  }

  const data = await response.json();

  // Extract response text
  const responseText = (data as any).choices?.[0]?.message?.content || '';

  // Extract API cost if available
  const apiCost = (data as any).usage?.total_cost || null;

  // Parse the response
  const parsed = parseResponse(responseText);

  return {
    responseText,
    isAiGenerated: parsed.isAiGenerated,
    confidence: parsed.confidence,
    description: parsed.description,
    apiCost,
  };
}
