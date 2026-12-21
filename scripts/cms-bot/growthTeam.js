import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateJson } from './llmClient.js';
import {
  fetchGA4Summary,
  fetchPromoPageContext,
  fetchUtmPerformance,
} from './ga4Reporter.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const ledgerPath = path.join(scriptDir, '.promo-ledger.json');

const FIXED_TEST_POOL = [
  '/hogu',
  '/teto-egen',
  '/test',
  '/dopamine',
  '/sbti',
  '/compatibility',
  '/drunk',
  '/subscriptionSpenderQuiz',
  '/officePhoneUsageKkondaeLevel',
];

const IGNORED_PATHS = new Set([
  '/',
  '/results',
  '/blog',
  '/about',
  '/privacy',
  '/terms',
  '/contact',
]);

const WRITER_PERSONAS = [
  { id: 'W1', name: '썰/고백 계정 운영자 (1인칭, 실화 톤)' },
  { id: 'W2', name: '커뮤니티 밸런스게임·논쟁 장인' },
  { id: 'W3', name: '날카로운 관찰·불편한 진실 칼럼러' },
];

const BANNED_REGEX =
  /한 적 있지\?|알아보자|필수야|궁금하지\?|'이것'|이것 때문|지금 바로|꿀팁|여러분|소개합니다|공감하면|손 들어|함께 살펴|뭐 봄\?|나만 갈림|소름임|레전드|[가-힣]충(?=[\s.,!?~)]|$)/;

const CROSS_TEST_LEAK_REGEX = /리트리버|호구력|붉은 여우|9번 문항/;

const STYLE_GUIDE_TEXT = `[톤 가이드 — 주제·문장 차용 절대 금지, 말투만 참고]
나쁜 예(AI 티): "카톡 답장 속도는 설렐 때 말고 바쁠 때 봐야 진짜임. 누가 읽씹하고 누가 이모티콘만 보냄. 너네는 1) 속도 2) 내용 뭐 봄?"
→ 문제: 억지 '~임' 연발, 비문인 질문, 템플릿 같은 1)/2) 강요.
좋은 예: "답장 빠른 사람보다 바쁠 때도 '지금 회의 중이라 이따 연락할게' 한 줄 남기는 사람이 훨씬 오래 가더라.\n연애든 친구든 결국 그 한 줄이 쌓이는 듯."
→ 장면 하나, 자연스러운 문장, 억지 질문 없음.`;

async function fetchLivePageExcerpt(targetPath) {
  try {
    const clean = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
    const res = await fetch(`https://mbtifinder.com${clean}`);
    if (!res.ok) return '';
    const html = await res.text();
    const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    let inner = mainMatch ? mainMatch[1] : bodyMatch ? bodyMatch[1] : html;
    inner = inner
      .replace(/<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
    return inner.slice(0, 1200);
  } catch {
    return '';
  }
}

function loadLedger() {
  try {
    if (fs.existsSync(ledgerPath)) {
      const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.campaigns) return parsed;
    }
  } catch (e) {
    console.warn(`[growthTeam] Failed to read ledger ${ledgerPath}:`, e.message);
  }
  return { campaigns: {} };
}

function saveLedger(ledger) {
  try {
    fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2), 'utf8');
  } catch (e) {
    console.warn(`[growthTeam] Failed to write ledger ${ledgerPath}:`, e.message);
  }
}

function addUsage(acc, usage) {
  if (!usage) return acc;
  acc.prompt_tokens += Number(usage.prompt_tokens || 0);
  acc.completion_tokens += Number(usage.completion_tokens || 0);
  acc.total_tokens += Number(usage.total_tokens || 0);
  acc.reasoning_tokens += Number(usage.completion_tokens_details?.reasoning_tokens || 0);
  return acc;
}

function compositeVariantScore(metrics, gaSessions = 0) {
  if (!metrics) return 0;
  return (
    Number(metrics.replies || 0) * 4 +
    Number(metrics.reposts || 0) * 3 +
    Number(metrics.likes || 0) +
    Number(gaSessions || 0) * 10
  );
}

function buildUtmUrl(targetPath, campaignId, variantTag) {
  const clean = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  const params = new URLSearchParams({
    utm_source: 'threads',
    utm_medium: 'social',
    utm_campaign: campaignId,
    utm_content: variantTag,
  });
  return `https://mbtifinder.com${clean}?${params.toString()}`;
}

function extractLinkedTestPath(ctx) {
  if (ctx?.kind !== 'blog' || !ctx?.realHooks) return null;
  const m = String(ctx.realHooks).match(/연계 테스트 경로:\s*https?:\/\/mbtifinder\.com(\/[^\s]+)/i);
  return m ? m[1] : null;
}

function normalizePath(p) {
  if (!p) return null;
  let clean = String(p).trim().split('?')[0].replace(/\/$/, '');
  if (!clean) clean = '/';
  if (!clean.startsWith('/')) clean = `/${clean}`;
  return clean;
}

async function pickTargetPath(ledger) {
  const cutoffMs = Date.now() - 6 * 24 * 60 * 60 * 1000;
  const recentPaths = new Set(
    Object.values(ledger.campaigns || {})
      .filter((c) => new Date(c.createdAt || 0).getTime() >= cutoffMs)
      .map((c) => normalizePath(c.path))
      .filter(Boolean)
  );

  const ga4 = await fetchGA4Summary(14).catch(() => null);
  const ga4Candidates = (ga4?.topPages || [])
    .map((p) => normalizePath(p.path))
    .filter((p) => p && !IGNORED_PATHS.has(p) && !p.endsWith('/results'));

  const merged = [];
  const seen = new Set();
  for (const p of [...ga4Candidates, ...FIXED_TEST_POOL]) {
    if (!seen.has(p) && !recentPaths.has(p)) {
      seen.add(p);
      merged.push(p);
    }
  }

  // Prefer quiz/test paths over /blog/*
  const quizFirst = merged.filter((p) => !p.startsWith('/blog/') && p !== '/type');
  return quizFirst[0] || merged[0] || '/hogu';
}

