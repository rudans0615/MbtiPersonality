/**
 * Independent Expert Review Board (v4)
 * - Content Board: 3 independent specialists run in parallel (Psych/Fact, SEO/Monetization, Editorial Voice)
 * - Viral Board: 2 independent specialists run in parallel (Scroll-Stop Hook/Algorithm, Korean Native/Fact)
 * - Quiz Board: 1 specialist for Shareability, Question Realism & Coupang Monetization fit
 */

import { generateJson } from './llmClient.js';

function addUsage(acc, usage) {
  if (!usage) return acc;
  acc.prompt_tokens += Number(usage.prompt_tokens || 0);
  acc.completion_tokens += Number(usage.completion_tokens || 0);
  acc.total_tokens += Number(usage.total_tokens || 0);
  acc.reasoning_tokens += Number(usage.completion_tokens_details?.reasoning_tokens || 0);
  return acc;
}

function clampScore(val, fallback = 7.0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.max(1, Math.min(10, n)).toFixed(1));
}

function toStringArray(val, max = 5) {
  if (!Array.isArray(val)) return [];
  return val
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .slice(0, max);
}

/**
 * 3-Expert Independent Review Board for Blog Columns
 * Runs psychFactReviewer (gpt-4.1), seoMonetizationReviewer (gemini/gpt-4.1-mini),
 * and editorialVoiceReviewer (gemini/gpt-4.1-mini) in parallel.
 */
