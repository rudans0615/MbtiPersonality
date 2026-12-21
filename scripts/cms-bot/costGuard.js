import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_MONTHLY_BUDGET_USD = 10;

const MIN_BUDGET_USD = 0.5;
const MAX_BUDGET_USD = 500;

let budgetNotifier = null;

export class BudgetExceededError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BudgetExceededError';
    this.code = 'LLM_BUDGET_EXCEEDED';
  }
}

export function registerBudgetNotifier(fn) {
  budgetNotifier = typeof fn === 'function' ? fn : null;
}

function getLedgerPath() {
  return process.env.LLM_LEDGER_PATH
    ? path.resolve(process.env.LLM_LEDGER_PATH)
    : path.join(scriptDir, '.llm-usage-ledger.json');
}

export function getKstMonthKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  return `${year}-${month}`;
}

function createEmptyMonth() {
  return {
    spentUsd: 0,
    calls: 0,
    geminiFreeCalls: 0,
    promptTokens: 0,
    cachedTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    byModel: {},
    byRole: {},
    alertsSent: {
      warn70: false,
      eco85: false,
      cap100: false,
    },
    updatedAt: null,
  };
}

function loadLedger() {
  const ledgerPath = getLedgerPath();
  try {
    if (fs.existsSync(ledgerPath)) {
      const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          budgetUsdOverride:
            typeof parsed.budgetUsdOverride === 'number' && Number.isFinite(parsed.budgetUsdOverride)
              ? parsed.budgetUsdOverride
              : null,
          months: parsed.months && typeof parsed.months === 'object' ? parsed.months : {},
        };
      }
    }
  } catch (err) {
    console.warn('[costGuard] Failed loading ledger, starting fresh:', err.message);
  }
  return { budgetUsdOverride: null, months: {} };
}

function saveLedger(ledger) {
  const ledgerPath = getLedgerPath();
  const payload = JSON.stringify(ledger, null, 2);
  const dir = path.dirname(ledgerPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${ledgerPath}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, ledgerPath);
  } catch {
    try {
      fs.writeFileSync(ledgerPath, payload, 'utf8');
    } catch (err) {
      console.warn('[costGuard] Failed saving ledger:', err.message);
    }
  }
}

function ensureMonthEntry(ledger, monthKey) {
  if (!ledger.months[monthKey] || typeof ledger.months[monthKey] !== 'object') {
    ledger.months[monthKey] = createEmptyMonth();
  }
  const m = ledger.months[monthKey];
  if (!m.byModel || typeof m.byModel !== 'object') m.byModel = {};
  if (!m.byRole || typeof m.byRole !== 'object') m.byRole = {};
  if (!m.alertsSent || typeof m.alertsSent !== 'object') {
    m.alertsSent = { warn70: false, eco85: false, cap100: false };
  }
  return m;
}

export function getMonthlyBudgetUsd(ledger = null) {
  const data = ledger || loadLedger();
  if (
    typeof data.budgetUsdOverride === 'number' &&
    Number.isFinite(data.budgetUsdOverride) &&
    data.budgetUsdOverride > 0
  ) {
    return data.budgetUsdOverride;
  }
  const envVal = Number(process.env.LLM_MONTHLY_BUDGET_USD);
  if (Number.isFinite(envVal) && envVal > 0) {
    return envVal;
  }
  return DEFAULT_MONTHLY_BUDGET_USD;
}

/**
 * USD per 1M tokens. Specific -mini / -nano prefixes are checked before base prefixes.
 */
export function resolveModelRates(model, provider = 'openai') {
  const m = String(model || '').trim();
  if (provider === 'gemini' || /^gemini/i.test(m)) {
    return { input: 0, cachedInput: 0, output: 0 };
  }
  if (/^gpt-4\.1-nano/i.test(m)) {
    return { input: 0.1, cachedInput: 0.025, output: 0.4 };
  }
  if (/^gpt-4o-mini/i.test(m)) {
    return { input: 0.15, cachedInput: 0.075, output: 0.6 };
  }
  if (/^gpt-4\.1-mini/i.test(m)) {
    return { input: 0.4, cachedInput: 0.1, output: 1.6 };
  }
  if (/^gpt-5/i.test(m)) {
    return { input: 2.5, cachedInput: 0.625, output: 15.0 };
  }
  if (/^gpt-4\.1/i.test(m)) {
    return { input: 2.0, cachedInput: 0.5, output: 8.0 };
  }
  if (/^gpt-4o/i.test(m)) {
    return { input: 2.5, cachedInput: 1.25, output: 10.0 };
  }
  return { input: 2.5, cachedInput: 0.625, output: 10.0 };
}

