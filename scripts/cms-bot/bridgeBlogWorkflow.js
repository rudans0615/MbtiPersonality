import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { injectBlogPost } from './blogAgent.js';
import { runContentTeam, updateExistingBlogPost } from './contentTeam.js';
import { getPlaybookPriorityTopic } from './selfEvolver.js';
import {
  pickBestTopicByGA4,
  getRemainingBridgeTopics,
  isDuplicateAgainstExisting,
  scoreExistingBlogPost,
} from './bridgeBlogTopics.js';
import { fetchGA4Summary } from './ga4Reporter.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const pendingDraftsPath = path.join(scriptDir, '.pending-blog-drafts.json');
const usedTopicsPath = path.join(scriptDir, '.used-bridge-topics.json');

function loadJson(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    console.warn(`Failed to read ${filePath}:`, e.message);
  }
  return fallback;
}

function saveJson(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.warn(`Failed to write ${filePath}:`, e.message);
  }
}

const pendingDrafts = loadJson(pendingDraftsPath, {});
const usedSlugs = loadJson(usedTopicsPath, []);

function getSupabase() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Supabase URL/Key가 설정되어 있지 않습니다.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function fetchSiteContext() {
  const supabase = getSupabase();
  const [{ data: posts, error: pErr }, { data: tests, error: tErr }] = await Promise.all([
    supabase.from('blog_posts').select('id, title, category, date, excerpt, content, tags').order('id', { ascending: false }),
    supabase.from('tests').select('id, title, href, is_available').eq('is_available', true),
  ]);
  if (pErr) throw pErr;
  if (tErr) throw tErr;

  const existingPosts = posts || [];
  const activeTests = tests || [];

  const validPaths = new Set(['/', '/test', '/type', '/compatibility', '/blog', '/teto-egen', '/drunk', '/about', '/contact']);
  for (const t of activeTests) {
    if (t.href) validPaths.add(t.href.toLowerCase());
    if (t.id) validPaths.add(`/${t.id}`.toLowerCase());
  }
  for (const p of existingPosts) {
    validPaths.add(`/blog/${p.id}`);
  }

  return { existingPosts, activeTests, validPaths };
}

function extractH2Headings(html) {
  return [...(html || '').matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)]
    .map((m) => m[1].replace(/<[^>]*>/g, '').trim())
    .filter(Boolean);
}

function inferRefreshBridgeLinks(post, activeTests = []) {
  const text = `${post?.title || ''} ${(post?.tags || []).join(' ')} ${String(post?.content || '').slice(0, 800)}`;
  const links = [];
  const push = (href, label) => {
    if (!links.some((l) => l.href.toLowerCase() === href.toLowerCase())) {
      links.push({ href, label });
    }
  };
  const codeMatches = text.match(/\b(INTJ|INTP|ENTJ|ENTP|INFJ|INFP|ENFJ|ENFP|ISTJ|ISFJ|ESTJ|ESFJ|ISTP|ISFP|ESTP|ESFP)\b/gi) || [];
  const uniqCodes = Array.from(new Set(codeMatches.map((c) => c.toUpperCase())));
  for (const c of uniqCodes.slice(0, 2)) {
    push(`/type/${c}`, `${c} 성격유형 백과`);
  }
  if (/테토|에겐/.test(text)) push('/teto-egen', '테토 vs 에겐 진단');
  if (/호구/.test(text)) push('/hogu', '연애 호구력 테스트');
  if (/도파민|무기력|릴스|쇼츠/.test(text)) push('/dopamine', '도파민 중독 테스트');
  if (/술|음주/.test(text)) push('/drunk', '나 술 취했나? 자가진단');
  if (/여행/.test(text)) push('/travelFriendCompatibility', '여행 메이트 궁합 테스트');
  if (/직장|번아웃|커리어|업무|이직|꼰대/.test(text)) push('/workLifeBalanceTest', '워라밸 성향 테스트');
  if (/구독|소비|가계부/.test(text)) push('/subscriptionSpenderQuiz', '구독 소비 유형 테스트');
  if (activeTests.length > 0 && /궁합|연애|커플/.test(text)) push('/compatibility', 'MBTI 16×16 궁합표');
  push('/test', '무료 64문항 MBTI 검사');
  push('/type', 'MBTI 16유형 백과');
  return links.slice(0, 3);
}