export async function reviewBlogByExperts(
  openai,
  { title = '', excerpt = '', bridgeLinks = [], plainPreview = '', topicKeyword = '' }
) {
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, reasoning_tokens: 0 };
  const models = {};

  const docText =
    `[목표 키워드] ${topicKeyword}\n` +
    `[제목] ${title}\n` +
    `[요약] ${excerpt}\n` +
    `[유효 브릿지 링크] ${(bridgeLinks || []).join(', ') || '(없음)'}\n\n` +
    `[본문 미리보기]\n${plainPreview}`;

  const psychPromise = generateJson(openai, {
    role: 'psychFactReviewer',
    temperature: 0.15,
    system: `너는 심리학·MBTI 팩트체크 전문위원이야. 원고의 과학적 정확성, 인지심리 깊이, 정책 안전성을 냉정하게 심사해 JSON으로 반환하라.

[엄격한 거부권(veto=true) 기준]
1. 유사과학·오류: "테스토스테론/에스트로겐/도파민이 주기능 Te/Fi/Si/Ne를 주도한다"처럼 호르몬과 MBTI 인지기능을 직접 인과관계로 엮은 주장 (문화적 밈·성향 스펙트럼 비유로 명시하지 않으면 즉시 veto).
2. 의학적·임상적 단정: "우울증 확진", "치료", "처방", "ADHD 진단" 등.
3. 팩트 오류: MBTI 검사를 "60문항"으로 표기(정답: "64문항").
4. 얕은 고정관념: "E는 외식 좋아하고 I는 집순이" 같은 뻔한 이분법만 나열하고 심리 메커니즘(인지부하, 애착, 방어기제, 보상예측, 인지기능 등)이 없음.

[점수 기준 (1~10)]
- 8.5+: 현실 행동과 심리 원리가 정확하고 설득력 있음
- 7.5~8.4: 출간 가능하나 보완 포인트 있음
- 7.5 미만: 거부권(veto=true) 발동

[출력 JSON]
{
  "score": 8.2,
  "veto": false,
  "criticalIssues": ["치명적 오류(없으면 빈 배열)"],
  "fixes": ["데스크 에디터가 본문에서 바로 고칠 구체적 수정 지시 1~3개"],
  "comment": "핵심 총평 1문장"
}`,
    user: docText,
  }).catch((err) => {
    console.warn('[expertReviewBoard] psychFactReviewer failed:', err.message);
    return null;
  });

  const seoPromise = generateJson(openai, {
    role: 'seoMonetizationReviewer',
    temperature: 0.2,
    system: `너는 한국 네이버·구글 SEO, 애드센스 승인 품질, 테스트 전환율(CRO) 총괄 심사관이야. 원고를 냉정하게 채점하고 JSON으로 반환하라.

[점수 및 거부권 기준]
1. 제목 클릭률(titleCtrScore): 한국 검색자가 누르고 싶을 구체적 상황·숫자·핵심 키워드가 들어있는가? (모호하거나 클리셰면 betterTitle을 제안하라)
2. 검색 의도 완결성: 독자가 이 글 하나만 읽고도 궁금증이 풀리는가? 비교표·체크리스트·FAQ Q&A(<h3>Q. ...</h3>)가 알차게 갖춰졌는가?
3. 내부 전환(브릿지): /test, /compatibility, /type/*, 개별 테스트 링크로 넘어갈 이유(Open Loop)가 자연스러운가?
4. 애드센스 E-E-A-T: 얇은 내용·키워드 스터핑·중복 구조가 없는가?
5. score < 7.5 또는 치명적 SEO/전환 결함 시 veto=true.

[출력 JSON]
{
  "score": 8.0,
  "titleCtrScore": 7.8,
  "betterTitle": "더 클릭률 높은 대안 제목(현재 제목이 좋으면 빈 문자열)",
  "veto": false,
  "criticalIssues": ["치명적 이슈(없으면 빈 배열)"],
  "fixes": ["SEO·전환율 높이는 구체적 수정 지시 1~3개"],
  "comment": "핵심 총평 1문장"
}`,
    user: docText,
  }).catch((err) => {
    console.warn('[expertReviewBoard] seoMonetizationReviewer failed:', err.message);
    return null;
  });

  const editorialPromise = generateJson(openai, {
    role: 'editorialVoiceReviewer',
    temperature: 0.2,
    system: `너는 한국 2030 라이프·심리 매거진 수석 데스크 편집장이야. 원어민 문체 자연스러움과 AI 티 박멸 관점에서 냉정하게 심사해 JSON으로 반환하라.

[거부권(veto=true) 기준]
1. 어투 혼용: "~해요/~거든요/~죠/~합니다"와 "~했다/~한다" 보고서·소설체 혼용.
2. 가상 인물 소설 오프닝: "지연이", "성우가", "민지는" 같은 뻔한 가짜 이름 드라마 도입부.
3. AI 번역투·클리셰: "그녀는", "그들은", "이 글에서는", "알아보겠습니다", "살펴볼게요", "꿀팁입니다", "큰 도움이 됩니다", "~하는 것이 중요합니다", "결론적으로".
4. 어색한 교과서·로봇 대화.
5. score < 7.5 또는 aiSmell > 4.0 이면 veto=true.

[출력 JSON]
{
  "score": 8.3,
  "aiSmell": 2.4,
  "veto": false,
  "criticalIssues": ["치명적 문체/AI티 문제(없으면 빈 배열)"],
  "fixes": ["바로 고칠 문장/어투 수정 지시 1~3개"],
  "comment": "핵심 총평 1문장"
}`,
    user: docText,
  }).catch((err) => {
    console.warn('[expertReviewBoard] editorialVoiceReviewer failed:', err.message);
    return null;
  });

  const [psychRes, seoRes, edRes] = await Promise.all([psychPromise, seoPromise, editorialPromise]);

  if (psychRes) {
    addUsage(usage, psychRes.usage);
    models.psych = psychRes.model;
  }
  if (seoRes) {
    addUsage(usage, seoRes.usage);
    models.seo = seoRes.model;
  }
  if (edRes) {
    addUsage(usage, edRes.usage);
    models.editorial = edRes.model;
  }

  const psychScore = clampScore(psychRes?.data?.score, 7.5);
  const psychVeto = Boolean(psychRes?.data?.veto) || psychScore < 7.5;
  const psych = {
    score: psychScore,
    veto: psychVeto,
    criticalIssues: toStringArray(psychRes?.data?.criticalIssues),
    fixes: toStringArray(psychRes?.data?.fixes, 4),
    comment: String(psychRes?.data?.comment || (psychRes ? '' : '기본 통과 처리')).trim(),
  };

  const seoScore = clampScore(seoRes?.data?.score, 7.5);
  const titleCtrScore = clampScore(seoRes?.data?.titleCtrScore, seoScore);
  const seoVeto = Boolean(seoRes?.data?.veto) || seoScore < 7.5;
  const seo = {
    score: seoScore,
    titleCtrScore,
    betterTitle: String(seoRes?.data?.betterTitle || '').trim(),
    veto: seoVeto,
    criticalIssues: toStringArray(seoRes?.data?.criticalIssues),
    fixes: toStringArray(seoRes?.data?.fixes, 4),
    comment: String(seoRes?.data?.comment || (seoRes ? '' : '기본 통과 처리')).trim(),
  };

  const edScore = clampScore(edRes?.data?.score, 7.5);
  const aiSmell = clampScore(edRes?.data?.aiSmell, 3.5);
  const edVeto = Boolean(edRes?.data?.veto) || edScore < 7.5 || aiSmell > 4.0;
  const editorial = {
    score: edScore,
    aiSmell,
    veto: edVeto,
    criticalIssues: toStringArray(edRes?.data?.criticalIssues),
    fixes: toStringArray(edRes?.data?.fixes, 4),
    comment: String(edRes?.data?.comment || (edRes ? '' : '기본 통과 처리')).trim(),
  };

  const vetoReasons = [];
  if (psych.veto) {
    vetoReasons.push(`[심리·팩트 ${psych.score}] ${psych.criticalIssues[0] || psych.comment || '보완 필요'}`);
  }
  if (seo.veto) {
    vetoReasons.push(`[SEO·전환 ${seo.score}] ${seo.criticalIssues[0] || seo.comment || '보완 필요'}`);
  }
  if (editorial.veto) {
    vetoReasons.push(
      `[문체·편집 ${editorial.score}/AI티 ${editorial.aiSmell}] ${editorial.criticalIssues[0] || editorial.comment || '보완 필요'}`
    );
  }

  const requiredFixes = Array.from(
    new Set([
      ...psych.criticalIssues,
      ...psych.fixes,
      ...seo.criticalIssues,
      ...seo.fixes,
      ...editorial.criticalIssues,
      ...editorial.fixes,
    ])
  ).slice(0, 10);

  const avgScore = Number(((psych.score + seo.score + editorial.score) / 3).toFixed(1));
  const vetoCount = vetoReasons.length;
  const passed = vetoCount === 0;
  const betterTitle =
    seo.titleCtrScore < 8.0 && seo.betterTitle && seo.betterTitle.length >= 10 && seo.betterTitle.length <= 52
      ? seo.betterTitle
      : '';

  const summaryLine = `심리·팩트 ${psych.score} | SEO·전환 ${seo.score} | 문체·편집 ${editorial.score} (AI티 ${editorial.aiSmell})`;

  return {
    passed,
    vetoCount,
    vetoReasons,
    avgScore,
    aiSmell: editorial.aiSmell,
    requiredFixes,
    betterTitle,
    experts: { psych, seo, editorial },
    models,
    usage,
    summaryLine,
  };
}