/**
 * Note: OpenAI usage.completion_tokens already includes reasoning_tokens.
 * Do NOT double-bill reasoning_tokens on top of completion_tokens.
 */
export function estimateCostUsd(model, usage, provider = 'openai') {
  if (!usage || provider === 'gemini') return 0;
  const rates = resolveModelRates(model, provider);
  const promptTokens = Math.max(0, Number(usage.prompt_tokens || 0));
  const cachedTokens = Math.min(
    promptTokens,
    Math.max(0, Number(usage.prompt_tokens_details?.cached_tokens || 0))
  );
  const uncachedInput = promptTokens - cachedTokens;
  const completionTokens = Math.max(0, Number(usage.completion_tokens || 0));
  return (
    (uncachedInput * rates.input +
      cachedTokens * rates.cachedInput +
      completionTokens * rates.output) /
    1_000_000
  );
}

export function getBudgetState(now = new Date()) {
  const ledger = loadLedger();
  const monthKey = getKstMonthKey(now);
  const monthData = ensureMonthEntry(ledger, monthKey);
  const budgetUsd = getMonthlyBudgetUsd(ledger);
  const spentUsd = Number(monthData.spentUsd || 0);
  const remainingUsd = Math.max(0, budgetUsd - spentUsd);
  const ratio = budgetUsd > 0 ? spentUsd / budgetUsd : 1;
  const pct = Number((ratio * 100).toFixed(1));
  const isBlocked = ratio >= 1.0;
  const isEconomy = !isBlocked && ratio >= 0.85;
  const mode = isBlocked
    ? 'blocked'
    : isEconomy
      ? 'economy'
      : ratio >= 0.7
        ? 'warning'
        : 'normal';

  return {
    monthKey,
    budgetUsd,
    budgetUsdOverride: ledger.budgetUsdOverride ?? null,
    spentUsd,
    remainingUsd,
    ratio,
    pct,
    mode,
    isEconomy,
    isBlocked,
    monthData,
  };
}

export function assertWithinBudget({ role = 'unknown', now = new Date() } = {}) {
  const state = getBudgetState(now);
  if (state.isBlocked) {
    throw new BudgetExceededError(
      `⛔ 월간 AI 예산 한도($${state.budgetUsd.toFixed(2)})에 도달하여 호출이 자동 정지되었습니다 (이번 달 누적 $${state.spentUsd.toFixed(4)} · ${state.pct}%, 요청 역할: ${role}). 한도를 조정하려면 텔레그램에서 /budget ${Math.ceil(state.budgetUsd + 5)} 처럼 입력하세요.`
    );
  }
  return state;
}

function sendAlertAsync(text) {
  if (!budgetNotifier || !text) return;
  try {
    const res = budgetNotifier(text);
    if (res && typeof res.catch === 'function') {
      res.catch((err) => {
        console.warn('[costGuard] Budget alert failed:', err.message);
      });
    }
  } catch (err) {
    console.warn('[costGuard] Budget alert threw:', err.message);
  }
}

