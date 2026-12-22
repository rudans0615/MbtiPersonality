/**
 * Unified LLM Router (P2-10 Role Tiering + Monthly Budget Guard)
 * - Customer-facing flagship creative roles (featureWriter, copy, editor):
 *   OpenAI flagship chain (gpt-5.5 → gpt-5.4 → gpt-4.1), auto-downshifting to economyChain
 *   (gpt-4.1 → gpt-4.1-mini) at >=85% monthly budget.
 * - chiefEditor: gpt-4.1 → gpt-4.1-mini (eliminates reasoning-token overhead while preserving prose quality).
 * - Planning / Judging / QA / Analytics roles: Gemini free-tier first when healthy, falling back to gpt-4.1-mini.
 * - Structured quiz roles (testDesigner, testCritic, trendSuggest): parseStructured() with full usage/budget tracking.
 */

import { assertWithinBudget, recordLlmUsage } from './costGuard.js';

function parseChain(envVal, fallback) {
  const raw = (envVal || fallback || '').trim();
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const ROLE_MODELS = {
  // Flagship creative prose/copy roles (auto-downshift to economyChain at >=85% budget)
  featureWriter: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_FEATURE_WRITER_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
    economyChain: ['gpt-4.1', 'gpt-4.1-mini'],
  },
  copy: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_COPY_MODELS, 'gpt-5.5,gpt-4.1'),
    economyChain: ['gpt-4.1', 'gpt-4.1-mini'],
  },
  editor: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_EDITOR_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
    economyChain: ['gpt-4.1', 'gpt-4.1-mini'],
  },
  chiefEditor: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_CHIEF_EDITOR_MODELS, 'gpt-4.1,gpt-4.1-mini'),
    economyChain: ['gpt-4.1-mini'],
  },

  // Hybrid planning / judging / QA / analytics roles (Gemini free-tier first → gpt-4.1-mini fallback)
  contentStrategist: {
    gemini: process.env.GEMINI_CONTENT_STRATEGIST_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_CONTENT_STRATEGIST_MODELS, 'gpt-4.1-mini'),
  },
  editorialPanel: {
    gemini: process.env.GEMINI_EDITORIAL_PANEL_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_EDITORIAL_PANEL_MODELS, 'gpt-4.1-mini'),
  },
  strategist: {
    gemini: process.env.GEMINI_STRATEGIST_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_STRATEGIST_MODELS, 'gpt-4.1-mini'),
  },
  judge: {
    gemini: process.env.GEMINI_JUDGE_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_JUDGE_MODELS, 'gpt-4.1-mini'),
  },
  analyst: {
    gemini: process.env.GEMINI_ANALYST_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(
      process.env.OPENAI_ANALYST_MODELS || process.env.OPENAI_ANALYST_MODEL,
      'gpt-4.1-mini,gpt-4o-mini'
    ),
  },
  writer: {
    gemini: process.env.GEMINI_WRITER_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_WRITER_MODEL, 'gpt-4.1-mini'),
  },
  critic: {
    gemini: process.env.GEMINI_CRITIC_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_CRITIC_MODEL, 'gpt-4.1-mini'),
  },
  promo: {
    gemini: process.env.GEMINI_PROMO_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_PROMO_MODEL, 'gpt-4.1-mini'),
  },

  // Structured output roles (parseStructured)
  testDesigner: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_TEST_DESIGNER_MODELS, 'gpt-4.1,gpt-4o'),
    economyChain: ['gpt-4.1-mini', 'gpt-4o-mini'],
  },
  testCritic: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_TEST_CRITIC_MODELS, 'gpt-4.1-mini,gpt-4o-mini'),
  },
  trendSuggest: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_TREND_SUGGEST_MODELS, 'gpt-4.1-mini,gpt-4o-mini'),
  },

  // Independent Expert Review Board & CEO KPI roles (v4)
  psychFactReviewer: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_PSYCH_REVIEWER_MODELS, 'gpt-4.1,gpt-4.1-mini'),
    economyChain: ['gpt-4.1-mini'],
  },
  seoMonetizationReviewer: {
    gemini: process.env.GEMINI_SEO_REVIEWER_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_SEO_REVIEWER_MODELS, 'gpt-4.1-mini'),
  },
  editorialVoiceReviewer: {
    gemini: process.env.GEMINI_VOICE_REVIEWER_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_VOICE_REVIEWER_MODELS, 'gpt-4.1-mini'),
  },
  viralHookReviewer: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_VIRAL_HOOK_REVIEWER_MODELS, 'gpt-4.1,gpt-4.1-mini'),
    economyChain: ['gpt-4.1-mini'],
  },
  koreanNativeReviewer: {
    gemini: process.env.GEMINI_NATIVE_REVIEWER_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_NATIVE_REVIEWER_MODELS, 'gpt-4.1-mini'),
  },
  testMonetizationReviewer: {
    gemini: process.env.GEMINI_TEST_REVIEWER_MODEL || 'gemini-2.5-flash',
    openaiChain: parseChain(process.env.OPENAI_TEST_REVIEWER_MODELS, 'gpt-4.1-mini'),
  },
  ceoAnalyst: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_CEO_ANALYST_MODELS, 'gpt-4.1,gpt-4.1-mini'),
    economyChain: ['gpt-4.1-mini'],
  },
};

