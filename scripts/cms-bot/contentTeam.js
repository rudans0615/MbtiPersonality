import { createClient } from '@supabase/supabase-js';
import { generateJson } from './llmClient.js';
import {
  isDuplicateAgainstExisting,
  sanitizeBlogHtml,
  validateBlogDraft,
} from './bridgeBlogTopics.js';

function getKstDateString() {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return `${kst.getUTCFullYear()}년 ${kst.getUTCMonth() + 1}월 ${kst.getUTCDate()}일`;
}

function getSupabase(client) {
  if (client) return client;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Server-side Supabase credentials (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) are required.');
  }
  return createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

function addUsage(acc, usage) {
  if (!usage) return acc;
  acc.prompt_tokens += Number(usage.prompt_tokens || 0);
  acc.completion_tokens += Number(usage.completion_tokens || 0);
  acc.total_tokens += Number(usage.total_tokens || 0);
  return acc;
}

function formatAllowedLinks(bridgeLinks = []) {
  const base =
    bridgeLinks.length > 0
      ? bridgeLinks
      : [
          { href: '/test', label: '무료 64문항 MBTI 검사' },
          { href: '/compatibility', label: 'MBTI 16×16 궁합표' },
        ];
  return base
    .map((l) => `- <a href="${l.href}" class="text-pink-600 font-bold hover:underline">${l.label}</a>`)
    .join('\n');
}

function formatExistingTitles(existingPosts = [], excludePostId = null) {
  return existingPosts
    .filter((p) => excludePostId == null || Number(p.id) !== Number(excludePostId))
    .slice(0, 40)
    .map((p) => `- [${p.id}] ${p.title}`)
    .join('\n');
}