export function recordLlmUsage({
  provider = 'openai',
  model = 'unknown',
  role = 'unknown',
  usage = null,
  now = new Date(),
}) {
  const ledger = loadLedger();
  const monthKey = getKstMonthKey(now);
  const monthData = ensureMonthEntry(ledger, monthKey);
  const budgetUsd = getMonthlyBudgetUsd(ledger);

  const costUsd = estimateCostUsd(model, usage, provider);
  const promptTokens = Math.max(0, Number(usage?.prompt_tokens || 0));
  const cachedTokens = Math.min(
    promptTokens,
    Math.max(0, Number(usage?.prompt_tokens_details?.cached_tokens || 0))
  );
  const completionTokens = Math.max(0, Number(usage?.completion_tokens || 0));
  const reasoningTokens = Math.max(
    0,
    Number(usage?.completion_tokens_details?.reasoning_tokens || 0)
  );

  monthData.spentUsd = Number((Number(monthData.spentUsd || 0) + costUsd).toFixed(8));
  monthData.calls = Number(monthData.calls || 0) + 1;
  if (provider === 'gemini') {
    monthData.geminiFreeCalls = Number(monthData.geminiFreeCalls || 0) + 1;
  }
  monthData.promptTokens = Number(monthData.promptTokens || 0) + promptTokens;
  monthData.cachedTokens = Number(monthData.cachedTokens || 0) + cachedTokens;
  monthData.completionTokens = Number(monthData.completionTokens || 0) + completionTokens;
  monthData.reasoningTokens = Number(monthData.reasoningTokens || 0) + reasoningTokens;

  const modelKey = String(model || 'unknown');
  if (!monthData.byModel[modelKey]) {
    monthData.byModel[modelKey] = {
      provider,
      calls: 0,
      spentUsd: 0,
      promptTokens: 0,
      cachedTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
    };
  }
  const bm = monthData.byModel[modelKey];
  bm.calls += 1;
  bm.spentUsd = Number((bm.spentUsd + costUsd).toFixed(8));
  bm.promptTokens += promptTokens;
  bm.cachedTokens += cachedTokens;
  bm.completionTokens += completionTokens;
  bm.reasoningTokens += reasoningTokens;

  const roleKey = String(role || 'unknown');
  if (!monthData.byRole[roleKey]) {
    monthData.byRole[roleKey] = {
      calls: 0,
      spentUsd: 0,
      promptTokens: 0,
      completionTokens: 0,
    };
  }
  const br = monthData.byRole[roleKey];
  br.calls += 1;
  br.spentUsd = Number((br.spentUsd + costUsd).toFixed(8));
  br.promptTokens += promptTokens;
  br.completionTokens += completionTokens;

  monthData.updatedAt = now.toISOString();

  const ratio = budgetUsd > 0 ? monthData.spentUsd / budgetUsd : 1;
  const pct = (ratio * 100).toFixed(1);
  let alertText = null;

  if (ratio >= 1.0 && !monthData.alertsSent.cap100) {
    monthData.alertsSent.warn70 = true;
    monthData.alertsSent.eco85 = true;
    monthData.alertsSent.cap100 = true;
    alertText =
      `🚨 [AI 월 예산 100% 도달 — 자동 정지]\n` +
      `• 이번 달(${monthKey}): $${monthData.spentUsd.toFixed(4)} / $${budgetUsd.toFixed(2)} (${pct}%)\n` +
      `• 추가 과금을 막기 위해 신규 AI 호출을 일시 차단했습니다.\n` +
      `• 한도 상향: /budget ${Math.ceil(budgetUsd + 5)} / 상세 조회: /cost`;
  } else if (ratio >= 0.85 && !monthData.alertsSent.eco85) {
    monthData.alertsSent.warn70 = true;
    monthData.alertsSent.eco85 = true;
    alertText =
      `🟠 [AI 월 예산 85% 도달 — 자동 절전 모드 전환]\n` +
      `• 이번 달(${monthKey}): $${monthData.spentUsd.toFixed(4)} / $${budgetUsd.toFixed(2)} (${pct}%)\n` +
      `• 서비스 중단 없이 고비용 모델(gpt-5.5)을 gpt-4.1 경량 체인으로 자동 전환합니다.\n` +
      `• 상세 조회: /cost`;
  } else if (ratio >= 0.7 && !monthData.alertsSent.warn70) {
    monthData.alertsSent.warn70 = true;
    alertText =
      `🟡 [AI 월 예산 70% 도달 알림]\n` +
      `• 이번 달(${monthKey}): $${monthData.spentUsd.toFixed(4)} / $${budgetUsd.toFixed(2)} (${pct}%)\n` +
      `• 85% 도달 시 자동 절전 모드로 전환되며, 100% 도달 시 자동 정지됩니다.\n` +
      `• 상세 조회: /cost`;
  }

  saveLedger(ledger);
  if (alertText) {
    sendAlertAsync(alertText);
  }

  return { costUsd, state: getBudgetState(now) };
}

export function setMonthlyBudgetUsd(newUsd, now = new Date()) {
  const val = Number(newUsd);
  if (!Number.isFinite(val) || val < MIN_BUDGET_USD || val > MAX_BUDGET_USD) {
    throw new Error(`월 예산은 $${MIN_BUDGET_USD.toFixed(2)} ~ $${MAX_BUDGET_USD} 사이의 숫자로 입력해주세요. (예: /budget 10)`);
  }
  const ledger = loadLedger();
  const monthKey = getKstMonthKey(now);
  const monthData = ensureMonthEntry(ledger, monthKey);
  ledger.budgetUsdOverride = Number(val.toFixed(2));

  const ratio = Number(monthData.spentUsd || 0) / ledger.budgetUsdOverride;
  monthData.alertsSent = {
    warn70: ratio >= 0.7,
    eco85: ratio >= 0.85,
    cap100: ratio >= 1.0,
  };
  monthData.updatedAt = now.toISOString();

  saveLedger(ledger);
  return getBudgetState(now);
}