const GEMINI_402_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const GEMINI_RETRY_COOLDOWN_MS = 30 * 60 * 1000;

let geminiBlockedUntil = 0;
let cachedGoogleKey = process.env.GOOGLE_API_KEY || '';
const noTempModels = new Set();

export function syncGeminiHealth(probeResult) {
  cachedGoogleKey = process.env.GOOGLE_API_KEY || '';
  if (probeResult?.ok) {
    geminiBlockedUntil = 0;
  } else if (probeResult?.status === 402) {
    geminiBlockedUntil = Date.now() + GEMINI_402_COOLDOWN_MS;
  }
}

function resolveOpenAIChain(roleCfg, budgetState) {
  if (
    budgetState?.isEconomy &&
    Array.isArray(roleCfg?.economyChain) &&
    roleCfg.economyChain.length > 0
  ) {
    return roleCfg.economyChain;
  }
  if (Array.isArray(roleCfg?.openaiChain) && roleCfg.openaiChain.length > 0) {
    return roleCfg.openaiChain;
  }
  if (roleCfg?.openai) return [roleCfg.openai];
  return ['gpt-4.1-mini'];
}

function shouldTryGemini(roleCfg) {
  const currentKey = process.env.GOOGLE_API_KEY || '';
  if (currentKey !== cachedGoogleKey) {
    cachedGoogleKey = currentKey;
    geminiBlockedUntil = 0;
  }
  if (roleCfg?.skipGemini) return false;
  const pref = (process.env.AI_PROVIDER || 'auto').toLowerCase();
  if (pref === 'openai') return false;
  if (!currentKey) return false;
  if (Date.now() < geminiBlockedUntil) return false;
  return true;
}

async function callGemini({ model, system, user, temperature = 0.7, json = false }) {
  const apiKey = process.env.GOOGLE_API_KEY;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const body = {
    systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      temperature,
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 402) {
      geminiBlockedUntil = Date.now() + GEMINI_402_COOLDOWN_MS;
    } else if (res.status === 403 || res.status === 429) {
      geminiBlockedUntil = Date.now() + GEMINI_RETRY_COOLDOWN_MS;
    }
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) throw new Error('Gemini returned empty response');
  return text;
}

function stripJsonFences(raw) {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function extractFirstJsonObject(raw) {
  const cleaned = stripJsonFences(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error(`Failed to parse JSON from model output: ${cleaned.slice(0, 180)}`);
  }
}

async function callOpenAIChain(openai, chain, { system, user, temperature = 0.7, json = false }) {
  let lastErr = null;
  for (const model of chain) {
    let useTemp = !noTempModels.has(model) && temperature !== undefined;
    let useJsonFormat = Boolean(json);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const params = {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        };
        if (useTemp) params.temperature = temperature;
        if (useJsonFormat) params.response_format = { type: 'json_object' };
        const res = await openai.chat.completions.create(params);
        const text = (res.choices?.[0]?.message?.content || '').trim();
        return { text, model: res.model || model, usage: res.usage || null };
      } catch (err) {
        const status = err?.status;
        const msg = String(err?.message || '');
        if (status === 400 && /temperature/i.test(msg) && useTemp) {
          noTempModels.add(model);
          useTemp = false;
          continue;
        }
        if (status === 400 && /response_format|json_object/i.test(msg) && useJsonFormat) {
          useJsonFormat = false;
          continue;
        }
        if (status === 404 || status === 403 || /model.*(not|does not)|not found|access/i.test(msg)) {
          console.warn(`[llmClient] OpenAI model ${model} unavailable (${status}): ${msg.slice(0, 140)}`);
          lastErr = err;
          break;
        }
        throw err;
      }
    }
  }
  throw lastErr || new Error(`No available OpenAI model in chain: ${chain.join(', ')}`);
}

