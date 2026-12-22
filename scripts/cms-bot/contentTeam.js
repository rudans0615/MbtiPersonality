import { createClient } from '@supabase/supabase-js';
import { generateJson } from './llmClient.js';
import { reviewBlogByExperts } from './expertReviewBoard.js';
import { formatPlaybookForContent } from './selfEvolver.js';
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
 * 5단계 Content Team v4 × 3인 독립 전문가 검수위원회 파이프라인
 * 1) contentStrategist (편집장×바이럴 전략가: 고CTR 제목 3안·심리 메커니즘·FAQ 3문항 설계)
 * 2) featureWriter (심리 매거진 수석 칼럼니스트, gpt-5.5)
 * 3) expertReviewBoard (심리·팩트 / SEO·전환 / 문체·편집 3인 병렬 독립 심사 + 거부권)
 * 4) chiefEditor (전문가 지시사항 + 대안 제목 반영, HTML 100% 보존 데스크 교정, gpt-4.1)
 * 5) Hard Gate (+ 거부권/미달 시 재검수 및 1회 전면 보완 패스)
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
  const playbookBlock = formatPlaybookForContent();

  // Stage 1: Joint Editorial & Viral Strategist (v4)
  const stratSystem = `너는 한국 2030 심리 매거진 편집장이자 SEO·바이럴 총괄 전략가야.
검색 유입(Google/Naver 리치 스니펫)과 카카오톡·인스타 공유를 동시에 터뜨리는 칼럼 설계도를 JSON으로 작성해.

[설계 규칙]
1. titleCandidates: 검색 키워드 + 구체적 상황/숫자를 담은 고CTR 제목 3개 (16~44자, 클릭유도·과장 금지).
2. psychMechanism: 실제 인지·관계·행동심리 메커니즘(인지부하, 애착 반응, 매몰비용, 정서조절, MBTI 인지기능 등)을 명시하라. **절대 "테스토스테론/에스트로겐이 MBTI 인지기능을 주도한다" 같은 유사과학 금지!** (테토·에겐 주제는 문화적·행동 성향 스펙트럼 비유로 명시)
3. viralShareTrigger: "누가 → 누구에게 → 카톡으로 왜 보내는지" 1문장.
4. outline: 서로 다른 4개의 구체적 <h2> 소제목과 핵심 논점.
5. miniSelfCheck: 독자가 바로 체크해보는 현실 문항 3~4개 (<ul> 체크리스트용).
6. faqQuestions: 네이버·구글에서 독자가 실제로 검색하는 FAQ 질문 3개 (리치 스니펫 FAQPage JSON-LD용).

[출력 JSON]
{
  "titleCandidates": ["제목안1", "제목안2", "제목안3"],
  "searchIntent": "독자의 핵심 검색 질문 1줄",
  "psychMechanism": "근거 있는 심리 메커니즘 요약 1줄",
  "uniqueAngle": "기존 글과 차별화되는 관점 1줄",
  "viralShareTrigger": "카톡·DM 공유 동기 1줄",
  "openingScene": "첫 문단에 쓸 현실 장면 1줄 (가상 이름 소설체 금지)",
  "outline": [
    { "h2": "소제목1", "point": "핵심 논점" },
    { "h2": "소제목2", "point": "핵심 논점" },
    { "h2": "소제목3", "point": "핵심 논점" },
    { "h2": "소제목4", "point": "핵심 논점" }
  ],
  "miniSelfCheck": ["체크 문항1", "체크 문항2", "체크 문항3"],
  "tableSpec": "비교표 열/행 구성 1줄",
  "dialogueScenario": "현실 ❌ vs ⭕ 대화 상황 1줄",
  "faqQuestions": ["질문1?", "질문2?", "질문3?"]
}`;

  const stratUser =
    `[모드] ${mode === 'refresh' ? `기존 글 #${targetPost?.id} 고품질 v4 리프레시` : '신규 칼럼'}\n` +
    `[목표 주제] ${topicItem.keyword}\n` +
    `[카테고리] ${topicItem.category || '심층분석'}\n` +
    `${targetPost ? `[기존 제목] ${targetPost.title}\n` : ''}` +
    `[필수 연결 링크]\n${allowedLinksHtml}\n\n` +
    `[기존 발행 글 목록 (중복 회피)]\n${existingTitlesList}` +
    `${playbookBlock ? `\n\n${playbookBlock}` : ''}`;

  const stratRes = await generateJson(openai, {
    role: 'contentStrategist',
    temperature: 0.6,
    system: stratSystem,
    user: stratUser,
  });
  addUsage(usage, stratRes.usage);
  modelsUsed.strategist = stratRes.model;
  const strategy = stratRes.data || {};

  const runDraftPass = async (revisionFeedback = '') => {
    // Stage 2: Magazine Feature Columnist (v4, gpt-5.5)
    const writerSystem = `너는 한국 2030 독자들이 저장하고 친구·연인에게 카톡으로 공유하는 심리 매거진의 수석 칼럼니스트야.
AI가 쓴 티가 전혀 안 나는, 3인 전문가 위원회(심리·팩트 / SEO·전환 / 문체·편집)를 한 번에 통과할 HTML 칼럼을 JSON으로 작성해.

[절대 문체 & 팩트 규칙]
1. **어투 100% 통일**: 처음부터 끝까지 따뜻하고 똑똑한 매거진 존댓말("~해요 / ~거든요 / ~죠 / ~합니다")만 사용하라. "~했다", "~한다" 소설체·보고서체 혼용 절대 금지!
2. **가상 인물 소설 금지**: "지연이", "성우가", "민지는", "준호가" 같은 가짜 이름 드라마 오프닝 금지! 독자 본인의 현실 장면·카톡 순간으로 바로 열어라.
3. **AI 번역투·클리셰 완전 금지**: "안녕하세요", "이 글에서는", "오늘은", "그들은", "그녀는", "그녀", "알아보겠습니다", "살펴보겠습니다", "살펴볼게요", "알아볼게요", "꿀팁입니다", "큰 도움이 됩니다", "~하는 것이 중요합니다", "결론적으로", "마지막으로" 절대 금지!
4. **과학적 정확성 & 심리적 깊이**:
   - **유사과학 절대 금지**: "테스토스테론/에스트로겐/도파민이 MBTI 주기능 Te/Si/Fi/Ne를 주도한다" 같은 비과학적 인과 주장 금지! (테토·에겐은 현대 연애 문화에서 쓰이는 행동·소통 성향 비유/스펙트럼으로 명확히 설명할 것)
   - 단순 성격 이분법("E는 외식, I는 집") 대신 실제 인지·행동 심리 메커니즘(인지부하, 애착 불안, 정서 조절, 매몰비용, 보상 예측 등)을 쉬운 생활 언어로 풀어라.
   - 의학적·임상적 단정("확진", "치료", "처방", "우울증 진단") 금지.
5. **현실 대화 예시**: "❌ 갈등을 키우는 말" vs "⭕ 바로 먹히는 말"을 실제 한국 2030 말투로 1세트 이상 넣어라.
6. **HTML 구조 & 분량 (순수 텍스트 2,500~3,400자 필수, 절대 2,000자 미만 금지!)**:
   - 본론 <h2> 소제목 4개 (각 섹션 480자 이상 구체적 전개)
   - **5번째 <h2>자주 묻는 질문</h2>** 섹션 필수! 안에 **<h3>Q. 질문?</h3><p>2~3문장 핵심 답변</p>** 쌍을 정확히 3개 넣어라 (Google FAQPage 리치 스니펫 자동 추출 규격!).
   - <p> 문단은 3~4문장 이내로 호흡 짧게
   - <table><thead>...</thead><tbody>...</tbody></table> 비교표 1개 이상
   - <ul> 또는 <ol> 미니 셀프 체크 / 실천 체크리스트 1개 이상
   - 핵심 인사이트 <blockquote> 1개
   - <h1>, <script>, <iframe> 절대 금지
7. **필수 내부 브릿지 링크**: 아래 허용 링크 중 **최소 2개 이상(서로 다른 href)**을 글 흐름 속에 자연스럽게 넣어라.
8. **정확성**: MBTI 검사는 반드시 "64문항 MBTI 검사"("60문항" 금지).

[허용 브릿지 링크]
${allowedLinksHtml}

[기존 발행 글 목록 (제목 중복 금지)]
${existingTitlesList}

[JSON 출력 형식]
{
  "title": "클릭하고 싶어지는 구체적이고 담백한 제목 (16~46자)",
  "excerpt": "검색결과에서 바로 눌러보고 싶은 핵심 요약 (90~130자, ~해요/~합니다체)",
  "category": "${topicItem.category || '심층분석'}",
  "tags": ["키워드1", "키워드2", "키워드3", "키워드4"],
  "content": "<p>...</p><h2>...</h2>...<h2>자주 묻는 질문</h2><h3>Q. ...?</h3><p>...</p>..."
}`;

    const writerUser =
      `[목표 주제] ${topicItem.keyword}\n` +
      `[편집·SEO·바이럴 전략 브리프]\n${JSON.stringify(strategy, null, 2)}` +
      `${playbookBlock ? `\n\n${playbookBlock}` : ''}` +
      `${revisionFeedback ? `\n\n[이전 검수 실패 / 전문가 거부권 피드백 — 반드시 모두 해결해 전면 보완할 것]\n${revisionFeedback}` : ''}`;

    const wRes = await generateJson(openai, {
      role: 'featureWriter',
      temperature: 0.72,
      system: writerSystem,
      user: writerUser,
    });
    addUsage(usage, wRes.usage);
    modelsUsed.writer = wRes.model;

    // Stage 3: 3-Expert Independent Review Board (BEFORE desk edit so editor applies all fixes!)
    const wHtmlPre = sanitizeBlogHtml(wRes.data?.content || '');
    const wCheckPre = validateBlogDraft(
      { ...wRes.data, content: wHtmlPre },
      existingPosts,
      validPaths,
      { excludePostId, minChars: 2000, minH2: 4, minBridgeLinks: 2 }
    );
    const boardBefore = await reviewBlogByExperts(openai, {
      title: wRes.data?.title || '',
      excerpt: wRes.data?.excerpt || '',
      bridgeLinks: wCheckPre.bridgeLinks,
      plainPreview: htmlToReadablePreview(wHtmlPre, 4800),
      topicKeyword: topicItem.keyword,
    });
    addUsage(usage, boardBefore.usage);
    modelsUsed.board = boardBefore.models;

    // Stage 4: Desk Editor (gpt-4.1) applies ALL expert fixes + optional high-CTR title while preserving HTML
    const allowedHrefs = (topicItem?.bridgeLinks || []).map((l) => l.href).join(', ');
    const suggestedTitleBlock =
      boardBefore.betterTitle && !isDuplicateAgainstExisting(boardBefore.betterTitle, existingPosts, { excludePostId }).isDup
        ? `\n[SEO 심사관 대안 제목 (더 자연스럽고 클릭률 높으면 반영 가능)]: "${boardBefore.betterTitle}"`
        : '';
    const expertFixesBlock =
      boardBefore.requiredFixes.length > 0
        ? `\n[3인 전문가 위원회 필수 수정 지시 — 빠짐없이 본문에 반영할 것]\n- ${boardBefore.requiredFixes.join('\n- ')}`
        : '\n[3인 전문가 위원회 지시]: 전원 통과. 미세한 문장 리듬과 AI체만 다듬어라.';

    const editorSystem = `너는 한국어 심리 매거진의 수석 데스크 교정 에디터(Chief Editor)야.
제출된 JSON의 **HTML 태그(<h2>, <h3>Q. ...</h3>, <table>, <ul>, <blockquote>, <a href="...">)를 100% 보존하면서** 3인 전문가 위원회의 수정 지시를 빠짐없이 반영해 같은 JSON 형식으로 반환해.

[절대 준수 규칙]
1. HTML 구조와 내부 허용 링크(${allowedHrefs || '/test, /compatibility, /type'})를 절대 삭제하거나 평문으로 풀지 마라.
2. **<h3>Q. 질문?</h3><p>답변</p> FAQ 3쌍을 반드시 유지**(누락됐으면 보강)하라.
3. 어투를 끝까지 "~해요 / ~거든요 / ~죠 / ~합니다"로 통일하고, "~했다/~한다" 혼용·가상 인물 소설체("지연이/성우/민지")·AI 번역투("그녀/살펴볼게요/꿀팁입니다/알아보겠습니다/결론적으로")를 박멸하라.
4. 호르몬과 MBTI 인지기능을 직접 인과관계로 묶은 유사과학 표현은 문화적 비유나 심리 메커니즘으로 교정하라.
5. 순수 텍스트 **2,400자 이상 유지**(절대 줄이지 말 것), "60문항" → "64문항", <h1>/<script>/<iframe>/의학 단정 금지.${suggestedTitleBlock}${expertFixesBlock}`;

    let eRes = wRes;
    try {
      const candidate = await generateJson(openai, {
        role: 'chiefEditor',
        temperature: 0.28,
        system: editorSystem,
        user: JSON.stringify(wRes.data),
      });
      addUsage(usage, candidate.usage);
      modelsUsed.editor = candidate.model;
      eRes = candidate;
    } catch (err) {
      console.warn('[contentTeam] chiefEditor failed, keeping writer draft:', err.message);
    }

    const eHtml = sanitizeBlogHtml(eRes.data?.content || '');
    const eCheck = validateBlogDraft(
      { ...eRes.data, content: eHtml },
      existingPosts,
      validPaths,
      { excludePostId, minChars: 2000, minH2: 4, minBridgeLinks: 2 }
    );

    const chosen = !eCheck.ok && wCheckPre.ok
      ? { aiData: { ...wRes.data, content: wHtmlPre }, check: wCheckPre }
      : { aiData: { ...eRes.data, content: eHtml }, check: eCheck };

    // Stage 5: Post-edit re-audit if Stage 3 had any veto (confirms desk editor resolved every veto!)
    let board = boardBefore;
    if (boardBefore.vetoCount > 0 || chosen.aiData.title !== wRes.data?.title) {
      const reBoard = await reviewBlogByExperts(openai, {
        title: chosen.aiData.title || '',
        excerpt: chosen.aiData.excerpt || '',
        bridgeLinks: chosen.check.bridgeLinks,
        plainPreview: htmlToReadablePreview(chosen.aiData.content, 4800),
        topicKeyword: topicItem.keyword,
      });
      addUsage(usage, reBoard.usage);
      modelsUsed.boardFinal = reBoard.models;
      board = reBoard;
    }

    // Backward-compatible panel view for existing workflow cards/scripts
    const panel = {
      depth: board.experts.psych.score,
      natural: board.experts.editorial.score,
      shareWorthiness: board.experts.seo.titleCtrScore,
      bridgeFit: board.experts.seo.score,
      aiSmell: board.aiSmell,
      verdictReason: board.summaryLine,
      panelFix: board.requiredFixes[0] || '',
    };

    return {
      aiData: chosen.aiData,
      check: chosen.check,
      panel,
      board,
      passed: chosen.check.ok && board.passed,
    };
  };

  let result = await runDraftPass();

  // Gate fail (hard issue OR unresolved expert veto) -> 1 automatic full revision pass
  if (!result.passed) {
    const fbParts = [];
    if (result.check.issues.length > 0) {
      fbParts.push(...result.check.issues.map((i) => `하드 검증 실패: ${i}`));
    }
    if (result.board.vetoReasons.length > 0) {
      fbParts.push(...result.board.vetoReasons.map((r) => `전문가 거부권: ${r}`));
    }
    if (result.board.requiredFixes.length > 0) {
      fbParts.push(...result.board.requiredFixes.slice(0, 6));
    }

    const revised = await runDraftPass(fbParts.join('\n- '));
    const scoreOf = (r) => r.board.avgScore - r.board.vetoCount * 2 - Math.max(0, r.board.aiSmell - 3) * 0.5;
    if (
      revised.passed ||
      (!result.check.ok && revised.check.ok) ||
      (revised.check.ok && scoreOf(revised) > scoreOf(result))
    ) {
      result = revised;
    }
  }

  return {
    strategy,
    aiData: result.aiData,
    check: result.check,
    panel: result.panel,
    board: result.board,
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