function buildManualTopicItem(manualTopic, activeTests) {
  const bridgeLinks = [];
  // 수동 주제에 /testId 가 포함되어 있거나 활성 테스트 제목/ID와 매칭되면 1순위 브릿지 링크로 자동 추가
  const pathMatch = manualTopic.match(/\/([a-zA-Z0-9-]{2,60})/);
  if (pathMatch) {
    const matchedTest = activeTests.find(
      (t) => t.id.toLowerCase() === pathMatch[1].toLowerCase() || (t.href || '').toLowerCase() === `/${pathMatch[1].toLowerCase()}`
    );
    if (matchedTest) {
      bridgeLinks.push({ href: matchedTest.href || `/${matchedTest.id}`, label: matchedTest.title });
    }
  }
  bridgeLinks.push(
    { href: '/test', label: '무료 64문항 MBTI 검사' },
    { href: '/compatibility', label: 'MBTI 16×16 궁합표' },
    { href: '/type', label: 'MBTI 16유형 백과' }
  );

  // 중복 href 제거
  const uniqueLinks = [];
  const seen = new Set();
  for (const l of bridgeLinks) {
    if (!seen.has(l.href)) {
      seen.add(l.href);
      uniqueLinks.push(l);
    }
  }

  return {
    slug: null,
    keyword: manualTopic,
    category: '심층분석',
    bridgeLinks: uniqueLinks,
  };
}

/**
 * 브릿지 칼럼 초안 생성 (Writer → Critic → 하드 품질 게이트) → 텔레그램 승인 카드 발송
 */