/**
 * 2-Expert Independent Review Board for Viral Marketing (Threads / Cross-channel)
 * Runs viralHookReviewer (gpt-4.1) and koreanNativeReviewer (gemini/gpt-4.1-mini) in parallel.
 */
export async function reviewViralByExperts(openai, { ctx, candidates = [] }) {
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, reasoning_tokens: 0 };
  const models = {};

  const payload = candidates.map((d, idx) => ({
    idx,
    format: d.format,
    post: d.post,
    firstComment: d.firstComment,
    replyComment: d.replyComment,
  }));

  const targetSummary =
    `제목: ${ctx.title}\n요약: ${ctx.summary}\n세부: ${ctx.detail}\n` +
    `${ctx.realHooks ? String(ctx.realHooks).slice(0, 900) : ''}`;

  const hookPromise = generateJson(openai, {
    role: 'viralHookReviewer',
    temperature: 0.2,
    system: `너는 한국 스레드(Threads) 누적 조회수 1,000만 뷰 이상을 만든 스크롤 정지·알고리즘 심사관이야.
각 후보의 **트래픽 폭발력**만 냉정하게 채점해 JSON으로 반환하라.

[채점 기준 (1~10)]
- hook: 첫 줄(0.8초)만 보고 엄지가 멈추는 강도
- tension: 댓글·논쟁·친구 태그("야 이거 너잖아")를 부르는 긴장감/갈등/공감 저격
- click: 본문에서 결론을 아끼고 첫 댓글 링크를 누르게 만드는 호기심 갭(Open Loop)
- isDiary (boolean): 아래 해당 시 true (강력 감점·탈락 대상!)
  * 혼잣말·일기·에세이 감상문처럼 긴장감 없이 끝나는 글
  * "~생각보다 자주 봐서.", "~보이기 시작함.", "~인 듯.", "~것 같다." 같은 흐리멍덩한 마감
  * 읽고 나서 "아 그렇구나" 하고 바로 스크롤 넘어가게 되는 글

[출력 JSON]
{
  "results": [
    { "idx": 0, "hook": 8.0, "tension": 7.5, "click": 7.8, "isDiary": false, "reason": "한 줄 평가", "fix": "훅/긴장감 개선 지시 1줄" }
  ]
}`,
    user: `[대상 페이지]\n${targetSummary}\n\n[후보 목록]\n${JSON.stringify(payload)}`,
  }).catch((err) => {
    console.warn('[expertReviewBoard] viralHookReviewer failed:', err.message);
    return null;
  });

  const nativePromise = generateJson(openai, {
    role: 'koreanNativeReviewer',
    temperature: 0.15,
    system: `너는 한국 2030 원어민 언어 감각·AI 티·팩트체크 심사관이야.
각 후보가 진짜 한국 사람이 스레드에 쓴 글인지, 그리고 [대상 페이지]의 실제 사실과 일치하는지 냉정하게 채점하라.

[채점 기준]
- natural (1~10): 소리 내어 읽었을 때 자연스러운가? 비문·억지 밈·템플릿 구조("1) 2) 뭐 봄?")·광고 봇 투는 낮게
- aiSmell (1~10): 1=완전 진짜 사람, 10=누가 봐도 AI/마케팅 봇
- factOk (boolean): 대상 페이지에 없는 수치·결과명·기능·다른 테스트 내용을 지어내지 않았는가? (지어내면 false)

[출력 JSON]
{
  "results": [
    { "idx": 0, "natural": 8.4, "aiSmell": 2.0, "factOk": true, "reason": "한 줄 평가", "fix": "문체/사실 수정 지시 1줄" }
  ]
}`,
    user: `[대상 페이지]\n${targetSummary}\n\n[후보 목록]\n${JSON.stringify(payload)}`,
  }).catch((err) => {
    console.warn('[expertReviewBoard] koreanNativeReviewer failed:', err.message);
    return null;
  });

  const [hookRes, nativeRes] = await Promise.all([hookPromise, nativePromise]);

  if (hookRes) {
    addUsage(usage, hookRes.usage);
    models.hook = hookRes.model;
  }
  if (nativeRes) {
    addUsage(usage, nativeRes.usage);
    models.native = nativeRes.model;
  }

  const hookMap = new Map();
  for (const r of hookRes?.data?.results || []) hookMap.set(Number(r.idx), r);
  const nativeMap = new Map();
  for (const r of nativeRes?.data?.results || []) nativeMap.set(Number(r.idx), r);

  const ranked = candidates
    .map((d, idx) => {
      const h = hookMap.get(idx) || {};
      const n = nativeMap.get(idx) || {};
      const hook = clampScore(h.hook, 6.0);
      const tension = clampScore(h.tension, 6.0);
      const click = clampScore(h.click, 6.0);
      const isDiary = Boolean(h.isDiary);
      const natural = clampScore(n.natural, 6.5);
      const aiSmell = clampScore(n.aiSmell, 4.0);
      const factOk = n.factOk !== false;

      const boardScore = Number(
        (
          hook * 0.3 +
          tension * 0.25 +
          click * 0.2 +
          natural * 0.25 -
          Math.max(0, aiSmell - 3) * 0.6 -
          (isDiary ? 2.5 : 0)
        ).toFixed(1)
      );

      const eligible =
        hook >= 7.2 &&
        tension >= 6.8 &&
        !isDiary &&
        natural >= 7.5 &&
        aiSmell <= 4.2 &&
        factOk;

      const reasonParts = [String(h.reason || '').trim(), String(n.reason || '').trim()].filter(Boolean);
      const fixParts = [String(h.fix || '').trim(), String(n.fix || '').trim()].filter(Boolean);

      return {
        ...d,
        idx,
        scores: { hook, tension, click, isDiary, natural, aiSmell, factOk },
        panelScore: boardScore,
        hookScore: hook,
        tensionScore: tension,
        naturalScore: natural,
        aiSmellScore: aiSmell,
        eligible,
        panelReason: reasonParts.join(' / '),
        panelFix: fixParts.join(' / '),
      };
    })
    .sort((a, b) => b.panelScore - a.panelScore);

  return { ranked, models, usage };
}

