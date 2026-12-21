/**
 * Unified LLM Router
 * - Existing roles (writer, critic, promo, analyst): Gemini free-tier first with OpenAI fallback.
 * - Growth Team v3 roles (strategist, copy, judge, editor): OpenAI flagship model chains directly
 *   (gpt-5.5 → gpt-5.4 → gpt-4.1), with automatic temperature / response_format compatibility retries.
 */

function parseChain(envVal, fallback) {
  const raw = (envVal || fallback || '').trim();
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const ROLE_MODELS = {
  writer: {
    gemini: process.env.GEMINI_WRITER_MODEL || 'gemini-2.5-flash',
    openai: process.env.OPENAI_WRITER_MODEL || 'gpt-4.1-mini',
  },
  critic: {
    gemini: process.env.GEMINI_CRITIC_MODEL || 'gemini-2.5-flash',
    openai: process.env.OPENAI_CRITIC_MODEL || 'gpt-4.1-mini',
  },
  promo: {
    gemini: process.env.GEMINI_PROMO_MODEL || 'gemini-2.5-flash',
    openai: process.env.OPENAI_PROMO_MODEL || 'gpt-4o',
  },
  analyst: {
    gemini: process.env.GEMINI_ANALYST_MODEL || 'gemini-2.5-flash',
    openai: process.env.OPENAI_ANALYST_MODEL || 'gpt-4o-mini',
  },
  strategist: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_STRATEGIST_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
  },
  copy: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_COPY_MODELS, 'gpt-5.5,gpt-4.1'),
  },
  judge: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_JUDGE_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
  },
  editor: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_EDITOR_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
  },
  contentStrategist: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_CONTENT_STRATEGIST_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
  },
  featureWriter: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_FEATURE_WRITER_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
  },
  chiefEditor: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_CHIEF_EDITOR_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
  },
  editorialPanel: {
    skipGemini: true,
    openaiChain: parseChain(process.env.OPENAI_EDITORIAL_PANEL_MODELS, 'gpt-5.5,gpt-5.4,gpt-4.1'),
  },
};

let geminiBlockedUntil = 0;
const noTempModels = new Set();

function shouldTryGemini(roleCfg) {
  if (roleCfg?.skipGemini) return false;
  const pref = (process.env.AI_PROVIDER || 'auto').toLowerCase();
  if (pref === 'openai') return false;
  if (!process.env.GOOGLE_API_KEY) return false;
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
    if (res.status === 402 || res.status === 403 || res.status === 429) {
      geminiBlockedUntil = Date.now() + 30 * 60 * 1000;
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
  const models = ROLE_MODELS[role] || ROLE_MODELS.writer;

  if (models.skipGemini && Array.isArray(models.openaiChain)) {
    const out = await callOpenAIChain(openai, models.openaiChain, { system, user, temperature, json: true });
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
      return { data: parsed, provider: 'gemini', model: models.gemini, usage: null };
    } catch (err) {
      console.warn(`[llmClient] Gemini (${models.gemini}) failed, falling back to OpenAI (${models.openai}):`, err.message);
    }
  }

  const out = await callOpenAIChain(openai, [models.openai], { system, user, temperature, json: true });
  return {
    data: extractFirstJsonObject(out.text),
    provider: 'openai',
    model: out.model,
    usage: out.usage,
  };
}

export async function generateText(openai, { system, user, role = 'promo', temperature = 0.85 }) {
  const models = ROLE_MODELS[role] || ROLE_MODELS.promo;

  if (models.skipGemini && Array.isArray(models.openaiChain)) {
    const out = await callOpenAIChain(openai, models.openaiChain, { system, user, temperature, json: false });
    return { text: out.text, provider: 'openai', model: out.model, usage: out.usage };
  }

  if (shouldTryGemini(models)) {
    try {
      const text = await callGemini({ model: models.gemini, system, user, temperature, json: false });
      return { text, provider: 'gemini', model: models.gemini, usage: null };
    } catch (err) {
      console.warn(`[llmClient] Gemini (${models.gemini}) failed, falling back to OpenAI (${models.openai}):`, err.message);
    }
  }

  const out = await callOpenAIChain(openai, [models.openai], { system, user, temperature, json: false });
  return { text: out.text, provider: 'openai', model: out.model, usage: out.usage };
}