function buildLearning(ledger, utmPerf = []) {
  const utmMap = new Map();
  for (const u of utmPerf) {
    utmMap.set(`${u.campaign}::${u.variant}`, u);
  }

  const scored = [];
  for (const c of Object.values(ledger.campaigns || {})) {
    for (const v of c.variants || []) {
      if (!v.metrics) continue;
      const utm = utmMap.get(`${c.id}::${v.vid}`);
      const gaSessions = utm?.sessions || 0;
      scored.push({
        campaignId: c.id,
        vid: v.vid,
        path: c.path,
        format: v.format,
        post: v.post,
        metrics: v.metrics,
        gaSessions,
        score: compositeVariantScore(v.metrics, gaSessions),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const winners = scored.slice(0, 4);
  const loserPool = scored.filter((x) => Number(x.metrics?.views || 0) > 0);
  const losers = loserPool.slice(-2).filter((l) => !winners.some((w) => w.campaignId === l.campaignId && w.vid === l.vid));
  return { winners, losers };
}

function formatLearningBlock(learning) {
  if (learning.winners.length > 0) {
    const winText = learning.winners
      .map(
        (w, i) =>
          `승리 ${i + 1} (${w.format}, 점수 ${w.score}, 조회 ${w.metrics.views}/댓글 ${w.metrics.replies}/GA4 ${w.gaSessions}):\n${w.post}`
      )
      .join('\n\n');
    const loseText =
      learning.losers.length > 0
        ? `\n\n[성과 저조 — 피해야 할 패턴]\n` +
          learning.losers
            .map((l) => `- (${l.format}, 조회 ${l.metrics.views}/댓글 ${l.metrics.replies}): ${l.post.slice(0, 120)}`)
            .join('\n')
        : '';
    return (
      `[우리 계정 실제 승리 포스트 — 리듬과 구조 학습, 문장 복사 금지]\n` +
      `승리 포스트는 다른 페이지에 대한 글일 수 있으니 리듬·구조만 참고하고 내용·결과명·문항은 절대 가져오지 마라.\n\n` +
      `${winText}${loseText}`
    );
  }

  return STYLE_GUIDE_TEXT;
}

/**
 * Deterministic hard quality filter for Threads drafts.
 * Exported for unit testing.
 */
export function hardFilter(post, comment = '') {
  const reasons = [];
  const p = String(post || '').trim();
  const c = String(comment || '').trim();
  const combined = `${p}\n${c}`;

  if (/https?:\/\//i.test(p)) reasons.push('본문에 URL 포함 금지');
  if (/#\S/.test(p)) reasons.push('본문에 해시태그 포함 금지');

  const emojiMatches = p.match(/\p{Extended_Pictographic}/gu) || [];
  if (emojiMatches.length > 1) reasons.push(`본문 이모지 초과 (${emojiMatches.length}개, 최대 1개)`);

  if (p.length < 30 || p.length > 280) reasons.push(`본문 길이 이탈 (${p.length}자, 30~280자)`);

  const firstLine = (p.split(/\r?\n/)[0] || '').trim();
  if (firstLine.length > 60) reasons.push(`첫 줄 훅 과다 (${firstLine.length}자, 최대 60자)`);

  const bannedMatch = combined.match(BANNED_REGEX);
  if (bannedMatch) reasons.push(`금지 표현 감지: "${bannedMatch[0]}"`);

  return { ok: reasons.length === 0, reasons };
}

function makeWriterPrompt({ persona, angle, ctx, learningBlock, avoid, linkedTestPath, retryReasons = [] }) {
  const funnelNote = linkedTestPath
    ? `\n[교차 퍼널 지침]\n이 글은 칼럼이며 연계 테스트(${linkedTestPath})가 있다. 최소 1개 draft는 firstComment에서 연계 테스트를 미끼로 두고, replyComment에서 이 칼럼을 연결하라. (단, URL은 절대 쓰지 말고 코드가 붙인다.)`
    : '';
  const retryNote =
    retryReasons.length > 0
      ? `\n\n[이전 작성 실패 사유 — 반드시 모두 해결]\n- ${retryReasons.join('\n- ')}`
      : '';

  return {
    system: `너는 ${persona.name} 페르소나의 한국 스레드(Threads) 상위 1% 카피라이터야.
AI 요약 봇 티가 0%인, 진짜 한국 2030이 스마트폰으로 툭 올린 것 같은 포스트 3개를 JSON으로 작성해.

[문체 — 가장 중요]
1. 실제 한국 20~30대가 스레드에 쓰는 자연스러운 구어체(반말·'~임'체 섞어도 됨)로 쓰되, 소리 내어 읽었을 때 어색하거나 문법·호응이 틀린 문장은 절대 쓰지 마라.
2. 밈·줄임말·인터넷 말투를 억지로 끼워 넣지 마라. '~임.' 연발, '소름', '레전드', '미쳤음', '~충' 같은 표현은 AI 티와 비하의 대표 신호다.
3. 포스트 하나 = 관찰 또는 장면 하나. 설명을 늘어놓지 말고 구체적인 장면 1개로 공감시켜라.
[구조]
4. post는 2~5줄, 30~280자. 첫 줄은 그것만 읽어도 뜻이 통하는 완결된 문장.
5. 결론·해결책은 본문에서 다 풀지 말고 궁금증을 남겨라.
6. 질문으로 끝내는 건 자연스러울 때만. 3개 초안 중 숫자 선택지(1) 2))를 쓰는 건 최대 1개. "뭐 봄?", "나만 갈림?" 같은 비문 금지.
[사실성]
7. [대상 페이지]에 실제로 있는 내용만 근거로 써라. 페이지에 없는 결과·기능·수치를 지어내지 말고, 다른 테스트의 이름·결과명·문항 번호를 끌어오지 마라.
[형식]
8. 본문·댓글 어디에도 URL 금지(코드가 붙인다). 해시태그 금지. 본문 이모지 최대 1개.
9. 금지 표현: ~한 적 있지?, 알아보자, 필수야, 궁금하지?, '이것', 이것 때문, 지금 바로, 꿀팁, 여러분, 소개합니다, 공감하면, 손 들어, 함께 살펴
10. firstComment: 광고처럼 보이지 않게, 친구에게 말하듯 링크를 눌러볼 이유 1줄 (URL 없이). replyComment: 필요할 때만 1줄, 아니면 "".${funnelNote}

[출력 JSON 형식]
{
  "drafts": [
    { "format": "${angle.format}", "post": "...", "firstComment": "...", "replyComment": "" },
    { "format": "${angle.format}", "post": "...", "firstComment": "...", "replyComment": "" },
    { "format": "${angle.format}", "post": "...", "firstComment": "...", "replyComment": "" }
  ]
}`,
    user:
      `[대상 페이지]\n제목: ${ctx.title}\n요약: ${ctx.summary}\n세부: ${ctx.detail}\n` +
      `${ctx.realHooks ? `${ctx.realHooks}\n\n` : '\n'}` +
      `[전략가 브리프]\n포맷: ${angle.format}\n트리거: ${angle.trigger}\n브리프: ${angle.brief}\n훅 아이디어: ${angle.hookIdea}\n` +
      `피할 것: ${(avoid || []).join(' / ') || '없음'}\n\n` +
      `${learningBlock}${retryNote}`,
  };
}

function calcPanelScore(scores) {
  const stop = Number(scores?.stop || 0);
  const comment = Number(scores?.comment || 0);
  const click = Number(scores?.click || 0);
  const share = Number(scores?.share || 0);
  const natural = Number(scores?.natural || 0);
  const aiSmell = Number(scores?.aiSmell || 0);
  return comment * 0.25 + click * 0.25 + stop * 0.15 + share * 0.1 + natural * 0.25 - Math.max(0, aiSmell - 3) * 0.5;
}

function isEligible(item) {
  return Number(item?.scores?.natural || 0) >= 7 && Number(item?.scores?.aiSmell ?? 10) <= 5;
}

function selectFinal(ranked) {
  const eligible = ranked.filter(isEligible).sort((a, b) => b.panelScore - a.panelScore);
  if (eligible.length === 0) return [];
  const topScore = eligible[0].panelScore;
  const picked = [];
  const usedFormats = new Set();
  let numberedCount = 0;

  const canAdd = (item) => {
    const isNumbered = /(^|\n)\s*1\)/.test(item.post);
    if (isNumbered && numberedCount >= 1) return false;
    return true;
  };
  const push = (item) => {
    picked.push(item);
    usedFormats.add(item.format);
    if (/(^|\n)\s*1\)/.test(item.post)) numberedCount++;
  };

  // Prefer distinct formats only among candidates within 1.0 points of the top score
  for (const item of eligible) {
    if (picked.length >= 3) break;
    if (topScore - item.panelScore <= 1.0 && !usedFormats.has(item.format) && canAdd(item)) {
      push(item);
    }
  }
  for (const item of eligible) {
    if (picked.length >= 3) break;
    if (!picked.includes(item) && canAdd(item)) {
      push(item);
    }
  }
  return picked;
}

async function judgeCandidates(openai, ctx, candidates, usage, modelsUsed) {
  const judgePayload = candidates.map((d, idx) => ({
    idx,
    format: d.format,
    post: d.post,
    firstComment: d.firstComment,
    replyComment: d.replyComment,
  }));

  const judgeRes = await generateJson(openai, {
    role: 'judge',
    temperature: 0.2,
    system: `너는 한국 스레드(Threads) 오디언스 패널 5명을 시뮬레이션하는 냉정한 심사위원장이야.
[5명의 패널]
1. 26세 마케터 INFP 여성
2. 31세 백엔드 개발자 ISTJ 남성
3. 23세 대학생 ENFP 여성
4. 29세 간호사 ESFJ 여성
5. 34세 기혼 직장인 ENTJ 남성

각 후보 글에 대해 5명의 평균 점수(1~10, 소수점 1자리 가능)를 매겨라:
- stop: 첫 줄만 보고 스크롤 멈출 확률
- comment: 댓글 달고 싶어지는 강도
- click: 첫 댓글 링크 누를 궁금증(Open Loop)
- share: 친구에게 보내거나 리포스트할 확률
- natural: 한국어 원어민이 실제로 쓴 것처럼 자연스러운가. 비문·어색한 호응·억지 밈·템플릿 같은 '1) 2) 뭐 봄?' 구조면 낮게
- aiSmell: AI/광고 봇 티 (1=완전 진짜 사람, 10=누가 봐도 AI)

- 자연스럽지 않은 글은 아무리 자극적이어도 낮게 평가하라.
- 대상 페이지에 없는 주장을 하면 aiSmell을 높게 매겨라.
- 한 줄 한국어 총평(reason)과 구체적 개선 포인트 1개(fix)를 반드시 작성하라.

[출력 JSON 형식]
{
  "results": [
    {
      "idx": 0,
      "scores": { "stop": 8.0, "comment": 7.5, "click": 7.6, "share": 7.0, "natural": 8.0, "aiSmell": 2.0 },
      "reason": "한 줄 총평",
      "fix": "한 줄 개선 지시"
    }
  ]
}`,
    user: `대상 페이지: ${ctx.title} — ${ctx.summary}\n${JSON.stringify(judgePayload)}`,
  });
  addUsage(usage, judgeRes.usage);
  modelsUsed.judge = judgeRes.model;

  const judgeMap = new Map();
  for (const r of judgeRes.data?.results || []) {
    judgeMap.set(Number(r.idx), r);
  }

  return candidates.map((d, idx) => {
    const jr = judgeMap.get(idx) || {
      scores: { stop: 5, comment: 5, click: 5, share: 5, natural: 5, aiSmell: 4 },
      reason: '기본 점수 적용',
      fix: '더 평범하고 자연스러운 문장으로 다듬어라.',
    };
    const panelScore = Number(calcPanelScore(jr.scores).toFixed(1));
    return {
      ...d,
      idx,
      scores: jr.scores,
      panelScore,
      naturalScore: Number(jr.scores?.natural || 0),
      panelReason: String(jr.reason || '').trim(),
      panelFix: String(jr.fix || '').trim(),
    };
  });
}

/**
 * Run the full Growth Team v3 pipeline:
 * Strategist -> 3 parallel Copywriters (9 drafts) -> Hard Filter -> 5-persona Audience Panel -> Editor/Closer -> UTM
 */
export async function runGrowthTeam(openai, targetPath = null, { persist = true } = {}) {
  const ledger = loadLedger();
  const resolvedPath = normalizePath(targetPath) || (await pickTargetPath(ledger));
  const ctx = await fetchPromoPageContext(resolvedPath);
  if (
    ctx.kind === 'page' ||
    ctx.kind === 'mbti' ||
    resolvedPath.startsWith('/compatibility') ||
    resolvedPath.startsWith('/type')
  ) {
    const excerpt = await fetchLivePageExcerpt(resolvedPath);
    if (excerpt) {
      ctx.realHooks = `${ctx.realHooks || ''}\n\n[실제 페이지 본문 발췌 — 이 내용 안에서만 주장할 것]\n${excerpt}`;
    }
  }
  const linkedTestPath = extractLinkedTestPath(ctx);

  const [ga4, utmPerf] = await Promise.all([
    fetchGA4Summary(28).catch(() => null),
    fetchUtmPerformance(60).catch(() => []),
  ]);

  const learning = buildLearning(ledger, utmPerf);
  const learningBlock = formatLearningBlock(learning);

  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, reasoning_tokens: 0 };
  const modelsUsed = {};

  // 1. Head of Growth / Strategist
  const stratRes = await generateJson(openai, {
    role: 'strategist',
    temperature: 0.7,
    system: `너는 전 세계 상위 1% 수준의 한국 스레드(Threads) 그로스 총괄 전략가야.
제공된 콘텐츠/테스트 데이터와 GA4 현황, 과거 승리/패배 포스트를 분석해 댓글과 클릭이 폭발할 3가지 캠페인 앵글을 설계해.

[규칙]
1. angles는 정확히 3개, 각 format은 서로 다른 3개를 고른다. (허용: balance | confession | hot_take | tribe_callout | micro_story)
2. trigger 허용값: identity | curiosity_gap | controversy | confession | social_proof
3. 제공된 realHooks에 실제 문항·선택지·결과 유형명이 있으면 최소 1개 이상 앵글에서 반드시 구체적으로 인용하라.
4. 거짓 수치·없는 기능 창작 금지.

[출력 JSON 형식]
{
  "audience": "핵심 타겟 1줄",
  "coreTension": "공유/논쟁을 만드는 핵심 심리 갈등 1줄",
  "angles": [
    { "format": "balance", "brief": "...", "hookIdea": "...", "trigger": "controversy" },
    { "format": "confession", "brief": "...", "hookIdea": "...", "trigger": "confession" },
    { "format": "hot_take", "brief": "...", "hookIdea": "...", "trigger": "curiosity_gap" }
  ],
  "avoid": ["피할 패턴1", "피할 패턴2"]
}`,
    user:
      `[대상 페이지]\n경로: ${resolvedPath}\n제목: ${ctx.title}\n요약: ${ctx.summary}\n세부: ${ctx.detail}\n` +
      `${ctx.realHooks ? `${ctx.realHooks}\n\n` : '\n'}` +
      `[GA4 28일 요약]\n${
        ga4
          ? JSON.stringify({
              current: ga4.current,
              topPages: (ga4.topPages || []).slice(0, 6),
              channels: (ga4.channels || []).slice(0, 6),
            })
          : '데이터 없음'
      }\n\n${learningBlock}`,
  });
  addUsage(usage, stratRes.usage);
  modelsUsed.strategist = stratRes.model;

  const strategy = stratRes.data || {};
  const fallbackFormats = ['balance', 'confession', 'hot_take'];
  const rawAngles = Array.isArray(strategy.angles) ? strategy.angles.slice(0, 3) : [];
  while (rawAngles.length < 3) {
    rawAngles.push({
      format: fallbackFormats[rawAngles.length],
      brief: `${ctx.title}에서 가장 찔리는 순간을 꺼내 댓글 논쟁을 만든다.`,
      hookIdea: ctx.title,
      trigger: 'curiosity_gap',
    });
  }
  // Enforce distinct formats across the 3 angles
  const seenAngleFormats = new Set();
  const angles = rawAngles.map((a, i) => {
    let fmt = ['balance', 'confession', 'hot_take', 'tribe_callout', 'micro_story'].includes(a.format)
      ? a.format
      : fallbackFormats[i];
    if (seenAngleFormats.has(fmt)) {
      fmt = ['balance', 'confession', 'hot_take', 'tribe_callout', 'micro_story'].find((f) => !seenAngleFormats.has(f)) || fmt;
    }
    seenAngleFormats.add(fmt);
    return { ...a, format: fmt };
  });

  // 2. Copywriter Squad (3 parallel writers -> 9 drafts)
  const writerResults = await Promise.all(
    WRITER_PERSONAS.map((persona, i) => {
      const prompt = makeWriterPrompt({
        persona,
        angle: angles[i],
        ctx,
        learningBlock,
        avoid: strategy.avoid,
        linkedTestPath,
      });
      return generateJson(openai, {
        role: 'copy',
        temperature: 0.95,
        system: prompt.system,
        user: prompt.user,
      }).then((res) => {
        addUsage(usage, res.usage);
        modelsUsed.copy = modelsUsed.copy || res.model;
        return { writerIdx: i, drafts: Array.isArray(res.data?.drafts) ? res.data.drafts : [] };
      });
    })
  );

  let rawCandidateCount = 0;
  const survivors = [];
  const failedReasonsByWriter = [[], [], []];

  const checkDraft = (post, firstComment, replyComment) => {
    const res = hardFilter(post, `${firstComment}\n${replyComment}`);
    const reasons = [...res.reasons];
    if (resolvedPath !== '/hogu' && CROSS_TEST_LEAK_REGEX.test(`${post}\n${firstComment}\n${replyComment}`)) {
      reasons.push('다른 테스트 내용 혼입');
    }
    return { ok: reasons.length === 0, reasons };
  };

  for (const wr of writerResults) {
    for (const d of wr.drafts.slice(0, 3)) {
      rawCandidateCount++;
      const cleanDraft = {
        writerIdx: wr.writerIdx,
        format: d.format || angles[wr.writerIdx].format,
        post: String(d.post || '').trim(),
        firstComment: String(d.firstComment || '').trim(),
        replyComment: String(d.replyComment || '').trim(),
      };
      const check = checkDraft(cleanDraft.post, cleanDraft.firstComment, cleanDraft.replyComment);
      if (check.ok) survivors.push(cleanDraft);
      else failedReasonsByWriter[wr.writerIdx].push(...check.reasons);
    }
  }

  // Retry once for writers whose drafts all failed if fewer than 3 survived
  if (survivors.length < 3) {
    const failedWriters = [0, 1, 2].filter((wi) => !survivors.some((s) => s.writerIdx === wi));
    if (failedWriters.length > 0) {
      const retryIdx = failedWriters[0];
      const uniqueReasons = Array.from(new Set(failedReasonsByWriter[retryIdx])).slice(0, 6);
      const retryPrompt = makeWriterPrompt({
        persona: WRITER_PERSONAS[retryIdx],
        angle: angles[retryIdx],
        ctx,
        learningBlock,
        avoid: strategy.avoid,
        linkedTestPath,
        retryReasons: uniqueReasons,
      });
      const retryRes = await generateJson(openai, {
        role: 'copy',
        temperature: 0.9,
        system: retryPrompt.system,
        user: retryPrompt.user,
      });
      addUsage(usage, retryRes.usage);
      for (const d of Array.isArray(retryRes.data?.drafts) ? retryRes.data.drafts.slice(0, 3) : []) {
        rawCandidateCount++;
        const cleanDraft = {
          writerIdx: retryIdx,
          format: d.format || angles[retryIdx].format,
          post: String(d.post || '').trim(),
          firstComment: String(d.firstComment || '').trim(),
          replyComment: String(d.replyComment || '').trim(),
        };
        if (checkDraft(cleanDraft.post, cleanDraft.firstComment, cleanDraft.replyComment).ok) {
          survivors.push(cleanDraft);
        }
      }
    }
  }

  if (survivors.length === 0) {
    throw new Error('하드 필터를 통과한 후보 초안이 0건입니다.');
  }

  // 3. Audience Panel Judge (5 personas in 1 call)
  let ranked = (await judgeCandidates(openai, ctx, survivors, usage, modelsUsed)).sort(
    (a, b) => b.panelScore - a.panelScore
  );

  // If fewer than 2 candidates meet naturalness gate (natural >= 7 && aiSmell <= 5), run 1 extra round
  if (ranked.filter(isEligible).length < 2) {
    const ineligible = ranked.filter((x) => !isEligible(x));
    const feedbackLines = ineligible
      .slice(0, 5)
      .map((x) => `${x.panelReason} → ${x.panelFix}`)
      .filter(Boolean);
    feedbackLines.push('더 평범하고 자연스러운 문장으로');
    const retryReasons = feedbackLines.slice(0, 6);

    const extraWriterResults = await Promise.all(
      WRITER_PERSONAS.map((persona, i) => {
        const prompt = makeWriterPrompt({
          persona,
          angle: angles[i],
          ctx,
          learningBlock,
          avoid: strategy.avoid,
          linkedTestPath,
          retryReasons,
        });
        return generateJson(openai, {
          role: 'copy',
          temperature: 0.85,
          system: prompt.system,
          user: prompt.user,
        }).then((res) => {
          addUsage(usage, res.usage);
          return { writerIdx: i, drafts: Array.isArray(res.data?.drafts) ? res.data.drafts : [] };
        });
      })
    );

    const extraSurvivors = [];
    for (const wr of extraWriterResults) {
      for (const d of wr.drafts.slice(0, 3)) {
        rawCandidateCount++;
        const cleanDraft = {
          writerIdx: wr.writerIdx,
          format: d.format || angles[wr.writerIdx].format,
          post: String(d.post || '').trim(),
          firstComment: String(d.firstComment || '').trim(),
          replyComment: String(d.replyComment || '').trim(),
        };
        if (checkDraft(cleanDraft.post, cleanDraft.firstComment, cleanDraft.replyComment).ok) {
          extraSurvivors.push(cleanDraft);
          survivors.push(cleanDraft);
        }
      }
    }

    if (extraSurvivors.length > 0) {
      const extraRanked = await judgeCandidates(openai, ctx, extraSurvivors, usage, modelsUsed);
      ranked = [...ranked, ...extraRanked].sort((a, b) => b.panelScore - a.panelScore);
    }
  }

  const selected = selectFinal(ranked);
  if (selected.length === 0) {
    throw new Error('자연스러움 기준(natural≥7)을 통과한 후보가 없습니다');
  }

  // 4. Editor / Closer (polish selected winners + reels script for #1)
  const editorRes = await generateJson(openai, {
    role: 'editor',
    temperature: 0.55,
    system: `너는 최종 데스크를 보는 상위 1% 스레드 수석 에디터(Editor/Closer)야.
선정된 후보를 각각의 panelFix를 반영해 더 자연스럽고 깔끔하게 다듬고, 1위 후보 기반의 15초 릴스/쇼츠 대본을 작성해.

[절대 규칙]
1. 자연스러움 최우선: 어색하거나 과한 표현은 더 평범하고 자연스러운 말로 바꿔라. 더 자극적으로 만들지 마라.
2. 숫자 선택지 구조를 새로 추가하지 마라.
3. 원래 format과 말투는 유지하고 AI체로 되돌리지 마라.
4. URL(#, https://)을 절대 넣지 마라. 본문 이모지 최대 1개, 30~280자, 첫 줄 60자 이하.
5. 금지 표현: ~한 적 있지?, 알아보자, 필수야, 궁금하지?, '이것', 이것 때문, 지금 바로, 꿀팁, 여러분, 소개합니다, 공감하면, 손 들어, 함께 살펴, 뭐 봄?, 나만 갈림, 소름임, 레전드, ~충
6. firstComment는 1줄(URL 없음), replyComment는 원래 있던 경우에만 1줄(없으면 "").

[출력 JSON 형식]
{
  "variants": [
    { "idx": 0, "post": "...", "firstComment": "...", "replyComment": "" }
  ],
  "reels": {
    "hook0_3": "0~3초 시선 고정 1줄",
    "body3_10": "3~10초 현실 팩폭 2줄",
    "cta10_15": "10~15초 자연스러운 행동 유도 1줄"
  }
}`,
    user: JSON.stringify(
      selected.map((s, pos) => ({
        idx: pos,
        format: s.format,
        post: s.post,
        firstComment: s.firstComment,
        replyComment: s.replyComment,
        panelScore: s.panelScore,
        naturalScore: s.naturalScore,
        panelFix: s.panelFix,
      }))
    ),
  });
  addUsage(usage, editorRes.usage);
  modelsUsed.editor = editorRes.model;

  const editedMap = new Map();
  for (const ev of editorRes.data?.variants || []) {
    editedMap.set(Number(ev.idx), ev);
  }

  const campaignId = 'g' + crypto.randomBytes(3).toString('hex');
  const vids = ['a', 'b', 'c'];

  const variants = selected.map((orig, pos) => {
    const vid = vids[pos];
    const edited = editedMap.get(pos);
    let post = orig.post;
    let firstComment = orig.firstComment;
    let replyComment = orig.replyComment;

    if (edited) {
      const ePost = String(edited.post || '').trim();
      const eFirst = String(edited.firstComment || '').trim();
      const eReply = String(edited.replyComment || '').trim();
      if (checkDraft(ePost, eFirst, eReply).ok) {
        post = ePost;
        firstComment = eFirst || orig.firstComment;
        replyComment = eReply;
      }
    }

    const utmUrl = buildUtmUrl(resolvedPath, campaignId, vid);
    const hasCrossFunnel = Boolean(linkedTestPath && replyComment);
    const firstTargetUrl = hasCrossFunnel ? buildUtmUrl(linkedTestPath, campaignId, vid) : utmUrl;
    const replyTargetUrl = hasCrossFunnel
      ? buildUtmUrl(resolvedPath, campaignId, `${vid}r`)
      : replyComment
      ? buildUtmUrl(resolvedPath, campaignId, `${vid}r`)
      : '';

    return {
      vid,
      format: orig.format,
      post,
      firstComment: `${firstComment} ${firstTargetUrl}`.trim(),
      replyComment: replyComment ? `${replyComment} ${replyTargetUrl}`.trim() : '',
      utmUrl,
      panelScore: orig.panelScore,
      naturalScore: orig.naturalScore,
      panelReason: orig.panelReason,
      postedAt: null,
      metrics: null,
    };
  });

  const reels = {
    hook0_3: String(editorRes.data?.reels?.hook0_3 || '').trim(),
    body3_10: String(editorRes.data?.reels?.body3_10 || '').trim(),
    cta10_15: String(editorRes.data?.reels?.cta10_15 || '').trim(),
  };

  if (persist) {
    ledger.campaigns[campaignId] = {
      id: campaignId,
      path: resolvedPath,
      title: ctx.title,
      createdAt: new Date().toISOString(),
      variants,
      reels,
    };
    saveLedger(ledger);
  }

  return {
    campaignId,
    path: resolvedPath,
    title: ctx.title,
    ogImageUrl: ctx.ogImageUrl,
    strategy,
    angles,
    rawCandidateCount,
    survivorCount: survivors.length,
    modelsUsed,
    variants,
    reels,
    usage,
  };
}

export async function sendGrowthPackage(bot, openai, chatId, targetPath = null, opts = {}) {
  try {
    const ledger = loadLedger();
    const resolvedPath = normalizePath(targetPath) || (await pickTargetPath(ledger));
    const ctx = await fetchPromoPageContext(resolvedPath).catch(() => ({ title: resolvedPath }));
    const label = opts.sourceLabel ? ` (${opts.sourceLabel})` : '';

    await bot.sendMessage(
      chatId,
      `🧠 [Growth Team] ${ctx.title || resolvedPath} 캠페인 기획 중...${label}\n(전략가 → 카피라이터 3인 → 오디언스 패널 5인 → 에디터)`
    );

    const pkg = await runGrowthTeam(openai, resolvedPath, { persist: true });

    const header = [
      `🚀 [Growth Team 캠페인 패키지] ${pkg.title}`,
      `🆔 ${pkg.campaignId} | 대상: ${pkg.path} | 후보 ${pkg.rawCandidateCount}→통과 ${pkg.survivorCount}→선정 ${pkg.variants.length}`,
      `🤖 모델: 전략 ${pkg.modelsUsed.strategist} · 카피 ${pkg.modelsUsed.copy} · 패널 ${pkg.modelsUsed.judge}`,
    ].join('\n');

    const variantBlocks = pkg.variants.map((v) => {
      const lines = [
        `━━━━━━━━━━━━━━━`,
        `🔥 [${v.vid.toUpperCase()}안 · ${v.format} · 패널 ${v.panelScore}점 · 자연스러움 ${v.naturalScore ?? '-'}]`,
        v.post,
        ``,
        `↳ 첫 댓글: ${v.firstComment}`,
      ];
      if (v.replyComment) lines.push(`↳ 대댓글: ${v.replyComment}`);
      if (v.panelReason) lines.push(`💬 패널: ${v.panelReason}`);
      return lines.join('\n');
    });

    const footer = [
      `━━━━━━━━━━━━━━━`,
      `🎬 [릴스/쇼츠 15초 대본 — 1위안 기반]`,
      `• 0~3초: ${pkg.reels.hook0_3}`,
      `• 3~10초: ${pkg.reels.body3_10}`,
      `• 10~15초: ${pkg.reels.cta10_15}`,
      ``,
      `🖼️ OG 카드: ${pkg.ogImageUrl}`,
      `💡 하루 1개씩 올린 뒤 아래 버튼 클릭 → 24시간 뒤 /perf ${pkg.campaignId} ${pkg.variants[0]?.vid || 'a'} 조회수 좋아요 댓글 리포스트`,
    ].join('\n');

    const keyboard = {
      reply_markup: {
        inline_keyboard: [
          pkg.variants.map((v) => ({
            text: `✅ ${v.vid.toUpperCase()} 올림`,
            callback_data: `gp_post_${pkg.campaignId}_${v.vid}`,
          })),
          [{ text: '🔄 다시 기획', callback_data: `gp_regen_${pkg.campaignId}` }],
        ],
      },
    };

    const chunks = [];
    let current = header;
    for (const block of variantBlocks) {
      if ((current + '\n\n' + block).length > 3900) {
        chunks.push(current);
        current = block;
      } else {
        current += '\n\n' + block;
      }
    }
    if ((current + '\n\n' + footer).length > 3900) {
      chunks.push(current);
      chunks.push(footer);
    } else {
      chunks.push(current + '\n\n' + footer);
    }

    for (let i = 0; i < chunks.length; i++) {
      await bot.sendMessage(chatId, chunks[i], i === chunks.length - 1 ? keyboard : undefined);
    }
    return pkg;
  } catch (err) {
    console.error('[sendGrowthPackage error]', err);
    await bot.sendMessage(chatId, `❌ Growth Team 실패: ${err.message}`);
    return null;
  }
}

export async function handleGrowthCallback(bot, query, openai = null) {
  const data = query.data || '';
  if (!data.startsWith('gp_')) return false;

  const chatId = query.message?.chat?.id;
  await bot.answerCallbackQuery(query.id).catch(() => {});

  const postMatch = data.match(/^gp_post_([a-z0-9]+)_([abc])$/i);
  if (postMatch) {
    const [, campaignId, vid] = postMatch;
    const ledger = loadLedger();
    const campaign = ledger.campaigns[campaignId];
    const variant = campaign?.variants?.find((v) => v.vid === vid);
    if (!campaign || !variant) {
      await bot.sendMessage(chatId, `⚠️ 캠페인(${campaignId}/${vid})을 찾을 수 없습니다.`);
      return true;
    }
    variant.postedAt = new Date().toISOString();
    saveLedger(ledger);
    await bot.sendMessage(
      chatId,
      `기록 완료! 24시간 뒤 스레드 인사이트를 /perf ${campaignId} ${vid} 조회수 좋아요 댓글 리포스트 형식으로 알려주세요.`
    );
    return true;
  }

  const regenMatch = data.match(/^gp_regen_([a-z0-9]+)$/i);
  if (regenMatch) {
    const [, campaignId] = regenMatch;
    const ledger = loadLedger();
    const campaign = ledger.campaigns[campaignId];
    if (!campaign) {
      await bot.sendMessage(chatId, `⚠️ 캠페인(${campaignId})을 찾을 수 없습니다.`);
      return true;
    }
    if (!openai) {
      await bot.sendMessage(chatId, '⚠️ OpenAI 인스턴스가 연결되지 않아 다시 기획할 수 없습니다.');
      return true;
    }
    await sendGrowthPackage(bot, openai, chatId, campaign.path, { sourceLabel: '다시 기획' });
    return true;
  }

  return false;
}

export async function handlePerfCommand(bot, chatId, argsText = '') {
  const parts = String(argsText || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length !== 6) {
    return bot.sendMessage(
      chatId,
      `사용법: /perf <campaignId> <a|b|c> <조회수> <좋아요> <댓글> <리포스트>\n예시: /perf g1a2b3 a 12000 340 85 12`
    );
  }
  const [campaignId, vidRaw, viewsRaw, likesRaw, repliesRaw, repostsRaw] = parts;
  const vid = vidRaw.toLowerCase();
  const views = Number.parseInt(viewsRaw, 10);
  const likes = Number.parseInt(likesRaw, 10);
  const replies = Number.parseInt(repliesRaw, 10);
  const reposts = Number.parseInt(repostsRaw, 10);

  if (!['a', 'b', 'c'].includes(vid) || [views, likes, replies, reposts].some((n) => !Number.isFinite(n) || n < 0)) {
    return bot.sendMessage(chatId, '⚠️ 입력값 형식이 올바르지 않습니다. (a|b|c 및 0 이상 정수)');
  }

  const ledger = loadLedger();
  const campaign = ledger.campaigns[campaignId];
  const variant = campaign?.variants?.find((v) => v.vid === vid);
  if (!campaign || !variant) {
    return bot.sendMessage(chatId, `⚠️ 캠페인 ${campaignId}/${vid} 를 찾을 수 없습니다.`);
  }

  variant.metrics = { views, likes, replies, reposts };
  if (!variant.postedAt) variant.postedAt = new Date().toISOString();
  saveLedger(ledger);

  const engRate = views > 0 ? (((likes + replies + reposts) / views) * 100).toFixed(2) : '0.00';
  const utmPerf = await fetchUtmPerformance(60);
  const matched = utmPerf.find((u) => u.campaign === campaignId && u.variant === vid);
  const gaSessions = matched?.sessions || 0;
  const gaCompletions = matched?.completions || 0;
  const score = compositeVariantScore(variant.metrics, gaSessions);

  return bot.sendMessage(
    chatId,
    `✅ 성과 저장 완료 (${campaignId}/${vid} · ${variant.format})\n` +
      `• 조회 ${views.toLocaleString()} | 좋아요 ${likes} | 댓글 ${replies} | 리포스트 ${reposts}\n` +
      `• 참여율: ${engRate}%\n` +
      `• GA4 UTM 세션: ${gaSessions} (테스트 완료 ${gaCompletions})\n` +
      `• 학습 종합 점수: ${score}점`
  );
}

export async function sendGrowthLeaderboard(bot, chatId) {
  const ledger = loadLedger();
  const utmPerf = await fetchUtmPerformance(30);
  const utmMap = new Map(utmPerf.map((u) => [`${u.campaign}::${u.variant}`, u]));
  const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;

  const rows = [];
  for (const c of Object.values(ledger.campaigns || {})) {
    if (new Date(c.createdAt || 0).getTime() < cutoffMs) continue;
    for (const v of c.variants || []) {
      const utm = utmMap.get(`${c.id}::${v.vid}`);
      const gaSessions = utm?.sessions || 0;
      const views = Number(v.metrics?.views || 0);
      const replies = Number(v.metrics?.replies || 0);
      if (!v.metrics && gaSessions === 0) continue;
      const ctr = views > 0 ? `${((gaSessions / views) * 100).toFixed(2)}%` : '-';
      const score = compositeVariantScore(v.metrics, gaSessions);
      rows.push({
        label: `${c.id}/${v.vid}`,
        path: c.path,
        format: v.format,
        views,
        replies,
        gaSessions,
        ctr,
        score,
      });
    }
  }

  if (rows.length === 0) {
    return bot.sendMessage(
      chatId,
      `📊 [Growth 리더보드 — 최근 30일]\n아직 집계된 성과가 없습니다.\n\n1) /promo 로 캠페인을 뽑아 UTM 링크로 발행\n2) ✅ 올림 버튼 클릭\n3) 24시간 뒤 /perf 입력\n\n다음 캠페인부터 상위 포스트를 자동 학습합니다`
    );
  }

  rows.sort((a, b) => b.score - a.score);
  const fmt = (r, i) =>
    `${i + 1}. ${r.label} (${r.format}, ${r.path}) — 조회 ${r.views} · 댓글 ${r.replies} · GA4 ${r.gaSessions} · CTR ${r.ctr} · 점수 ${r.score}`;

  const top5 = rows.slice(0, 5).map(fmt).join('\n');
  const bottom3 = rows.length > 5 ? rows.slice(-3).map((r, i) => fmt(r, rows.length - 3 + i)).join('\n') : '';

  const lines = [
    `🏆 [Growth 리더보드 — 최근 30일]`,
    ``,
    `상위 TOP ${Math.min(5, rows.length)}:`,
    top5,
  ];
  if (bottom3) lines.push('', `하위 ${Math.min(3, rows.length)}:`, bottom3);
  lines.push('', '다음 캠페인부터 상위 포스트를 자동 학습합니다');

  return bot.sendMessage(chatId, lines.join('\n'));
}