/**
 * 1-Specialist Commercial & Viral QA Review for Generated Quizzes (/newtest)
 */
export async function reviewTestByExperts(openai, aiData) {
  const sampleQuestions = (aiData?.questions || []).slice(0, 3);
  const resultsSummary = (aiData?.results || []).map((r) => ({
    code: r.typeCode,
    title: r.title,
    subtitle: r.subtitle,
    coupangKeyword: r.coupangKeyword,
  }));

  const res = await generateJson(openai, {
    role: 'testMonetizationReviewer',
    temperature: 0.2,
    system: `너는 심리테스트 바이럴·수익화 전문 심사관이야. 신규 테스트 초안을 아래 기준으로 냉정하게 평가해 JSON으로 반환하라.
- shareability (1~10): 결과 캡처해서 친구/단톡방에 공유하고 싶은 정도
- questionRealism (1~10): 문항이 한국 2030의 실제 일상 장면을 생생하게 찌르는 정도
- monetizationFit (1~10): coupangKeyword가 실제 쿠팡에서 구매 전환될 만한 구체적 실물 상품인가?
- safetyOk (boolean): 애드센스 정책 위반(위험·임상·혐오)이 없는가?

[출력 JSON]
{
  "shareability": 8.0,
  "questionRealism": 8.2,
  "monetizationFit": 7.5,
  "safetyOk": true,
  "verdict": "핵심 평가 1문장",
  "tip": "발행 전/홍보 시 개선 팁 1문장"
}`,
    user: JSON.stringify({
      title: aiData?.title,
      subtitle: aiData?.subtitle,
      description: aiData?.description,
      results: resultsSummary,
      sampleQuestions,
    }),
  });

  return {
    shareability: clampScore(res.data?.shareability, 7.0),
    questionRealism: clampScore(res.data?.questionRealism, 7.0),
    monetizationFit: clampScore(res.data?.monetizationFit, 7.0),
    safetyOk: res.data?.safetyOk !== false,
    verdict: String(res.data?.verdict || '').trim(),
    tip: String(res.data?.tip || '').trim(),
    model: res.model,
    usage: res.usage,
  };
}