export async function probeGeminiHealth({ timeoutMs = 6000 } = {}) {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return {
      ok: false,
      status: 'missing',
      label: '⚪ 미설정 (GOOGLE_API_KEY 없음)',
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  let res = null;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
        generationConfig: { maxOutputTokens: 4, temperature: 0 },
      }),
    });

    if (res.ok) {
      return {
        ok: true,
        status: 200,
        label: '🟢 정상 (무료 티어 활성 — 보조 에이전트 $0 처리)',
      };
    }
    if (res.status === 402) {
      return {
        ok: false,
        status: 402,
        label:
          '🔴 HTTP 402 차단 (선불 크레딧 소진 키 — 결제 미연결 새 AI Studio 무료 키로 교체 시 보조 에이전트 비용 $0)',
      };
    }
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        label: '🟡 HTTP 429 쿼터 제한 (OpenAI 경량 폴백 중)',
      };
    }
    return {
      ok: false,
      status: res.status,
      label: `🔴 오류 (${res.status}) — OpenAI 경량 폴백 중`,
    };
  } catch (err) {
    return {
      ok: false,
      status: res?.status || 'error',
      label: `🔴 오류 (${res?.status || err.message}) — OpenAI 경량 폴백 중`,
    };
  }
}

function buildProgressBar(ratio) {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

export function formatCostReport(geminiHealth = null, now = new Date()) {
  const state = getBudgetState(now);
  const { monthKey, budgetUsd, spentUsd, remainingUsd, ratio, pct, mode, monthData } = state;

  const modeLabel =
    mode === 'blocked'
      ? '🔴 한도 도달 정지 (100%+)'
      : mode === 'economy'
        ? '🟠 자동 절전 모드 (85%+ · gpt-4.1 경량 체인)'
        : mode === 'warning'
          ? '🟡 주의 구간 (70%+)'
          : '🟢 정상 (고객용 gpt-5.5 / 보조 경량 티어링)';

  const modelRows = Object.entries(monthData.byModel || {})
    .sort((a, b) => (b[1].spentUsd || 0) - (a[1].spentUsd || 0))
    .slice(0, 6)
    .map(
      ([name, stats]) =>
        `  • ${name}: $${Number(stats.spentUsd || 0).toFixed(4)} (${stats.calls}회)`
    );

  const roleRows = Object.entries(monthData.byRole || {})
    .sort((a, b) => (b[1].spentUsd || 0) - (a[1].spentUsd || 0))
    .slice(0, 6)
    .map(
      ([name, stats]) =>
        `  • ${name}: $${Number(stats.spentUsd || 0).toFixed(4)} (${stats.calls}회)`
    );

  const geminiLine = geminiHealth?.label || '⚪ 미확인 (/cost 실행 시 실시간 점검)';
  const openaiCalls = Math.max(0, Number(monthData.calls || 0) - Number(monthData.geminiFreeCalls || 0));

  const lines = [
    `💰 [AI 비용 · 예산 현황 — ${monthKey} (KST)]`,
    ``,
    `• 사용액: $${spentUsd.toFixed(4)} / $${budgetUsd.toFixed(2)} (${pct}%)`,
    `• 진행률: [${buildProgressBar(ratio)}] 잔여 $${remainingUsd.toFixed(4)}`,
    `• 상태: ${modeLabel}`,
    ``,
    `📊 호출 및 토큰 (누적):`,
    `  • 총 호출: ${monthData.calls || 0}회 (OpenAI ${openaiCalls}회 · Gemini 무료 ${monthData.geminiFreeCalls || 0}회)`,
    `  • 입력: ${(monthData.promptTokens || 0).toLocaleString()} (캐시 ${(monthData.cachedTokens || 0).toLocaleString()})`,
    `  • 출력: ${(monthData.completionTokens || 0).toLocaleString()} (추론 ${(monthData.reasoningTokens || 0).toLocaleString()} 포함)`,
    ``,
    `🤖 모델별 비용:`,
    ...(modelRows.length > 0 ? modelRows : ['  (이번 달 기록 없음)']),
    ``,
    `🧩 역할별 비용:`,
    ...(roleRows.length > 0 ? roleRows : ['  (이번 달 기록 없음)']),
    ``,
    `🔑 Gemini 키 상태: ${geminiLine}`,
    ``,
    `⚙️ 한도 변경: /budget <금액> (예: /budget 15)`,
    `※ 추정 비용은 보수적 단가 기준(실제 청구서와 소폭 차이 가능)`,
  ];

  return lines.join('\n');
}