export async function generateBridgeBlogDraft(bot, openai, chatId, manualTopic = null, forcedTopicItem = null) {
  try {
    const { existingPosts, activeTests, validPaths } = await fetchSiteContext();

    let topicItem = forcedTopicItem;
    let ga4MatchedPage = null;
    if (!topicItem) {
      if (manualTopic) {
        const dup = isDuplicateAgainstExisting(manualTopic, existingPosts);
        if (dup.isDup) {
          await bot.sendMessage(
            chatId,
            `⚠️ 입력하신 주제가 기존 글과 너무 유사합니다(${Math.round(dup.ratio * 100)}%).\n기존 글: "${dup.matchedTitle}"\n\n다른 구체적 키워드로 다시 요청해 주세요.`
          );
          return;
        }
        topicItem = buildManualTopicItem(manualTopic, activeTests);
      } else {
        const pbTopic = getPlaybookPriorityTopic(existingPosts, usedSlugs, validPaths);
        if (pbTopic) {
          topicItem = pbTopic;
          ga4MatchedPage = '자가 진화 플레이북 우선 주제';
        } else {
          const ga4Data = await fetchGA4Summary(14).catch(() => null);
          const picked = pickBestTopicByGA4(existingPosts, usedSlugs, ga4Data?.topPages || []);
          topicItem = picked.topic;
          ga4MatchedPage = picked.matchedPage;
          if (!topicItem) {
            await bot.sendMessage(
              chatId,
              `✅ 준비된 36개 브릿지 칼럼 큐가 모두 발행되었습니다! /newblog [새 주제]로 직접 요청하거나 큐를 추가해 주세요.`
            );
            return;
          }
        }
      }
    }

    await bot.sendMessage(
      chatId,
      `✍️ [Content × Viral Team v4 작성 중] (전략가 → 수석 칼럼니스트 → 3인 독립 전문가 검수위원회 → 데스크 교정 · 승인 전 비공개)\n\n` +
        `🎯 선정 주제: ${topicItem.keyword}${
          ga4MatchedPage ? `\n📈 선정 근거: 최근 14일 GA4 인기 페이지(${ga4MatchedPage}) 기반 우선 선정` : ''
        }\n🔗 연결 대상: ${(topicItem.bridgeLinks || []).map((l) => l.href).join(', ')}`
    );

    const teamResult = await runContentTeam(openai, {
      mode: 'new',
      topicItem,
      existingPosts,
      validPaths,
    });
    const { aiData, check, panel, board, modelsUsed, strategy } = teamResult;

    const draftId = crypto.randomBytes(4).toString('hex');
    pendingDrafts[draftId] = {
      draftId,
      mode: 'new',
      createdAt: new Date().toISOString(),
      topicItem,
      aiData,
      check,
      panel,
      modelUsed: `${modelsUsed.writer || '-'} + ${modelsUsed.editor || '-'}`,
      status: 'pending',
    };
    saveJson(pendingDraftsPath, pendingDrafts);

    const h2List = extractH2Headings(aiData.content)
      .map((h, i) => `  ${i + 1}. ${h}`)
      .join('\n');

    const boardLine = board
      ? `🎓 전문가 위원회: ${board.summaryLine} · ${board.passed ? '전원 통과' : `보완(${board.vetoCount}건)`}`
      : `👥 패널: 깊이 ${panel.depth} · 자연스러움 ${panel.natural} · 공유성 ${panel.shareWorthiness} · AI티 ${panel.aiSmell}`;
    const expertNotes = board
      ? [board.experts?.psych?.comment, board.experts?.seo?.comment].filter(Boolean).join(' / ')
      : panel.verdictReason;
    const qualitySummary = check.ok
      ? `✅ 품질 게이트 통과 (${check.charCount.toLocaleString()}자 · H2 ${check.h2Count}개 · 비교표 · FAQ · 유효 브릿지 ${check.bridgeLinks.length}개)`
      : `⛔ 품질 게이트 미달 — 발행 차단됨:\n  • ${check.issues.join('\n  • ')}`;

    const cardText = [
      `📝 [Content Team v4 신규 칼럼 승인 대기]`,
      ``,
      `📌 제목: ${aiData.title}`,
      `📂 카테고리: ${aiData.category || '심층분석'} | 🤖 모델: ${modelsUsed.writer || '-'} + ${modelsUsed.editor || '-'}`,
      `🏷️ 태그: ${(aiData.tags || []).map((t) => `#${t}`).join(' ')}`,
      `📊 검수: ${qualitySummary}`,
      boardLine,
      expertNotes ? `💬 위원회 코멘트: ${expertNotes}` : '',
      strategy?.viralShareTrigger ? `🚀 공유 트리거: ${strategy.viralShareTrigger}` : '',
      ``,
      `💡 요약:`,
      `${aiData.excerpt || ''}`,
      ``,
      `📑 소제목 목차:`,
      h2List || '  (목차 없음)',
      ``,
      check.ok
        ? `아래 버튼을 눌러야 실제 사이트(Supabase)에 발행됩니다.`
        : `품질 기준 미달로 발행 버튼이 잠겼습니다. [🔄 다시 작성] 또는 [❌ 폐기]를 선택해 주세요.`,
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const keyboard = check.ok
      ? [
          [{ text: '✅ 블로그 발행 + 스레드 홍보글 생성', callback_data: `blog_approve_${draftId}` }],
          [
            { text: '📄 본문 미리보기', callback_data: `blog_preview_${draftId}` },
            { text: '🔄 다시 작성', callback_data: `blog_regen_${draftId}` },
          ],
          [{ text: '❌ 폐기 (발행 안 함)', callback_data: `blog_reject_${draftId}` }],
        ]
      : [
          [
            { text: '📄 본문 미리보기', callback_data: `blog_preview_${draftId}` },
            { text: '🔄 다시 작성', callback_data: `blog_regen_${draftId}` },
          ],
          [{ text: '❌ 폐기 (발행 안 함)', callback_data: `blog_reject_${draftId}` }],
        ];

    await bot.sendMessage(chatId, cardText, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } catch (error) {
    console.error('generateBridgeBlogDraft error:', error);
    await bot.sendMessage(chatId, `❌ 브릿지 칼럼 초안 생성 실패: ${error.message}`);
  }
}

/**
 * 기존 저점수/구버전 칼럼을 Content × Viral Team v3로 제자리(in-place) 리프레시 초안 생성
 */
export async function generateRefreshBlogDraft(bot, openai, chatId, targetId = null) {
  try {
    const { existingPosts, activeTests, validPaths } = await fetchSiteContext();
    let targetPost = null;
    if (targetId != null && Number.isInteger(Number(targetId))) {
      targetPost = existingPosts.find((p) => Number(p.id) === Number(targetId));
      if (!targetPost) {
        await bot.sendMessage(chatId, `⚠️ #${targetId} 번 칼럼을 찾을 수 없습니다.`);
        return;
      }
    } else {
      const scored = existingPosts
        .map((p) => scoreExistingBlogPost(p, validPaths))
        .sort((a, b) => a.score - b.score || a.id - b.id);
      const lowest = scored.find((s) => s.grade !== 'A');
      if (!lowest) {
        await bot.sendMessage(chatId, '🎉 모든 발행 칼럼이 A등급입니다! 지금 리프레시가 필요한 글이 없습니다.');
        return;
      }
      targetPost = existingPosts.find((p) => p.id === lowest.id);
    }

    const beforeScore = scoreExistingBlogPost(targetPost, validPaths);
    const topicItem = {
      slug: null,
      keyword: targetPost.title,
      category: targetPost.category || '심층분석',
      bridgeLinks: inferRefreshBridgeLinks(targetPost, activeTests),
    };

    await bot.sendMessage(
      chatId,
      `♻️ [기존 칼럼 리프레시 v4 작성 중] #${targetPost.id} (${beforeScore.grade}등급 · ${beforeScore.score}점)\n\n` +
        `📌 대상: ${targetPost.title}\n` +
        `⚠️ 기존 이슈: ${beforeScore.issues.join(', ') || '품질 상향'}\n` +
        `🔗 연결 대상: ${topicItem.bridgeLinks.map((l) => l.href).join(', ')}`
    );

    const { aiData, check, panel, board, modelsUsed, strategy } = await runContentTeam(openai, {
      mode: 'refresh',
      topicItem,
      targetPost,
      existingPosts,
      validPaths,
    });

    const draftId = crypto.randomBytes(4).toString('hex');
    pendingDrafts[draftId] = {
      draftId,
      mode: 'refresh',
      targetPostId: targetPost.id,
      createdAt: new Date().toISOString(),
      topicItem,
      aiData,
      check,
      panel,
      modelUsed: `${modelsUsed.writer || '-'} + ${modelsUsed.editor || '-'}`,
      status: 'pending',
    };
    saveJson(pendingDraftsPath, pendingDrafts);

    const h2List = extractH2Headings(aiData.content)
      .map((h, i) => `  ${i + 1}. ${h}`)
      .join('\n');

    const refreshBoardLine = board
      ? `🎓 전문가 위원회: ${board.summaryLine} · ${board.passed ? '전원 통과' : `보완(${board.vetoCount}건)`}`
      : `👥 패널: 깊이 ${panel.depth} · 자연스러움 ${panel.natural} · 공유성 ${panel.shareWorthiness} · AI티 ${panel.aiSmell}`;

    const cardText = [
      `♻️ [기존 칼럼 #${targetPost.id} v4 리프레시 승인 대기]`,
      ``,
      `• 기존: ${beforeScore.grade}등급(${beforeScore.score}점 · ${beforeScore.charCount}자) → 신규: ${check.charCount.toLocaleString()}자 · H2 ${check.h2Count}개 · 브릿지 ${check.bridgeLinks.length}개`,
      `📌 새 제목: ${aiData.title}`,
      refreshBoardLine,
      panel.verdictReason ? `💬 총평: ${panel.verdictReason}` : '',
      strategy?.viralShareTrigger ? `🚀 공유 트리거: ${strategy.viralShareTrigger}` : '',
      ``,
      `📑 새 목차:\n${h2List || '  (목차 없음)'}`,
      ``,
      check.ok
        ? `승인 시 URL(/blog/${targetPost.id})을 유지한 채 본문만 교체되고 스레드 재확산 초안이 생성됩니다.`
        : `⛔ 품질 기준 미달:\n  • ${check.issues.join('\n  • ')}`,
    ]
      .filter(Boolean)
      .join('\n');

    const keyboard = check.ok
      ? [
          [{ text: '✅ 기존 글 업데이트 + 스레드 재확산', callback_data: `blog_refresh_${draftId}` }],
          [
            { text: '📄 본문 미리보기', callback_data: `blog_preview_${draftId}` },
            { text: '🔄 다시 작성', callback_data: `blog_regen_${draftId}` },
          ],
          [{ text: '❌ 취소', callback_data: `blog_reject_${draftId}` }],
        ]
      : [
          [
            { text: '📄 본문 미리보기', callback_data: `blog_preview_${draftId}` },
            { text: '🔄 다시 작성', callback_data: `blog_regen_${draftId}` },
          ],
          [{ text: '❌ 취소', callback_data: `blog_reject_${draftId}` }],
        ];

    await bot.sendMessage(chatId, cardText, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } catch (error) {
    console.error('generateRefreshBlogDraft error:', error);
    await bot.sendMessage(chatId, `❌ 리프레시 초안 생성 실패: ${error.message}`);
  }
}

/**
 * /blogaudit 전체 발행 글 A/B/C 품질 진단 리포트
 */
export async function sendBlogAuditReport(bot, chatId) {
  try {
    const { existingPosts, validPaths } = await fetchSiteContext();
    const scored = existingPosts
      .map((p) => scoreExistingBlogPost(p, validPaths))
      .sort((a, b) => a.score - b.score || a.id - b.id);
    const counts = { A: 0, B: 0, C: 0 };
    for (const s of scored) counts[s.grade]++;
    const top5 = scored
      .slice(0, 5)
      .map((s) => `  • #${s.id} [${s.grade}·${s.score}점] ${s.title.slice(0, 28)} (${s.issues[0] || '양호'})`)
      .join('\n');

    await bot.sendMessage(
      chatId,
      `📊 [블로그 품질 진단 리포트 — 총 ${scored.length}편]\n\n` +
        `• A등급(80+): ${counts.A}편\n• B등급(55~79): ${counts.B}편\n• C등급(55 미만): ${counts.C}편\n\n` +
        `♻️ 다음 리프레시 우선 대상 TOP 5:\n${top5}\n\n` +
        `지금 리프레시 초안을 받으려면 /refreshblog 또는 /refreshblog [글ID] 를 입력하세요.`
    );
  } catch (err) {
    await bot.sendMessage(chatId, `❌ 블로그 진단 실패: ${err.message}`);
  }
}

/**
 * 텔레그램 인라인 버튼 콜백 처리 (blog_approve_ / blog_preview_ / blog_regen_ / blog_reject_)
 */
export async function handleBridgeBlogCallback(bot, openai, query) {
  const data = query.data || '';
  if (!data.startsWith('blog_')) return false;

  const chatId = query.message.chat.id;
  const msgId = query.message.message_id;
  const parts = data.split('_');
  const action = parts[1];
  const draftId = parts[2];
  const draft = pendingDrafts[draftId];

  await bot.answerCallbackQuery(query.id).catch(() => {});

  if (!draft) {
    await bot.sendMessage(chatId, '⚠️ 해당 초안이 만료되었거나 이미 처리되었습니다.');
    return true;
  }

  if (action === 'preview') {
    const plain = (draft.aiData.content || '')
      .replace(/<\/(h2|h3|p|li|tr)>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const chunk = plain.slice(0, 3500);
    await bot.sendMessage(
      chatId,
      `📄 [본문 미리보기 — ${draft.aiData.title}]\n\n${chunk}${plain.length > 3500 ? '\n...(이하 생략)' : ''}`
    );
    return true;
  }

  if (action === 'reject') {
    if (draft.topicItem?.slug && !usedSlugs.includes(draft.topicItem.slug)) {
      usedSlugs.push(draft.topicItem.slug);
      saveJson(usedTopicsPath, usedSlugs);
    }
    delete pendingDrafts[draftId];
    saveJson(pendingDraftsPath, pendingDrafts);
    await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: msgId }).catch(() => {});
    await bot.sendMessage(chatId, `🗑️ 초안 "${draft.aiData.title}"을(를) 폐기했습니다. (DB에 발행되지 않음)`);
    return true;
  }

  if (action === 'regen') {
    const prevTopic = draft.topicItem;
    const prevMode = draft.mode;
    const prevTargetId = draft.targetPostId;
    delete pendingDrafts[draftId];
    saveJson(pendingDraftsPath, pendingDrafts);
    await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: msgId }).catch(() => {});
    if (prevMode === 'refresh' && prevTargetId != null) {
      await generateRefreshBlogDraft(bot, openai, chatId, prevTargetId);
    } else {
      await generateBridgeBlogDraft(bot, openai, chatId, null, prevTopic);
    }
    return true;
  }

  if (action === 'refresh') {
    if (draft.status === 'publishing' || draft.status === 'published') {
      await bot.sendMessage(chatId, 'ℹ️ 이미 업데이트 처리 중이거나 완료된 초안입니다.');
      return true;
    }
    if (!draft.check?.ok) {
      await bot.sendMessage(chatId, '⛔ 품질 게이트 미달 초안은 업데이트할 수 없습니다. 다시 작성해 주세요.');
      return true;
    }
    draft.status = 'publishing';
    saveJson(pendingDraftsPath, pendingDrafts);
    try {
      const updatedId = await updateExistingBlogPost(draft.targetPostId, draft.aiData);
      draft.status = 'published';
      delete pendingDrafts[draftId];
      saveJson(pendingDraftsPath, pendingDrafts);
      await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: msgId }).catch(() => {});
      await bot.sendMessage(
        chatId,
        `♻️ [기존 칼럼 #${updatedId} 리프레시 완료!]\n\n📌 제목: ${draft.aiData.title}\n🔗 링크: https://mbtifinder.com/blog/${updatedId}\n(최대 5분 내 반영)\n\n이어서 Growth Team이 스레드 재확산 캠페인을 기획합니다...`
      );
      const { sendGrowthPackage } = await import('./growthTeam.js');
      await sendGrowthPackage(bot, openai, chatId, `/blog/${updatedId}`, { sourceLabel: '기존 칼럼 고품질 리프레시' });
    } catch (err) {
      draft.status = 'pending';
      saveJson(pendingDraftsPath, pendingDrafts);
      console.error('Refresh publish error:', err);
      await bot.sendMessage(chatId, `❌ 업데이트 중 오류 발생: ${err.message}`);
    }
    return true;
  }

  if (action === 'approve') {
    if (draft.status === 'publishing' || draft.status === 'published') {
      await bot.sendMessage(chatId, 'ℹ️ 이미 발행 처리 중이거나 완료된 초안입니다.');
      return true;
    }

    if (!draft.check?.ok) {
      await bot.sendMessage(chatId, '⛔ 품질 게이트 미달 초안은 발행할 수 없습니다. 다시 작성해 주세요.');
      return true;
    }

    // 중복 클릭 레이스 컨디션 차단 락
    draft.status = 'publishing';
    saveJson(pendingDraftsPath, pendingDrafts);

    try {
      const { existingPosts } = await fetchSiteContext();
      const dup = isDuplicateAgainstExisting(draft.aiData.title, existingPosts);
      if (dup.isDup) {
        draft.status = 'pending';
        saveJson(pendingDraftsPath, pendingDrafts);
        await bot.sendMessage(
          chatId,
          `⚠️ 발행 중단: 기존 글 "${dup.matchedTitle}"과 중복됩니다. 재생성 또는 폐기해 주세요.`
        );
        return true;
      }

      const newId = await injectBlogPost(draft.aiData);
      draft.status = 'published';
      if (draft.topicItem?.slug && !usedSlugs.includes(draft.topicItem.slug)) {
        usedSlugs.push(draft.topicItem.slug);
        saveJson(usedTopicsPath, usedSlugs);
      }
      delete pendingDrafts[draftId];
      saveJson(pendingDraftsPath, pendingDrafts);

      await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: msgId }).catch(() => {});
      await bot.sendMessage(
        chatId,
        `🎉 [브릿지 칼럼 발행 완료!]\n\n📌 제목: ${draft.aiData.title}\n🔗 링크: https://mbtifinder.com/blog/${newId}\n(목록 최대 5분, 사이트맵 최대 1시간 내 자동 반영)\n\n이어서 Growth Team이 스레드 캠페인을 기획합니다...`
      );

      const { sendGrowthPackage } = await import('./growthTeam.js');
      await sendGrowthPackage(bot, openai, chatId, `/blog/${newId}`, { sourceLabel: '신규 칼럼 발행' });
    } catch (err) {
      draft.status = 'pending';
      saveJson(pendingDraftsPath, pendingDrafts);
      console.error('Approve publish error:', err);
      await bot.sendMessage(chatId, `❌ 발행 중 오류 발생: ${err.message}`);
    }
    return true;
  }

  return false;
}