export async function generateJson(openai, { system, user, role = 'writer', temperature = 0.7 }) {
  const budgetState = assertWithinBudget({ role });
  const models = ROLE_MODELS[role] || ROLE_MODELS.writer;
  const activeChain = resolveOpenAIChain(models, budgetState);

  if (models.skipGemini) {
    const out = await callOpenAIChain(openai, activeChain, { system, user, temperature, json: true });
    recordLlmUsage({ provider: 'openai', model: out.model, role, usage: out.usage });
    return {
      data: extractFirstJsonObject(out.text),
      provider: 'openai',
      model: out.model,
      usage: out.usage,
    };
  }

  if (shouldTryGemini(models)) {
    try {
      const raw = await callGemini({ model: models.gemini, system, user, temperature, json: true });
      const parsed = extractFirstJsonObject(raw);
      recordLlmUsage({ provider: 'gemini', model: models.gemini, role, usage: null });
      return { data: parsed, provider: 'gemini', model: models.gemini, usage: null };
    } catch (err) {
      console.warn(
        `[llmClient] Gemini (${models.gemini}) failed, falling back to OpenAI (${activeChain.join(',')}):`,
        err.message
      );
    }
  }

  const out = await callOpenAIChain(openai, activeChain, { system, user, temperature, json: true });
  recordLlmUsage({ provider: 'openai', model: out.model, role, usage: out.usage });
  return {
    data: extractFirstJsonObject(out.text),
    provider: 'openai',
    model: out.model,
    usage: out.usage,
  };
}

export async function generateText(openai, { system, user, role = 'promo', temperature = 0.85 }) {
  const budgetState = assertWithinBudget({ role });
  const models = ROLE_MODELS[role] || ROLE_MODELS.promo;
  const activeChain = resolveOpenAIChain(models, budgetState);

  if (models.skipGemini) {
    const out = await callOpenAIChain(openai, activeChain, { system, user, temperature, json: false });
    recordLlmUsage({ provider: 'openai', model: out.model, role, usage: out.usage });
    return { text: out.text, provider: 'openai', model: out.model, usage: out.usage };
  }

  if (shouldTryGemini(models)) {
    try {
      const text = await callGemini({ model: models.gemini, system, user, temperature, json: false });
      recordLlmUsage({ provider: 'gemini', model: models.gemini, role, usage: null });
      return { text, provider: 'gemini', model: models.gemini, usage: null };
    } catch (err) {
      console.warn(
        `[llmClient] Gemini (${models.gemini}) failed, falling back to OpenAI (${activeChain.join(',')}):`,
        err.message
      );
    }
  }

  const out = await callOpenAIChain(openai, activeChain, { system, user, temperature, json: false });
  recordLlmUsage({ provider: 'openai', model: out.model, role, usage: out.usage });
  return { text: out.text, provider: 'openai', model: out.model, usage: out.usage };
}

export async function parseStructured(
  openai,
  { role = 'trendSuggest', system, user, temperature = 0.7, responseFormat }
) {
  const budgetState = assertWithinBudget({ role });
  const models = ROLE_MODELS[role] || ROLE_MODELS.trendSuggest;
  const activeChain = resolveOpenAIChain(models, budgetState);

  let lastErr = null;
  for (const model of activeChain) {
    let useTemp = !noTempModels.has(model) && temperature !== undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const params = {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          response_format: responseFormat,
        };
        if (useTemp) params.temperature = temperature;
        const completion = await openai.beta.chat.completions.parse(params);
        const parsed = completion.choices?.[0]?.message?.parsed;
        if (!parsed) {
          throw new Error(`Structured parse returned empty result for model ${model}`);
        }
        const resolvedModel = completion.model || model;
        const usage = completion.usage || null;
        recordLlmUsage({ provider: 'openai', model: resolvedModel, role, usage });
        return { data: parsed, model: resolvedModel, usage };
      } catch (err) {
        const status = err?.status;
        const msg = String(err?.message || '');
        if (status === 400 && /temperature/i.test(msg) && useTemp) {
          noTempModels.add(model);
          useTemp = false;
          continue;
        }
        if (status === 404 || status === 403 || /model.*(not|does not)|not found|access/i.test(msg)) {
          console.warn(`[llmClient] OpenAI structured model ${model} unavailable (${status}): ${msg.slice(0, 140)}`);
          lastErr = err;
          break;
        }
        throw err;
      }
    }
  }
  throw lastErr || new Error(`No available OpenAI model for structured parse: ${activeChain.join(', ')}`);
}
