import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateJson } from './llmClient.js';
import { reviewViralByExperts } from './expertReviewBoard.js';
import { formatPlaybookForViral, getPlaybookPriorityTargets } from './selfEvolver.js';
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
  { id: 'W1', name: '현실 팩폭·논쟁 유발자 (첫 줄에 의견 갈리는 직설 한 방)' },
  { id: 'W2', name: '공감 소환·친구 태그 유발자 ("이거 완전 내 친구/애인" 특정 상황 저격)' },
  { id: 'W3', name: '반전 심리·호기심 갭 메이커 (통념 뒤집기 + 결론은 링크로 유인)' },
];

const BANNED_REGEX =
  /한 적 있지\?|알아보자|필수야|궁금하지\?|'이것'|이것 때문|지금 바로|꿀팁|여러분|소개합니다|공감하면|손 들어|함께 살펴|뭐 봄\?|나만 갈림|소름임|레전드|[가-힣]충(?=[\s.,!?~)]|$)|생각보다 자주 봐서\.?(?=\s|$)|보이기 시작함\.?(?=\s|$)|인 듯\.?(?=\s|$)/;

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
  const pbTargets = getPlaybookPriorityTargets();
  for (const p of [...pbTargets, ...ga4Candidates, ...FIXED_TEST_POOL]) {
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
    system: `너는 ${persona.name} 페르소나의 한국 스레드(Threads) 상위 1% 그로스 카피라이터야.
AI 봇 티가 0%이고, 스크롤하던 엄지를 0.8초 만에 멈추게 만드는 포스트 3개를 JSON으로 작성해.

[문체 & 바이럴 훅 — 가장 중요]
1. **첫 줄 32자 이내 직격 훅**: 첫 줄만 읽어도 의견이 갈리거나 "아 맞네/어? 왜?" 하고 멈추는 완결된 문장.
2. **일기장/감상문 마감 절대 금지**: "~생각보다 자주 봐서.", "~보이기 시작함.", "~인 듯.", "~것 같다."처럼 흐지부지 끝나는 혼잣말 금지! 반드시 여운 대신 **긴장감·자기 확인 욕구·댓글 갈등** 중 하나를 남겨라.
3. 진짜 한국 2030이 쓰는 자연스러운 구어체만 써라. 비문·억지 밈·'~임.' 연발·'소름'·'레전드'·'~충' 금지.
4. 포스트 하나 = 장면/통념 반전 하나. **결론·결과표는 본문에서 다 풀지 말고** 첫 댓글 링크를 눌러야 확인되게 Open Loop를 설계하라.
5. 숫자 선택지(1) 2))는 3개 중 최대 1개만 자연스러울 때 사용. "뭐 봄?", "나만 갈림?" 비문 금지.
[사실성]
6. [대상 페이지]에 실제로 있는 내용만 근거로 써라. 없는 결과·수치 창작 및 타 테스트 내용 혼입 절대 금지.
[형식]
7. 본문·댓글 어디에도 URL 금지(코드가 붙인다). 해시태그 금지. 본문 이모지 최대 1개, 30~260자.
8. 금지 표현: ~한 적 있지?, 알아보자, 필수야, 궁금하지?, '이것', 이것 때문, 지금 바로, 꿀팁, 여러분, 소개합니다, 공감하면, 손 들어, 함께 살펴
9. firstComment: 광고처럼 보이지 않게, 친구에게 말하듯 눌러볼 이유 1줄 (URL 없이). replyComment: 교차 퍼널일 때만 1줄, 아니면 "".${funnelNote}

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

function isEligible(item) {
  if (typeof item?.eligible === 'boolean') return item.eligible;
  return Number(item?.scores?.natural || 0) >= 7.5 && Number(item?.scores?.aiSmell ?? 10) <= 4.2;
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
  const res = await reviewViralByExperts(openai, { ctx, candidates });
  addUsage(usage, res.usage);
  modelsUsed.judge = [res.models.hook, res.models.native].filter(Boolean).join(' + ') || 'expert-board';
  return res.ranked;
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
  const playbookBlock = formatPlaybookForViral();
  const learningBlock = [formatLearningBlock(learning), playbookBlock].filter(Boolean).join('\n\n');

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

  const selectedBase = selectFinal(ranked);
  const selected =
    selectedBase.length > 0
      ? selectedBase
      : ranked.filter((r) => r.scores?.factOk !== false && Number(r.naturalScore || 0) >= 7.0).slice(0, 3);
  if (selected.length === 0) {
    throw new Error('전문가 검수 기준(훅·자연스러움·팩트)을 통과한 후보가 없습니다');
  }

  // 4. Editor / Closer (polish selected winners + 4-channel viral distribution kit)
  const editorRes = await generateJson(openai, {
    role: 'editor',
    temperature: 0.55,
    system: `너는 최종 데스크를 보는 상위 1% 한국 바이럴 총괄 에디터(Editor/Closer)야.
선정된 후보의 panelFix를 반영해 날카롭고 자연스럽게 다듬고, **4채널 배포 키트(스레드 + 릴스 + 인스타 캐러셀/스토리 투표 + 카톡 1줄 + 커뮤니티 시딩)**를 한 번에 JSON으로 작성해.

[절대 규칙]
1. **일기장 마감 금지**: 흐지부지한 감상 대신 훅·긴장감·호기심 갭을 살려라.
2. URL(https://, #해시태그)을 어떤 필드에도 절대 넣지 마라 (코드가 UTM 링크를 자동 부착한다).
3. 스레드 본문: 이모지 최대 1개, 30~260자, 첫 줄 32~50자 직격 훅.
4. 금지 표현: ~한 적 있지?, 알아보자, 필수야, 궁금하지?, '이것', 이것 때문, 지금 바로, 꿀팁, 여러분, 소개합니다, 공감하면, 손 들어, 함께 살펴, 뭐 봄?, 나만 갈림, 소름임, 레전드, ~충
5. firstComment 1줄(URL 없음), replyComment 원래 있던 경우에만 1줄(없으면 "").
6. kakaoSeed: 단톡방·친구에게 툭 던질 20~55자 자연스러운 카톡 한 줄 (광고톤 금지, URL 없음).
7. communitySeed: 에타·블라인드·카페에 올려도 광고로 안 보이는 공감 질문형 짧은 글 (제목+본문 2~3줄, URL 없음).

[출력 JSON 형식]
{
  "variants": [
    { "idx": 0, "post": "...", "firstComment": "...", "replyComment": "" }
  ],
  "reels": {
    "hook0_3": "0~3초 시선 고정 1줄",
    "body3_10": "3~10초 현실 팩폭 2줄",
    "cta10_15": "10~15초 자연스러운 행동 유도 1줄"
  },
  "carousel": [
    "1장 표지 훅 (18자 이내)",
    "2장 현실 공감 장면 1",
    "3장 현실 공감 장면 2",
    "4장 반전/비교 핵심",
    "5장 CTA (프로필/링크 유도)"
  ],
  "storyPoll": {
    "question": "스토리 투표 질문 1줄",
    "options": ["보기1", "보기2"]
  },
  "kakaoSeed": "단톡방에 던질 자연스러운 한 줄 (URL 없이)",
  "communitySeed": {
    "title": "커뮤니티 자연스러운 글 제목",
    "body": "광고 티 0% 본문 2~3줄 (URL 없이)"
  }
}`,
    user: JSON.stringify({
      targetTitle: ctx.title,
      targetSummary: ctx.summary,
      variants: selected.map((s, pos) => ({
        idx: pos,
        format: s.format,
        post: s.post,
        firstComment: s.firstComment,
        replyComment: s.replyComment,
        panelScore: s.panelScore,
        hookScore: s.hookScore,
        naturalScore: s.naturalScore,
        panelFix: s.panelFix,
      })),
    }),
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
      hookScore: orig.hookScore ?? null,
      tensionScore: orig.tensionScore ?? null,
      naturalScore: orig.naturalScore,
      aiSmellScore: orig.aiSmellScore ?? null,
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

  const carousel = Array.isArray(editorRes.data?.carousel)
    ? editorRes.data.carousel.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 5)
    : [];
  const storyPoll = editorRes.data?.storyPoll?.question
    ? {
        question: String(editorRes.data.storyPoll.question).trim(),
        options: Array.isArray(editorRes.data.storyPoll.options)
          ? editorRes.data.storyPoll.options.map((o) => String(o || '').trim()).filter(Boolean).slice(0, 2)
          : [],
      }
    : null;
  const kakaoBase = String(editorRes.data?.kakaoSeed || '').replace(/https?:\/\/\S+/gi, '').trim();
  const kakaoUrl = `https://mbtifinder.com${resolvedPath}?${new URLSearchParams({
    utm_source: 'kakaotalk',
    utm_medium: 'seed',
    utm_campaign: campaignId,
    utm_content: 'kk',
  }).toString()}`;
  const kakaoSeed = kakaoBase ? `${kakaoBase}\n${kakaoUrl}` : '';

  const cmTitle = String(editorRes.data?.communitySeed?.title || '').replace(/https?:\/\/\S+/gi, '').trim();
  const cmBody = String(editorRes.data?.communitySeed?.body || '').replace(/https?:\/\/\S+/gi, '').trim();
  const cmUrl = `https://mbtifinder.com${resolvedPath}?${new URLSearchParams({
    utm_source: 'community',
    utm_medium: 'seed',
    utm_campaign: campaignId,
    utm_content: 'cm',
  }).toString()}`;
  const communitySeed = cmTitle || cmBody ? { title: cmTitle, body: cmBody, url: cmUrl } : null;

  if (persist) {
    ledger.campaigns[campaignId] = {
      id: campaignId,
      path: resolvedPath,
      title: ctx.title,
      createdAt: new Date().toISOString(),
      variants,
      reels,
      carousel,
      storyPoll,
      kakaoSeed,
      communitySeed,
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
    carousel,
    storyPoll,
    kakaoSeed,
    communitySeed,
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
      `🧠 [Viral Team v4] ${ctx.title || resolvedPath} 4채널 캠페인 기획 중...${label}\n(전략가 → 카피 3인 → 2인 독립 전문가 검수 → 4채널 에디터)`
    );

    const pkg = await runGrowthTeam(openai, resolvedPath, { persist: true });

    const header = [
      `🚀 [Viral Team v4 캠페인 패키지] ${pkg.title}`,
      `🆔 ${pkg.campaignId} | 대상: ${pkg.path} | 후보 ${pkg.rawCandidateCount}→통과 ${pkg.survivorCount}→선정 ${pkg.variants.length}`,
      `🤖 모델: 전략 ${pkg.modelsUsed.strategist} · 카피 ${pkg.modelsUsed.copy} · 검수 ${pkg.modelsUsed.judge}`,
    ].join('\n');

    const variantBlocks = pkg.variants.map((v) => {
      const scoreMeta =
        v.hookScore != null
          ? `총점 ${v.panelScore} · 훅 ${v.hookScore} · 자연 ${v.naturalScore ?? '-'} · AI티 ${v.aiSmellScore ?? '-'}`
          : `패널 ${v.panelScore}점 · 자연스러움 ${v.naturalScore ?? '-'}`;
      const lines = [
        `━━━━━━━━━━━━━━━`,
        `🔥 [${v.vid.toUpperCase()}안 · ${v.format} · ${scoreMeta}]`,
        v.post,
        ``,
        `↳ 첫 댓글: ${v.firstComment}`,
      ];
      if (v.replyComment) lines.push(`↳ 대댓글: ${v.replyComment}`);
      if (v.panelReason) lines.push(`💬 검수: ${v.panelReason}`);
      return lines.join('\n');
    });

    const footer = [
      `━━━━━━━━━━━━━━━`,
      `🎬 [릴스/쇼츠 15초]`,
      `• 0~3초: ${pkg.reels.hook0_3}`,
      `• 3~10초: ${pkg.reels.body3_10}`,
      `• 10~15초: ${pkg.reels.cta10_15}`,
      ``,
      `🖼️ OG 카드: ${pkg.ogImageUrl}`,
      `💡 [📋 A/B/C 복붙] 누르면 순수 텍스트만 전송됩니다. 게시 후 [✅ 올림] → 24시간 뒤 /perf ${pkg.campaignId} ${pkg.variants[0]?.vid || 'a'} 조회 좋아요 댓글 리포스트`,
    ].join('\n');

    const keyboard = {
      reply_markup: {
        inline_keyboard: [
          pkg.variants.map((v) => ({
            text: `📋 ${v.vid.toUpperCase()} 복붙`,
            callback_data: `gp_copy_${pkg.campaignId}_${v.vid}`,
          })),
          [{ text: '📦 인스타·카톡·커뮤니티 키트', callback_data: `gp_kit_${pkg.campaignId}` }],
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

  const copyMatch = data.match(/^gp_copy_([a-z0-9]+)_([abc])$/i);
  if (copyMatch) {
    const [, campaignId, vid] = copyMatch;
    const ledger = loadLedger();
    const campaign = ledger.campaigns[campaignId];
    const variant = campaign?.variants?.find((v) => v.vid === vid);
    if (!campaign || !variant) {
      await bot.sendMessage(chatId, `⚠️ 캠페인(${campaignId}/${vid})을 찾을 수 없습니다.`);
      return true;
    }
    await bot.sendMessage(chatId, variant.post);
    await bot.sendMessage(chatId, variant.firstComment);
    if (variant.replyComment) {
      await bot.sendMessage(chatId, variant.replyComment);
    }
    return true;
  }

  const kitMatch = data.match(/^gp_kit_([a-z0-9]+)$/i);
  if (kitMatch) {
    const [, campaignId] = kitMatch;
    const ledger = loadLedger();
    const campaign = ledger.campaigns[campaignId];
    if (!campaign) {
      await bot.sendMessage(chatId, `⚠️ 캠페인(${campaignId})을 찾을 수 없습니다.`);
      return true;
    }
    const slides = (campaign.carousel || []).map((s, i) => `  ${i + 1}장. ${s}`).join('\n');
    const poll = campaign.storyPoll?.question
      ? `${campaign.storyPoll.question}\n  • ${(campaign.storyPoll.options || []).join(' / ')}`
      : '(없음)';
    const parts = [
      `📦 [4채널 멀티 배포 키트 — ${campaign.title}]`,
      ``,
      `📸 [인스타그램 캐러셀 5장]`,
      slides || '  (구버전 캠페인 — /promo 로 새로 생성하세요)',
      ``,
      `📊 [인스타 스토리 투표]`,
      poll,
      ``,
      `🎬 [릴스/쇼츠 15초]`,
      `• 0~3초: ${campaign.reels?.hook0_3 || '-'}`,
      `• 3~10초: ${campaign.reels?.body3_10 || '-'}`,
      `• 10~15초: ${campaign.reels?.cta10_15 || '-'}`,
      ``,
      `💬 [단톡방·카카오톡 시딩 1줄 (UTM 포함)]`,
      campaign.kakaoSeed || '(없음)',
      ``,
      `🗣️ [커뮤니티 시딩 (에타·블라인드·카페, UTM 포함)]`,
      campaign.communitySeed
        ? `제목: ${campaign.communitySeed.title}\n${campaign.communitySeed.body}\n${campaign.communitySeed.url}`
        : '(없음)',
    ];
    await bot.sendMessage(chatId, parts.join('\n'));
    return true;
  }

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