/**
 * /blogqueue 현황 조회
 */
export async function sendBlogQueueStatus(bot, chatId) {
  try {
    const { existingPosts } = await fetchSiteContext();
    const remaining = getRemainingBridgeTopics(existingPosts, usedSlugs);
    const preview = remaining
      .slice(0, 6)
      .map((t, i) => `${i + 1}. [${t.category}] ${t.keyword}`)
      .join('\n');

    await bot.sendMessage(
      chatId,
      `📚 [브릿지 칼럼 대기 큐 현황]\n\n• 현재 발행된 글: ${existingPosts.length}편\n• 남은 고유 주제 큐: ${remaining.length}개\n• 자동 초안 스케줄: 주 3회 고품질 (화·목 신규 / 토 리프레시, 오전 10:00 KST)\n\n다음 예정 주제 TOP 6:\n${preview || '(남은 주제 없음)'}\n\n지금 바로 신규 초안은 /newblog, 기존 글 진단은 /blogaudit, 리프레시는 /refreshblog 를 입력하세요.`
    );
  } catch (err) {
    await bot.sendMessage(chatId, `❌ 큐 조회 실패: ${err.message}`);
  }
}

/**
 * P1-7 주 3회 고품질 승인형 스케줄러:
 * - 매주 화요일(2) · 목요일(4) 오전 10:00 KST: 신규 고품질 브릿지 칼럼 초안
 * - 매주 토요일(6) 오전 10:00 KST: 최저 점수 기존 칼럼 리프레시 초안 (B/C등급 존재 시)
 */