export function htmlToReadablePreview(html, maxLen = 4200) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[hd]>\s*(?=<t[hd]\b)/gi, ' | ')
    .replace(/<\/(t[hd])>/gi, '')
    .replace(/<tr\b[^>]*>/gi, '[표 행] ')
    .replace(/<\/(h2|h3|p|li|tr|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

/**
 * 4단계 Content Team × Viral Marketing Team 협업 파이프라인
 * 1) contentStrategist (편집장×바이럴 전략가)
 * 2) featureWriter (심리 매거진 수석 칼럼니스트)
 * 3) chiefEditor (반AI체 & HTML 보존 데스크 에디터)
 * 4) editorialPanel (5인 독자·마케터·SEO 합동 QA 패널)
 */
export async function runContentTeam(
  openai,
  { mode = 'new', topicItem, targetPost = null, existingPosts = [], validPaths = new Set() }
) {
  const excludePostId = mode === 'refresh' && targetPost?.id != null ? Number(targetPost.id) : null;
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  const modelsUsed = {};
  const allowedLinksHtml = formatAllowedLinks(topicItem?.bridgeLinks);
  const existingTitlesList = formatExistingTitles(existingPosts, excludePostId);

  // Stage 1: Joint Editorial & Viral Strategist
  const stratSystem = `너는 한국 2030 심리 매거진 편집장이자 바이럴 마케터(Content × Viral Strategist)야.
검색 유입(SEO)과 카카오톡·인스타 공유(Viral)를 동시에 잡는 고품질 칼럼 설계도를 JSON으로 작성해.

[설계 규칙]
1. 기존 발행 글과 각도가 겹치지 않는 고유한 관점(uniqueAngle)을 제시하라.
2. viralShareTrigger는 "누가 → 누구에게 → 카톡으로 왜 보내는지" 1문장으로 구체적으로 적어라.
3. outline은 서로 다른 4개의 구체적인 <h2> 소제목과 각 섹션 핵심 논점(1줄)을 담는다.
4. tableSpec은 한눈에 저장·캡처하고 싶어지는 비교표 열/행 구성이다.
5. dialogueScenario는 실제 한국 2030이 카톡/직장에서 쓰는 현실 말투의 "❌ 갈등을 키우는 말 vs ⭕ 바로 먹히는 말" 상황 1개다.

[출력 JSON]
{
  "searchIntent": "독자가 검색창에 치는 핵심 질문 1줄",
  "uniqueAngle": "기존 글과 차별화되는 관점 1줄",
  "viralShareTrigger": "카톡·DM 공유 동기 1줄",
  "openingScene": "첫 문단에 쓸 구체적 현실 장면 1줄 (이름·소설체 금지, 2인칭/공감형)",
  "outline": [
    { "h2": "소제목1", "point": "핵심 논점" },
    { "h2": "소제목2", "point": "핵심 논점" },
    { "h2": "소제목3", "point": "핵심 논점" },
    { "h2": "소제목4", "point": "핵심 논점" }
  ],
  "tableSpec": "비교표 구성 1줄",
  "dialogueScenario": "현실 ❌ vs ⭕ 대화 상황 1줄"
}`;

  const stratUser =
    `[모드] ${mode === 'refresh' ? `기존 글 #${targetPost?.id} 고품질 리프레시` : '신규 칼럼'}\n` +
    `[목표 주제] ${topicItem.keyword}\n` +
    `[카테고리] ${topicItem.category || '심층분석'}\n` +
    `${targetPost ? `[기존 제목] ${targetPost.title}\n` : ''}` +
    `[필수 연결 링크]\n${allowedLinksHtml}\n\n` +
    `[기존 발행 글 목록 (중복 회피)]\n${existingTitlesList}`;

  const stratRes = await generateJson(openai, {
    role: 'contentStrategist',
    temperature: 0.65,
    system: stratSystem,
    user: stratUser,
  });
  addUsage(usage, stratRes.usage);
  modelsUsed.strategist = stratRes.model;
  const strategy = stratRes.data || {};

  const runDraftPass = async (revisionFeedback = '') => {
    // Stage 2: Magazine Feature Columnist
    const writerSystem = `너는 한국 2030 독자들이 저장하고 친구·연인에게 카톡으로 공유하는 심리 매거진의 수석 칼럼니스트야.
AI가 쓴 티가 전혀 안 나는 생생하고 깊이 있는 HTML 칼럼을 JSON으로 작성해.

[절대 문체 & 품질 규칙]
1. **어투 100% 통일**: 첫 문장부터 마지막 문장까지 따뜻하고 똑똑한 매거진 존댓말("~해요 / ~거든요 / ~죠 / ~합니다")만 사용하라. "~했다", "~한다" 같은 소설체·보고서체 혼용 절대 금지!
2. **가상 인물 소설 금지**: "지연이", "성우가", "민지는" 같은 뻔한 가상 이름과 드라마식 오프닝 금지! 독자가 바로 자기 얘기로 읽게 구체적 상황·카톡 장면으로 열어라.
3. **AI 번역투·클리셰 완전 금지**: "안녕하세요", "이 글에서는", "오늘은", "그들은", "그녀는", "알아보겠습니다", "살펴보겠습니다", "큰 도움이 됩니다", "~하는 것이 중요합니다", "결론적으로", "마지막으로" 절대 사용 금지!
4. **심리적 깊이**: 단순 성격 라벨("내향적이라서 그래요") 대신 MBTI 인지기능(주기능·부기능·열등기능)이나 인지·관계 심리 메커니즘(애착 반응, 인지부하, 매몰비용, 보상 예측 오류 등)을 쉬운 생활 언어로 풀어라.
5. **현실 대화 예시**: "❌ 갈등을 키우는 말" vs "⭕ 바로 먹히는 말"을 실제 한국 2030이 쓰는 자연스러운 카톡·대화 말투로 1세트 이상 넣어라.
6. **HTML 구조 & 분량 (순수 텍스트 2,300~3,100자 필수, 절대 2,000자 미만 금지!)**:
   - <h2> 소제목 정확히 4개 (각 섹션 480자 이상 충분히 전개)
   - <p> 문단은 3~4문장 이내로 호흡 짧게
   - <table><thead>...</thead><tbody>...</tbody></table> 비교표 1개 이상 (캡처·저장하고 싶게 알차게)
   - <ul> 또는 <ol> 실천 체크리스트 1개 이상
   - 핵심 인사이트 <blockquote> 1개
   - <h1>, <script>, <iframe> 절대 금지
7. **필수 내부 브릿지 링크**: 아래 허용 링크 중 **최소 2개 이상(서로 다른 href)**을 글 흐름 속에 자연스럽게 넣어라. 목록에 없는 URL(/blog/999 등) 생성 절대 금지.
8. **정확성 & 정책**: MBTI 검사는 반드시 "64문항 MBTI 검사"("60문항" 금지). 의학적·임상적 단정("확진", "치료", "처방", "우울증 진단") 금지.

[허용 브릿지 링크]
${allowedLinksHtml}

[기존 발행 글 목록 (제목 중복 금지)]
${existingTitlesList}

[JSON 출력 형식]
{
  "title": "클릭하고 싶어지는 구체적이고 담백한 제목 (14~48자)",
  "excerpt": "검색결과에서 바로 눌러보고 싶은 핵심 요약 (90~130자, ~해요/~합니다체)",
  "category": "${topicItem.category || '심층분석'}",
  "tags": ["키워드1", "키워드2", "키워드3", "키워드4"],
  "content": "<p>...</p><h2>...</h2>..."
}`;

    const writerUser =
      `[목표 주제] ${topicItem.keyword}\n` +
      `[편집·바이럴 전략 브리프]\n${JSON.stringify(strategy, null, 2)}` +
      `${revisionFeedback ? `\n\n[이전 검수 피드백 — 반드시 모두 해결해 전면 보완할 것]\n${revisionFeedback}` : ''}`;

    const wRes = await generateJson(openai, {
      role: 'featureWriter',
      temperature: 0.72,
      system: writerSystem,
      user: writerUser,
    });
    addUsage(usage, wRes.usage);
    modelsUsed.writer = wRes.model;

    // Stage 3: Anti-AI & HTML Desk Editor
    const allowedHrefs = (topicItem?.bridgeLinks || []).map((l) => l.href).join(', ');
    const editorSystem = `너는 한국어 심리 매거진의 수석 데스크 교정 에디터(Chief Editor)야.
제출된 JSON의 **HTML 태그와 내부 링크를 100% 보존하면서** 문장의 리듬·말투 통일·AI체 제거만 정밀 교정해 같은 JSON 형식으로 반환해.

[절대 준수 규칙]
1. HTML 구조(<h2>, <h3>, <p>, <table>, <thead>, <tbody>, <tr>, <th>, <td>, <ul>, <ol>, <li>, <blockquote>, <strong>, <a href="...">)를 절대 삭제하거나 평문으로 풀지 마라.
2. 어투를 끝까지 "~해요 / ~거든요 / ~죠 / ~합니다"로 완벽히 통일하라. "~했다/~한다" 혼용 발견 시 교정하라.
3. "그들은", "그녀는", "이 글에서는", "알아보겠습니다", "살펴보겠습니다", "큰 도움이 됩니다", "~하는 것이 중요합니다", "결론적으로", 가상 인물 소설체("지연이", "성우가" 등), 로봇 대사를 자연스러운 한국어로 고쳐라.
4. 순수 텍스트 **2,200자 이상 유지**(절대 줄이지 말 것).
5. 내부 링크는 허용 경로(${allowedHrefs || '/test, /compatibility, /type'})만 유지, "60문항" → "64문항", <h1>/<script>/<iframe>/의학 단정 금지.`;

    let eRes = wRes;
    try {
      const candidate = await generateJson(openai, {
        role: 'chiefEditor',
        temperature: 0.3,
        system: editorSystem,
        user: JSON.stringify(wRes.data),
      });
      addUsage(usage, candidate.usage);
      modelsUsed.editor = candidate.model;
      eRes = candidate;
    } catch (err) {
      console.warn('[contentTeam] chiefEditor failed, keeping writer draft:', err.message);
    }

    const wHtml = sanitizeBlogHtml(wRes.data?.content || '');
    const eHtml = sanitizeBlogHtml(eRes.data?.content || '');
    const eCheck = validateBlogDraft(
      { ...eRes.data, content: eHtml },
      existingPosts,
      validPaths,
      { excludePostId, minChars: 2000, minH2: 4, minBridgeLinks: 2 }
    );
    const wCheck = validateBlogDraft(
      { ...wRes.data, content: wHtml },
      existingPosts,
      validPaths,
      { excludePostId, minChars: 2000, minH2: 4, minBridgeLinks: 2 }
    );

    const chosen = !eCheck.ok && wCheck.ok
      ? { aiData: { ...wRes.data, content: wHtml }, check: wCheck }
      : { aiData: { ...eRes.data, content: eHtml }, check: eCheck };

    // Stage 4: 5-Persona Editorial & Viral QA Panel
    const plainPreview = htmlToReadablePreview(chosen.aiData.content, 4200);

    const panelSystem = `너는 한국어 심리 매거진 출간 직전 최종 게이트를 맡은 5인 합동 QA 패널이야.
[5명의 패널]
1. 25세 대학원생 독자 (심리적 깊이·논리 검증)
2. 31세 직장인 검색 유입자 (현실 공감·바로 써먹는 실용성)
3. 매거진 편집장 (문체 일관성·리듬·읽기 편한 구조)
4. 바이럴 그로스 마케터 (친구·연인에게 카톡 공유할 가치)
5. SEO·애드센스 품질 심사관 (중복·얇은 내용·AI체·신뢰성)

각 항목을 1~10점(소수 1자리 가능)으로 냉정하게 채점하고 JSON으로 반환하라.
- depth: 통찰과 현실 구체성 (목표 ≥ 7.5)
- natural: 원어민 매거진 문체 자연스러움, 어투 통일 (목표 ≥ 7.5)
- shareWorthiness: 카톡·단톡방 공유 가치
- bridgeFit: 테스트·백과 링크의 자연스러운 연결도
- aiSmell: AI 번역투·클리셰 티 (1=전혀 없음, 10=누가 봐도 AI / 목표 ≤ 4.5)

[출력 JSON]
{
  "depth": 8.0,
  "natural": 8.2,
  "shareWorthiness": 7.8,
  "bridgeFit": 8.0,
  "aiSmell": 2.5,
  "verdictReason": "핵심 총평 1문장",
  "panelFix": "아쉬운 점 1가지와 구체적 수정 지시"
}`;

    let panel = {
      depth: 7.5,
      natural: 7.5,
      shareWorthiness: 7.0,
      bridgeFit: 7.5,
      aiSmell: 4.0,
      verdictReason: '기본 심사 점수 적용',
      panelFix: '',
    };
    try {
      const pRes = await generateJson(openai, {
        role: 'editorialPanel',
        temperature: 0.2,
        system: panelSystem,
        user: `제목: ${chosen.aiData.title}\n요약: ${chosen.aiData.excerpt}\n유효 브릿지 링크: ${chosen.check.bridgeLinks.join(', ')}\n\n본문:\n${plainPreview}`,
      });
      addUsage(usage, pRes.usage);
      modelsUsed.panel = pRes.model;
      panel = {
        depth: Number(pRes.data?.depth ?? 7.0),
        natural: Number(pRes.data?.natural ?? 7.0),
        shareWorthiness: Number(pRes.data?.shareWorthiness ?? 7.0),
        bridgeFit: Number(pRes.data?.bridgeFit ?? 7.0),
        aiSmell: Number(pRes.data?.aiSmell ?? 5.0),
        verdictReason: String(pRes.data?.verdictReason || '').trim(),
        panelFix: String(pRes.data?.panelFix || '').trim(),
      };
    } catch (err) {
      console.warn('[contentTeam] editorialPanel failed:', err.message);
    }

    const panelOk = panel.depth >= 7.5 && panel.natural >= 7.5 && panel.aiSmell <= 4.5;
    return {
      aiData: chosen.aiData,
      check: chosen.check,
      panel,
      passed: chosen.check.ok && panelOk,
    };
  };

  let result = await runDraftPass();

  // Gate fail -> 1 automatic revision pass
  if (!result.passed) {
    const fbParts = [];
    if (result.check.issues.length > 0) {
      fbParts.push(...result.check.issues.map((i) => `하드 검증 실패: ${i}`));
    }
    if (result.panel.depth < 7.5) fbParts.push(`심층성 부족(depth=${result.panel.depth}): 구체적 심리 메커니즘·사례 보강`);
    if (result.panel.natural < 7.5) fbParts.push(`자연스러움 부족(natural=${result.panel.natural}): 어투 통일 및 구어체 개선`);
    if (result.panel.aiSmell > 4.5) fbParts.push(`AI 티 과다(aiSmell=${result.panel.aiSmell}): 번역투·클리셰 제거`);
    if (result.panel.panelFix) fbParts.push(`편집 패널 지시: ${result.panel.panelFix}`);

    const revised = await runDraftPass(fbParts.join('\n- '));
    // Keep the better candidate if the retry still didn't strictly pass
    if (revised.passed || (!result.check.ok && revised.check.ok) || (revised.check.ok && revised.panel.natural + revised.panel.depth - revised.panel.aiSmell > result.panel.natural + result.panel.depth - result.panel.aiSmell)) {
      result = revised;
    }
  }

  return {
    strategy,
    aiData: result.aiData,
    check: result.check,
    panel: result.panel,
    passed: result.passed,
    modelsUsed,
    usage,
  };
}

/**
 * 기존 blog_posts 레코드 제자리(in-place) 업데이트 (URL 보존, KST 날짜·읽기시간 재계산)
 */
export async function updateExistingBlogPost(postId, aiData, { client } = {}) {
  const numId = Number(postId);
  if (!Number.isInteger(numId) || numId <= 0) {
    throw new Error(`유효하지 않은 postId: ${postId}`);
  }

  const title = (aiData?.title || '').trim();
  const excerpt = (aiData?.excerpt || '').trim();
  const category = (aiData?.category || '심층분석').trim();
  const tags = Array.isArray(aiData?.tags)
    ? aiData.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6)
    : [];
  const content = sanitizeBlogHtml(aiData?.content || '');

  if (!title || title.length < 6) throw new Error('블로그 제목이 비어 있거나 너무 짧습니다.');
  const plain = content.replace(/<[^>]*>?/gm, ' ').replace(/\s+/g, ' ').trim();
  if (plain.length < 500) throw new Error('블로그 본문이 비어 있거나 분량이 부족합니다.');

  const supabase = getSupabase(client);

  // 자신 제외한 기존 글과의 중복 제목 차단
  const { data: existingPosts, error: exErr } = await supabase
    .from('blog_posts')
    .select('id, title')
    .order('id', { ascending: false });
  if (exErr) throw new Error(`Failed to inspect existing blog_posts: ${exErr.message}`);

  const dup = isDuplicateAgainstExisting(title, existingPosts || [], { excludePostId: numId });
  if (dup.isDup) {
    throw new Error(`중복 제목 차단: 기존 글 "${dup.matchedTitle}"과 유사(${Math.round(dup.ratio * 100)}%)`);
  }

  const dateString = getKstDateString();
  const readTimeString = `${Math.max(3, Math.ceil(plain.length / 420))}분`;

  const { error } = await supabase
    .from('blog_posts')
    .update({
      title,
      excerpt,
      date: dateString,
      read_time: readTimeString,
      tags,
      category,
      content,
    })
    .eq('id', numId);

  if (error) {
    throw new Error(`Failed to update blog post #${numId}: ${error.message}`);
  }
  console.log(`Successfully refreshed blog post #${numId} (${dateString}, ${plain.length}자)`);
  return numId;
}
