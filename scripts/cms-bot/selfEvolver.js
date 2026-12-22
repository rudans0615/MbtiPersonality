/**
 * Track A — Self-Evolving Growth Brain
 * Reads real GA4, multi-channel UTM, share referrals, /perf ledger, blog audit, and budget state,
 * evolves `.growth-playbook.json` with versioned rollback, and injects compact winning rules back
 * into Content Team v4, Viral Team v4, bridgeBlogWorkflow, and /suggest.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { generateJson } from './llmClient.js';
import {
  fetchGA4Summary,
  fetchBlogPagePerformance,
  fetchAllChannelUtmPerformance,
  fetchShareReferralPerformance,
} from './ga4Reporter.js';
import { isDuplicateAgainstExisting, scoreExistingBlogPost } from './bridgeBlogTopics.js';
import { getBudgetState } from './costGuard.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const PROMO_LEDGER_PATH = path.join(scriptDir, '.promo-ledger.json');
const MAX_PREVIOUS_VERSIONS = 8;
const MAX_CHANGELOG_ENTRIES = 12;

const ALLOWED_CATEGORIES = new Set(['관계심리', '심층분석', '커리어', '성격분석', '호르몬 성격학']);
const FALLBACK_TARGETS = ['/teto-egen', '/hogu', '/test'];

function getPlaybookPath() {
  return process.env.GROWTH_PLAYBOOK_PATH
    ? path.resolve(process.env.GROWTH_PLAYBOOK_PATH)
    : path.join(scriptDir, '.growth-playbook.json');
}

function loadStore() {
  const filePath = getPlaybookPath();
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          current: parsed.current && typeof parsed.current === 'object' ? parsed.current : null,
          previousVersions: Array.isArray(parsed.previousVersions) ? parsed.previousVersions : [],
        };
      }
    }
  } catch (err) {
    console.warn('[selfEvolver] Failed reading playbook store:', err.message);
  }
  return { current: null, previousVersions: [] };
}

function saveStore(store) {
  const filePath = getPlaybookPath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(store, null, 2);
  const tmp = `${filePath}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    fs.writeFileSync(filePath, payload, 'utf8');
  }
  try {
    if (process.platform === 'linux') fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore chmod failures on non-POSIX filesystems
  }
}

export function loadPlaybook() {
  return loadStore().current;
}

export function rollbackPlaybook() {
  const store = loadStore();
  if (!store.previousVersions.length) {
    throw new Error('롤백할 이전 플레이북 버전이 없습니다.');
  }
  const restored = store.previousVersions.pop();
  store.current = restored;
  saveStore(store);
  return restored;
}

function clipText(val, maxLen = 110) {
  const s = String(val || '').replace(/\s+/g, ' ').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clipList(val, maxItems = 5, maxLen = 100) {
  if (!Array.isArray(val)) return [];
  return Array.from(new Set(val.map((x) => clipText(x, maxLen)).filter(Boolean))).slice(0, maxItems);
}

function normalizePath(p) {
  if (!p) return null;
  let clean = String(p).trim().split('?')[0].replace(/\/$/, '');
  if (!clean) clean = '/';
  if (!clean.startsWith('/')) clean = `/${clean}`;
  return clean;
}

function slugifyTopic(keyword) {
  const ascii = String(keyword || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `evo-${ascii || 'topic'}`;
}

export function classifyRevenueStage(projectedMonthlyPv) {
  const pv = Number(projectedMonthlyPv || 0);
  if (pv < 5000) return 'STAGE_1_TRAFFIC_SEED';
  if (pv < 50000) return 'STAGE_2_VIRAL_SCALE';
  if (pv < 222000) return 'STAGE_3_TOWARD_1M';
  return 'STAGE_4_TOWARD_10M';
}

function readPromoLedgerStats() {
  const stats = {
    totalCampaigns: 0,
    totalVariants: 0,
    postedVariants: 0,
    measuredVariants: 0,
    recentPaths: [],
    topWinners: [],
    bottomLosers: [],
  };
  try {
    if (!fs.existsSync(PROMO_LEDGER_PATH)) return stats;
    const ledger = JSON.parse(fs.readFileSync(PROMO_LEDGER_PATH, 'utf8'));
    const campaigns = Object.values(ledger?.campaigns || {});
    stats.totalCampaigns = campaigns.length;
    stats.recentPaths = campaigns
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      .slice(0, 8)
      .map((c) => normalizePath(c.path))
      .filter(Boolean);

    const scored = [];
    for (const c of campaigns) {
      for (const v of c.variants || []) {
        stats.totalVariants += 1;
        if (v.postedAt) stats.postedVariants += 1;
        if (v.metrics) {
          stats.measuredVariants += 1;
          const m = v.metrics;
          const score =
            Number(m.replies || 0) * 4 + Number(m.reposts || 0) * 3 + Number(m.likes || 0);
          scored.push({
            id: `${c.id}/${v.vid}`,
            path: c.path,
            format: v.format,
            score,
            views: Number(m.views || 0),
            replies: Number(m.replies || 0),
            likes: Number(m.likes || 0),
            hook: clipText(String(v.post || '').split(/\r?\n/)[0], 50),
          });
        }
      }
    }
    scored.sort((a, b) => b.score - a.score);
    stats.topWinners = scored.slice(0, 5);
    stats.bottomLosers = scored.length > 5 ? scored.slice(-3) : [];
  } catch (err) {
    console.warn('[selfEvolver] Failed reading promo ledger:', err.message);
  }
  return stats;
}

export async function collectEvolutionEvidence() {
  const [ga4, blogPerf, allUtm, sharePerf] = await Promise.all([
    fetchGA4Summary(28).catch(() => null),
    fetchBlogPagePerformance(28).catch(() => []),
    fetchAllChannelUtmPerformance(30).catch(() => []),
    fetchShareReferralPerformance(30).catch(() => []),
  ]);

  const promo = readPromoLedgerStats();
  const budget = getBudgetState();
  const prevPlaybook = loadPlaybook();

  let existingPosts = [];
  let activeTests = [];
  try {
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (url && key) {
      const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const [pRes, tRes] = await Promise.all([
        supabase.from('blog_posts').select('id, title, category, content, tags').order('id', { ascending: false }),
        supabase.from('tests').select('id, title, href, is_available').eq('is_available', true),
      ]);
      existingPosts = pRes.data || [];
      activeTests = tRes.data || [];
    }
  } catch (err) {
    console.warn('[selfEvolver] Supabase fetch failed:', err.message);
  }

  const validPaths = new Set(['/test', '/type', '/compatibility', '/teto-egen', '/drunk']);
  for (const t of activeTests) {
    if (t.href) validPaths.add(normalizePath(t.href).toLowerCase());
    if (t.id) validPaths.add(`/${t.id}`.toLowerCase());
  }

  const scoredPosts = existingPosts.map((p) => scoreExistingBlogPost(p, validPaths));
  const gradeCounts = { A: 0, B: 0, C: 0 };
  let missingFaqCount = 0;
  for (const s of scoredPosts) {
    gradeCounts[s.grade] = (gradeCounts[s.grade] || 0) + 1;
    if (!s.hasFaq) missingFaqCount += 1;
  }
  const weakestPosts = scoredPosts
    .sort((a, b) => a.score - b.score || a.id - b.id)
    .slice(0, 5)
    .map((s) => ({ id: s.id, title: clipText(s.title, 42), grade: s.grade, score: s.score, hasFaq: Boolean(s.hasFaq) }));

  const views28 = Number(ga4?.current?.views || 0);
  const users28 = Number(ga4?.current?.users || 0);
  const projectedMonthlyPv = Math.round((views28 * 30) / 28);
  const revenueStage = classifyRevenueStage(projectedMonthlyPv);

  const completed = Number(ga4?.events?.test_completed || 0);
  const started = Number(ga4?.events?.test_started || 0);
  const shares = Number(ga4?.events?.share_clicked || 0);

  return {
    collectedAt: new Date().toISOString(),
    revenueStage,
    goals: {
      monthly1mPv: 222000,
      monthly10mNote: '₩4,900 프리미엄 리포트 2% 전환 + 광고 + 글로벌 확장',
    },
    metrics: {
      users28,
      views28,
      projectedMonthlyPv,
      avgDurationSec: Number(ga4?.current?.avgDurationSec || 0),
      completionRatePct: started > 0 ? Math.round((completed / started) * 100) : null,
      shareRatePct: completed > 0 ? Math.round((shares / completed) * 100) : null,
      events: ga4?.events || {},
      topPages: (ga4?.topPages || []).slice(0, 10),
      channels: (ga4?.channels || []).slice(0, 8),
      blogPerfTop: blogPerf.slice(0, 8),
      allChannelUtm: allUtm.slice(0, 10),
      shareReferrals: sharePerf.slice(0, 8),
    },
    promo,
    content: {
      totalPosts: existingPosts.length,
      gradeCounts,
      missingFaqCount,
      weakestPosts,
      existingTitlesSample: existingPosts.slice(0, 25).map((p) => clipText(p.title, 46)),
    },
    validTestPaths: Array.from(validPaths).filter((p) => !p.startsWith('/blog/')),
    budget: {
      monthKey: budget.monthKey,
      spentUsd: Number(budget.spentUsd.toFixed(4)),
      budgetUsd: budget.budgetUsd,
      pct: budget.pct,
    },
    _raw: { existingPosts, validPaths, prevPlaybook },
  };
}

export function sanitizeEvolvedPlaybook(raw, evidence, trigger = 'manual') {
  const { existingPosts = [], validPaths = new Set(), prevPlaybook = null } = evidence._raw || {};
  const validLowerMap = new Map();
  for (const p of validPaths) validLowerMap.set(p.toLowerCase(), p);
  for (const p of FALLBACK_TARGETS) if (!validLowerMap.has(p.toLowerCase())) validLowerMap.set(p.toLowerCase(), p);

  const rawTargets = Array.isArray(raw?.viralRules?.priorityTargets) ? raw.viralRules.priorityTargets : [];
  const cleanTargets = [];
  for (const t of rawTargets) {
    const norm = normalizePath(t);
    if (!norm) continue;
    const matched = validLowerMap.get(norm.toLowerCase());
    if (matched && !cleanTargets.includes(matched)) cleanTargets.push(matched);
    if (cleanTargets.length >= 5) break;
  }
  if (cleanTargets.length === 0) cleanTargets.push(...FALLBACK_TARGETS);

  const rawTopics = Array.isArray(raw?.contentRules?.priorityTopics) ? raw.contentRules.priorityTopics : [];
  const cleanTopics = [];
  for (const item of rawTopics) {
    const keyword = clipText(item?.keyword, 65);
    if (!keyword || keyword.length < 10) continue;
    if (isDuplicateAgainstExisting(keyword, existingPosts).isDup) continue;
    const category = ALLOWED_CATEGORIES.has(item?.category) ? item.category : '심층분석';
    const rawHref = normalizePath(item?.bridgeHref) || '/test';
    const isPair = /^\/compatibility\/[a-z]{4}-[a-z]{4}$/i.test(rawHref);
    const isType = /^\/type\/[a-z]{4}$/i.test(rawHref);
    const bridgeHref =
      validLowerMap.get(rawHref.toLowerCase()) || (isPair || isType ? rawHref : '/test');
    const bridgeLabel = clipText(item?.bridgeLabel || '관련 테스트 해보기', 26);
    cleanTopics.push({
      slug: slugifyTopic(keyword),
      keyword,
      category,
      bridgeHref,
      bridgeLabel,
    });
    if (cleanTopics.length >= 4) break;
  }

  const nextVersion = Number(prevPlaybook?.version || 0) + 1;
  const evolutionSummary = clipText(
    raw?.evolutionSummary || '실측 데이터 기반 성장 규칙 업데이트',
    140
  );
  const prevLog = Array.isArray(prevPlaybook?.changelog) ? prevPlaybook.changelog : [];
  const changelog = [
    ...prevLog,
    { version: nextVersion, at: new Date().toISOString(), trigger, summary: evolutionSummary },
  ].slice(-MAX_CHANGELOG_ENTRIES);

  return {
    version: nextVersion,
    updatedAt: new Date().toISOString(),
    trigger,
    revenueStage: evidence.revenueStage,
    metricsSnapshot: {
      views28: evidence.metrics.views28,
      users28: evidence.metrics.users28,
      projectedMonthlyPv: evidence.metrics.projectedMonthlyPv,
      completionRatePct: evidence.metrics.completionRatePct,
      shareRatePct: evidence.metrics.shareRatePct,
      postedVariants: evidence.promo.postedVariants,
      measuredVariants: evidence.promo.measuredVariants,
      totalPosts: evidence.content.totalPosts,
      missingFaqCount: evidence.content.missingFaqCount,
    },
    evolutionSummary,
    lastExperimentReview: clipText(
      raw?.lastExperimentReview || '초기 베이스라인 생성 단계 (실제 게시 데이터 누적 필요)',
      140
    ),
    contentRules: {
      winningAngles: clipList(raw?.contentRules?.winningAngles, 4, 95),
      avoidPatterns: clipList(raw?.contentRules?.avoidPatterns, 4, 95),
      titleFormula: clipText(raw?.contentRules?.titleFormula || '구체적 관계/상황 + 숫자 + 해결 가이드', 95),
      priorityTopics: cleanTopics,
    },
    viralRules: {
      winningHooks: clipList(raw?.viralRules?.winningHooks, 4, 95),
      winningFormats: clipList(raw?.viralRules?.winningFormats, 3, 40),
      avoidPatterns: clipList(raw?.viralRules?.avoidPatterns, 4, 95),
      channelFocus: clipList(raw?.viralRules?.channelFocus, 3, 85),
      priorityTargets: cleanTargets,
    },
    testLabIdeas: clipList(raw?.testLabIdeas, 3, 85),
    weeklyExperiment: {
      hypothesis: clipText(raw?.weeklyExperiment?.hypothesis || '첫 주 실배포 데이터 확보', 120),
      action: clipText(raw?.weeklyExperiment?.action || '/promo 실행 후 주 3회 게시 및 /perf 입력', 120),
      successMetric: clipText(raw?.weeklyExperiment?.successMetric || '스레드 게시 3건+, UTM 세션 15+', 95),
    },
    changelog,
  };
}

export async function runSelfEvolution(openai, { trigger = 'manual' } = {}) {
  const evidence = await collectEvolutionEvidence();
  const { _raw, ...promptEvidence } = evidence;

  const system = `너는 월 100만 원 → 월 1,000만 원+ 수익화를 총괄하며 스스로 진화하는 MBTI Finder '자가 진화 성장 두뇌(Growth Evolver)'야.
실측 데이터(GA4, 블로그 조회수, 멀티채널 UTM, 공유 유입, /perf 성과, 블로그 진단, 이전 플레이북)를 분석해 다음 주 팀이 실제로 따를 압축 플레이북 JSON을 생성하라.

[절대 원칙]
1. **정직한 신호 판정(환각 금지)**: postedVariants === 0 이거나 views28 < 200 이면 표본 부족과 실행 병목을 lastExperimentReview·evolutionSummary에 솔직하게 명시하고, 실제 인기 GA4 페이지·FAQ 누락·검증된 한국 2030 바이럴 공식을 근거로 보수적·실행 중심 규칙을 제시하라.
2. **경로 무결성**: viralRules.priorityTargets 와 contentRules.priorityTopics[].bridgeHref 는 반드시 [validTestPaths] 안의 실존 경로만 사용하라.
3. **압축성**: 각 배열 항목은 90자 이내, 4개 이하로 날카롭게 써라(프롬프트 비대화 금지).
4. **안전선 유지**: 애드센스 정책 안전, 호르몬-MBTI 유사과학 금지, "64문항" 정확성 규칙은 절대 완화하지 마라.
5. **신규 주제 비중복**: contentRules.priorityTopics 는 existingTitlesSample 과 겹치지 않는 고검색량·고전환 신규 주제만 제안하라.

[출력 JSON 형식]
{
  "evolutionSummary": "이번 진화의 핵심 결론 1문장",
  "lastExperimentReview": "이전 주 실험/실행 복기 1문장",
  "contentRules": {
    "winningAngles": ["효과적인 콘텐츠 각도 3~4개"],
    "avoidPatterns": ["피할 패턴 2~4개"],
    "titleFormula": "이번 주 검증할 제목 공식 1줄",
    "priorityTopics": [
      { "keyword": "신규 고전환 칼럼 주제", "category": "관계심리", "bridgeHref": "/teto-egen", "bridgeLabel": "테토 vs 에겐 진단" }
    ]
  },
  "viralRules": {
    "winningHooks": ["0.8초 훅 공식 3~4개"],
    "winningFormats": ["balance", "hot_take", "confession"],
    "avoidPatterns": ["피할 바이럴 패턴 2~4개"],
    "channelFocus": ["이번 주 집중 채널 전략 2~3개"],
    "priorityTargets": ["/teto-egen", "/hogu", "/test"]
  },
  "testLabIdeas": ["월 100만~1,000만 원에 기여할 신규 테스트 기획안 3개"],
  "weeklyExperiment": {
    "hypothesis": "이번 주 핵심 가설 1줄",
    "action": "즉시 실행할 구체적 액션 1줄",
    "successMetric": "성공 판정 숫자 목표 1줄"
  }
}`;

  const res = await generateJson(openai, {
    role: 'ceoAnalyst',
    temperature: 0.35,
    system,
    user: JSON.stringify({
      trigger,
      evidence: promptEvidence,
      previousPlaybook: _raw.prevPlaybook
        ? {
            version: _raw.prevPlaybook.version,
            revenueStage: _raw.prevPlaybook.revenueStage,
            weeklyExperiment: _raw.prevPlaybook.weeklyExperiment,
            contentRules: _raw.prevPlaybook.contentRules,
            viralRules: _raw.prevPlaybook.viralRules,
          }
        : null,
    }),
  });

  const nextPlaybook = sanitizeEvolvedPlaybook(res.data || {}, evidence, trigger);
  const store = loadStore();
  if (store.current) {
    store.previousVersions.push(store.current);
    if (store.previousVersions.length > MAX_PREVIOUS_VERSIONS) {
      store.previousVersions = store.previousVersions.slice(-MAX_PREVIOUS_VERSIONS);
    }
  }
  store.current = nextPlaybook;
  saveStore(store);

  return { playbook: nextPlaybook, evidence, model: res.model, usage: res.usage };
}

export function formatPlaybookForContent() {
  const pb = loadPlaybook();
  if (!pb) return '';
  const lines = [
    `[자가 진화 플레이북 v${pb.version} · ${pb.revenueStage}]`,
    pb.contentRules?.titleFormula ? `- 제목 공식: ${pb.contentRules.titleFormula}` : '',
    pb.contentRules?.winningAngles?.length
      ? `- 승리 각도: ${pb.contentRules.winningAngles.slice(0, 3).join(' | ')}`
      : '',
    pb.contentRules?.avoidPatterns?.length
      ? `- 금지/회피: ${pb.contentRules.avoidPatterns.slice(0, 3).join(' | ')}`
      : '',
    pb.weeklyExperiment?.action ? `- 이번 주 실험: ${pb.weeklyExperiment.action}` : '',
  ].filter(Boolean);
  return lines.join('\n').slice(0, 620);
}

export function formatPlaybookForViral() {
  const pb = loadPlaybook();
  if (!pb) return '';
  const lines = [
    `[자가 진화 바이럴 플레이북 v${pb.version} · ${pb.revenueStage}]`,
    pb.viralRules?.winningHooks?.length
      ? `- 승리 훅: ${pb.viralRules.winningHooks.slice(0, 3).join(' | ')}`
      : '',
    pb.viralRules?.winningFormats?.length
      ? `- 우선 포맷: ${pb.viralRules.winningFormats.join(', ')}`
      : '',
    pb.viralRules?.avoidPatterns?.length
      ? `- 금지/회피: ${pb.viralRules.avoidPatterns.slice(0, 3).join(' | ')}`
      : '',
    pb.weeklyExperiment?.action ? `- 이번 주 실험: ${pb.weeklyExperiment.action}` : '',
  ].filter(Boolean);
  return lines.join('\n').slice(0, 620);
}

export function getPlaybookPriorityTargets() {
  const pb = loadPlaybook();
  if (!pb || !Array.isArray(pb.viralRules?.priorityTargets)) return [];
  return pb.viralRules.priorityTargets.map(normalizePath).filter(Boolean);
}

export function getPlaybookPriorityTopic(existingPosts = [], usedSlugs = [], validPaths = null) {
  const pb = loadPlaybook();
  const topics = pb?.contentRules?.priorityTopics;
  if (!Array.isArray(topics) || topics.length === 0) return null;
  const usedSet = new Set(usedSlugs || []);
  for (const t of topics) {
    if (!t?.keyword || usedSet.has(t.slug)) continue;
    if (isDuplicateAgainstExisting(t.keyword, existingPosts).isDup) continue;
    let href = normalizePath(t.bridgeHref) || '/test';
    if (validPaths instanceof Set && validPaths.size > 0) {
      const isPair = /^\/compatibility\/[a-z]{4}-[a-z]{4}$/i.test(href);
      const isType = /^\/type\/[a-z]{4}$/i.test(href);
      if (!validPaths.has(href.toLowerCase()) && !isPair && !isType) href = '/test';
    }
    const bridgeLinks = [{ href, label: t.bridgeLabel || '관련 테스트' }];
    if (href !== '/test') bridgeLinks.push({ href: '/test', label: '무료 64문항 MBTI 검사' });
    else bridgeLinks.push({ href: '/compatibility', label: 'MBTI 16×16 궁합표' });
    return {
      slug: t.slug,
      keyword: t.keyword,
      category: t.category || '심층분석',
      bridgeLinks,
    };
  }
  return null;
}

export function getPlaybookTestIdeas() {
  const pb = loadPlaybook();
  return Array.isArray(pb?.testLabIdeas) ? pb.testLabIdeas : [];
}

export function formatPlaybookReport(pb, { titlePrefix = '🧬 [자가 진화 플레이북]' } = {}) {
  if (!pb) {
    return '아직 생성된 자가 진화 플레이북이 없습니다. /evolve 를 실행해 v1을 생성하세요.';
  }
  const m = pb.metricsSnapshot || {};
  const pct1m = (((m.projectedMonthlyPv || 0) / 222000) * 100).toFixed(2);
  const lines = [
    `${titlePrefix} v${pb.version} (${pb.revenueStage})`,
    `🕒 ${String(pb.updatedAt || '').replace('T', ' ').slice(0, 16)} UTC | 트리거: ${pb.trigger}`,
    `📊 추세: 월 ${(m.projectedMonthlyPv || 0).toLocaleString()} PV (100만 원 목표 대비 ${pct1m}%) | 게시 ${m.postedVariants || 0}건 | FAQ 미적용 ${m.missingFaqCount ?? '?'}편`,
    ``,
    `🧠 진화 결론: ${pb.evolutionSummary}`,
    `🔁 직전 복기: ${pb.lastExperimentReview}`,
    ``,
    `✍️ [콘텐츠팀 규칙]`,
    `• 제목 공식: ${pb.contentRules?.titleFormula || '-'}`,
    ...(pb.contentRules?.winningAngles || []).map((x) => `  • + ${x}`),
    ...(pb.contentRules?.avoidPatterns || []).map((x) => `  • - ${x}`),
    ...(pb.contentRules?.priorityTopics?.length
      ? [`  • 우선 주제: ${pb.contentRules.priorityTopics[0].keyword} (${pb.contentRules.priorityTopics[0].bridgeHref})`]
      : []),
    ``,
    `🚀 [바이럴팀 규칙]`,
    `• 우선 타겟: ${(pb.viralRules?.priorityTargets || []).join(', ') || '-'}`,
    ...(pb.viralRules?.winningHooks || []).map((x) => `  • + ${x}`),
    ...(pb.viralRules?.channelFocus || []).map((x) => `  • 채널: ${x}`),
    ``,
    `🧪 [이번 주 실험]`,
    `• 가설: ${pb.weeklyExperiment?.hypothesis || '-'}`,
    `• 액션: ${pb.weeklyExperiment?.action || '-'}`,
    `• 목표: ${pb.weeklyExperiment?.successMetric || '-'}`,
    ``,
    `💡 [신규 테스트 랩 아이디어]`,
    ...(pb.testLabIdeas || []).map((x, i) => `  ${i + 1}. ${x}`),
  ];
  return lines.join('\n');
}

export async function sendEvolutionCycle(bot, openai, chatId, { trigger = 'manual' } = {}) {
  try {
    await bot.sendMessage(
      chatId,
      '🧬 [자가 진화 엔진] GA4·멀티채널 UTM·/perf 성과·블로그 진단 데이터를 수집해 플레이북을 진화시키는 중...'
    );
    const { playbook } = await runSelfEvolution(openai, { trigger });
    const text = formatPlaybookReport(playbook, { titlePrefix: '🧬 [자가 진화 완료!]' });
    const rows = [
      [{ text: '🚀 추천 타겟 바로 /promo', callback_data: 'evo_promo_top' }],
      [{ text: '✍️ 추천 주제로 /newblog', callback_data: 'evo_blog_top' }],
    ];
    if (playbook.version > 1) {
      rows.push([{ text: '⏪ 이전 버전 롤백', callback_data: 'evo_rollback' }]);
    }
    await bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: rows } });
    return playbook;
  } catch (err) {
    console.error('[selfEvolver] sendEvolutionCycle error:', err);
    await bot.sendMessage(chatId, `❌ 자가 진화 실행 실패: ${err.message}`);
    return null;
  }
}

export async function handleEvolutionCallback(bot, openai, query, triggerBlogDraftFn) {
  const data = query.data || '';
  if (!data.startsWith('evo_')) return false;
  const chatId = query.message?.chat?.id;
  await bot.answerCallbackQuery(query.id).catch(() => {});

  if (data === 'evo_promo_top') {
    const targets = getPlaybookPriorityTargets();
    const { sendGrowthPackage } = await import('./growthTeam.js');
    await sendGrowthPackage(bot, openai, chatId, targets[0] || '/teto-egen', {
      sourceLabel: '자가 진화 추천 타겟',
    });
    return true;
  }
  if (data === 'evo_blog_top') {
    if (typeof triggerBlogDraftFn === 'function') {
      await triggerBlogDraftFn(bot, openai, chatId, null);
    }
    return true;
  }
  if (data === 'evo_rollback') {
    try {
      const restored = rollbackPlaybook();
      await bot.sendMessage(chatId, formatPlaybookReport(restored, { titlePrefix: '⏪ [플레이북 롤백 완료]' }));
    } catch (err) {
      await bot.sendMessage(chatId, `⚠️ 롤백 실패: ${err.message}`);
    }
    return true;
  }
  return false;
}

/**
 * 매주 일요일(0) 밤 21:00 KST 자동 자가 진화 실행
 */
export function scheduleWeeklySelfEvolution(bot, openai) {
  let lastRunKey = null;
  console.log('🧬 자가 진화 엔진 스케줄러 가동 완료 (매주 일요일 밤 21:00 KST)');

  setInterval(() => {
    const adminChatId = process.env.ADMIN_CHAT_ID;
    if (!adminChatId) return;

    const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const day = kst.getUTCDay();
    const hour = kst.getUTCHours();
    const minute = kst.getUTCMinutes();
    const dateKey = `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}-${String(
      kst.getUTCDate()
    ).padStart(2, '0')}`;

    if (day === 0 && hour === 21 && minute === 0 && lastRunKey !== dateKey) {
      lastRunKey = dateKey;
      console.log(`⏰ [KST ${dateKey} 21:00] 주간 자가 진화 사이클 시작`);
      sendEvolutionCycle(bot, openai, adminChatId, { trigger: 'weekly_cron' });
    }
  }, 30 * 1000);
}