export function scheduleTwiceWeeklyBridgeBlog(bot, openai) {
  const NEW_DAYS = new Set([2, 4]);
  const REFRESH_DAY = 6;
  const TARGET_HOUR_KST = 10;
  let lastTriggeredDateKey = null;

  function getKstNow() {
    const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return {
      day: kst.getUTCDay(),
      hour: kst.getUTCHours(),
      minute: kst.getUTCMinutes(),
      dateKey: `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}-${String(
        kst.getUTCDate()
      ).padStart(2, '0')}`,
    };
  }

  console.log('📅 콘텐츠×바이럴 승인형 스케줄러 가동 완료 (주 3회: 화·목 신규 / 토 리프레시, 오전 10:00 KST)');

  setInterval(() => {
    const adminChatId = process.env.ADMIN_CHAT_ID;
    if (!adminChatId) return;

    const now = getKstNow();
    if (now.hour === TARGET_HOUR_KST && now.minute === 0 && lastTriggeredDateKey !== now.dateKey) {
      if (NEW_DAYS.has(now.day)) {
        lastTriggeredDateKey = now.dateKey;
        console.log(`⏰ [KST ${now.dateKey} 10:00] 신규 고품질 칼럼 초안 자동 배달 시작`);
        generateBridgeBlogDraft(bot, openai, adminChatId, null);
      } else if (now.day === REFRESH_DAY) {
        lastTriggeredDateKey = now.dateKey;
        console.log(`⏰ [KST ${now.dateKey} 10:00] 토요일 기존 칼럼 리프레시 초안 자동 배달 시작`);
        generateRefreshBlogDraft(bot, openai, adminChatId, null);
      }
    }
  }, 30 * 1000);
}
