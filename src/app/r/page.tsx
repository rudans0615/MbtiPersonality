import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, Heart, Lock, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { mbtiTypes } from '@/lib/customTests/mbtiTypes';
import { isValidMbtiCode, type MBTICode } from '@/lib/customTests/mbtiCompatibility';
import {
  MBTI_VIRAL_ONELINERS,
  buildMbtiOgUrl,
  countBorderlineAxes,
  getMbtiCharacterSrc,
  getMbtiGroupTheme,
  getMbtiShortTitle,
  parseBreakdownFromParams,
  sanitizeNickname,
  serializeBreakdownToP,
} from '@/lib/customTests/mbtiViralMeta';
import { tetoEgenTypes, getCompatibilityDescription } from '@/lib/customTests/tetoEgenTypes';
import {
  TETO_EGEN_VIRAL_META,
  buildResultStoryOgUrl,
  clampTetoPercent,
  getGenericTestTheme,
} from '@/lib/customTests/viralShareMeta';
import { getTestById, getResultTypes } from '@/lib/queries';
import { SharedLandingTracker } from './SharedLandingTracker';

export const dynamic = 'force-dynamic';

type SharedResultPageProps = {
  searchParams: Promise<{ c?: string; p?: string; n?: string; t?: string; code?: string }>;
};

export async function generateMetadata({ searchParams }: SharedResultPageProps): Promise<Metadata> {
  const { c, p, n, t, code } = await searchParams;
  const testId = (t || '').trim();
  const nick = sanitizeNickname(n);

  // Branch 1: 테토 vs 에겐 개인 결과 공유
  if (testId === 'teto-egen' && code && Object.prototype.hasOwnProperty.call(tetoEgenTypes, code)) {
    const typeData = tetoEgenTypes[code];
    const meta = TETO_EGEN_VIRAL_META[code] || TETO_EGEN_VIRAL_META.EGEN_F;
    const tetoPct = clampTetoPercent(p, typeData.percentage.teto);
    const egenPct = 100 - tetoPct;
    const ogUrl = buildResultStoryOgUrl({
      testId: 'teto-egen',
      testTitle: '테토 vs 에겐 성향 진단',
      resultTitle: typeData.title,
      subtitle: meta.oneLiner,
      nickname: nick,
      tetoPct,
      traits: typeData.characteristics.slice(0, 3),
      accent: meta.accent,
      bg: meta.pastelBg,
      layoutType: 'share',
    });
    const title = nick
      ? `${nick}님의 테토·에겐 결과: ${typeData.title} (테토 ${tetoPct}%)`
      : `테토·에겐 결과: ${typeData.title} (테토 ${tetoPct}%)`;
    const description = `테토 ${tetoPct}% · 에겐 ${egenPct}% · ${meta.oneLiner}`;
    return {
      title,
      description,
      robots: { index: false, follow: true },
      openGraph: {
        title: `${title} | MBTI Finder`,
        description,
        type: 'website',
        images: [{ url: ogUrl, width: 1200, height: 630, alt: title }],
      },
      twitter: {
        card: 'summary_large_image',
        title: `${title} | MBTI Finder`,
        description,
        images: [ogUrl],
      },
    };
  }

  // Branch 2: DB 기반 모든 테스트 개인 결과 공유 (hogu, dopamine, sbti 등)
  if (testId && code) {
    const [testInfo, resultsMap] = await Promise.all([
      getTestById(testId).catch(() => null),
      getResultTypes(testId).catch(() => ({} as Record<string, any>)),
    ]);
    const result = resultsMap[code];
    if (testInfo?.is_available && result) {
      const theme = getGenericTestTheme(testId);
      const subtitle = result.subtitle || (result.description || '').slice(0, 48);
      const ogUrl = buildResultStoryOgUrl({
        testId,
        testTitle: testInfo.title,
        resultTitle: result.title,
        subtitle,
        nickname: nick,
        traits: (result.characteristics || []).slice(0, 3),
        accent: theme.accent,
        bg: theme.pastelBg,
        layoutType: 'share',
      });
      const title = nick
        ? `${nick}님의 ${testInfo.title} 결과: ${result.title}`
        : `${testInfo.title} 결과: ${result.title}`;
      const description = `${subtitle} · 나도 해보고 친구랑 결과 비교해보세요.`;
      return {
        title,
        description,
        robots: { index: false, follow: true },
        openGraph: {
          title: `${title} | MBTI Finder`,
          description,
          type: 'website',
          images: [{ url: ogUrl, width: 1200, height: 630, alt: title }],
        },
        twitter: {
          card: 'summary_large_image',
          title: `${title} | MBTI Finder`,
          description,
          images: [ogUrl],
        },
      };
    }
  }

  // Branch 3: 기존 MBTI 개인 결과 공유 (100% 유지)
  const upper = (c || '').toUpperCase();
  if (!isValidMbtiCode(upper)) {
    return {
      title: '심리테스트 결과 공유',
      robots: { index: false, follow: true },
    };
  }

  const breakdown = parseBreakdownFromParams(upper, p);
  const pNormalized = serializeBreakdownToP(breakdown, upper);
  const shortTitle = getMbtiShortTitle(upper);
  const oneLiner = MBTI_VIRAL_ONELINERS[upper as MBTICode];
  const ogUrl = buildMbtiOgUrl({
    code: upper,
    p: pNormalized,
    nickname: nick,
    layoutType: 'share',
  });

  const title = nick
    ? `${nick}님의 MBTI 결과: ${upper} (${shortTitle})`
    : `MBTI 결과: ${upper} (${shortTitle})`;
  const description = `${oneLiner} · 64문항 무료 검사하고 2인 궁합 점수를 바로 확인해보세요.`;

  return {
    title,
    description,
    robots: { index: false, follow: true },
    openGraph: {
      title: `${title} | MBTI Finder`,
      description,
      type: 'website',
      images: [{ url: ogUrl, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | MBTI Finder`,
      description,
      images: [ogUrl],
    },
  };
}

export default async function SharedResultPage({ searchParams }: SharedResultPageProps) {
  const { c, p, n, t, code: rawTestCode } = await searchParams;
  const testId = (t || '').trim();
  const nick = sanitizeNickname(n);

  // Branch 1: 테토 vs 에겐 친구 도전 랜딩
  if (testId === 'teto-egen') {
    if (!rawTestCode || !Object.prototype.hasOwnProperty.call(tetoEgenTypes, rawTestCode)) {
      redirect('/teto-egen');
    }
    const typeData = tetoEgenTypes[rawTestCode];
    const meta = TETO_EGEN_VIRAL_META[rawTestCode] || TETO_EGEN_VIRAL_META.EGEN_F;
    const tetoPct = clampTetoPercent(p, typeData.percentage.teto);
    const egenPct = 100 - tetoPct;
    const bestPartner = tetoEgenTypes[meta.bestCode];
    const whoLabel = nick || typeData.title;
    const ctaHref = nick
      ? `/teto-egen?from=${encodeURIComponent(rawTestCode)}&name=${encodeURIComponent(nick)}`
      : `/teto-egen?from=${encodeURIComponent(rawTestCode)}`;

    return (
      <section className="min-h-screen bg-neutral-50 pt-24 pb-16 px-4">
        <SharedLandingTracker
          testId="teto-egen"
          code={rawTestCode}
          hasNickname={Boolean(nick)}
          borderlineCount={Math.abs(tetoPct - egenPct) <= 16 ? 1 : 0}
        />

        <div className="max-w-lg mx-auto space-y-5">
          <div
            className="rounded-2xl px-4 py-3 text-center text-sm font-bold shadow-sm border border-white/80"
            style={{ backgroundColor: meta.pastelBg, color: meta.badgeText }}
          >
            {nick ? `${nick}님의 테토·에겐 결과가 도착했어요` : '친구의 테토·에겐 결과가 도착했어요'}
          </div>

          <div className="bg-white rounded-[2rem] border border-neutral-200/80 shadow-md p-6 sm:p-8 text-center">
            <div className="text-6xl mb-4">{typeData.emoji}</div>
            <h1 className="text-3xl sm:text-4xl font-black text-neutral-900 tracking-tight mb-2">
              {typeData.title}
            </h1>
            <p
              className="inline-block text-sm sm:text-base font-bold px-4 py-2 rounded-2xl mb-6 break-keep"
              style={{ backgroundColor: meta.pastelBg, color: '#1F2937' }}
            >
              “{meta.oneLiner}”
            </p>

            {/* 듀얼 테토-에겐 바 */}
            <div className="bg-neutral-50 rounded-2xl p-4 sm:p-5 border border-neutral-100 mb-5">
              <div className="h-5 rounded-full overflow-hidden flex bg-neutral-200/80 mb-2.5">
                <div className="bg-blue-600 h-full" style={{ width: `${tetoPct}%` }} />
                <div className="bg-pink-500 h-full" style={{ width: `${egenPct}%` }} />
              </div>
              <div className="flex justify-between text-sm font-extrabold">
                <span className="text-blue-600">💪 테토 {tetoPct}%</span>
                <span className="text-pink-600">🌸 에겐 {egenPct}%</span>
              </div>
            </div>

            <div className="flex flex-wrap justify-center gap-2">
              {typeData.characteristics.slice(0, 3).map((trait) => (
                <span
                  key={trait}
                  className="text-xs font-bold px-3 py-1.5 rounded-full"
                  style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                >
                  #{trait}
                </span>
              ))}
            </div>
          </div>

          <div className="bg-gradient-to-br from-rose-50 via-pink-50 to-indigo-50 rounded-[2rem] border-2 border-pink-200/80 p-6 text-center shadow-sm">
            <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-600 mb-2">
              <Heart size={14} className="fill-rose-500 text-rose-500" />
              2인 테토·에겐 케미 비교
            </div>
            <h2 className="text-xl font-extrabold text-neutral-900 mb-2">
              {whoLabel}님과 나는 몇 % 맞을까?
            </h2>
            {bestPartner && (
              <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed mb-4 break-keep">
                {typeData.title}의 찰떡 궁합은 <strong>{bestPartner.emoji} {bestPartner.title}</strong>!{' '}
                {getCompatibilityDescription(rawTestCode, meta.bestCode)}
              </p>
            )}
            <div className="inline-flex items-center gap-2 bg-white/90 border border-pink-200 rounded-2xl px-6 py-3 mb-5 shadow-sm">
              <Lock size={18} className="text-pink-500" />
              <span className="text-2xl font-black text-neutral-800 tracking-wider select-none blur-[2px]">
                88%
              </span>
              <span className="text-sm font-bold text-pink-600">??%</span>
            </div>

            <Link href={ctaHref} className="block">
              <Button className="w-full h-14 rounded-2xl bg-neutral-900 hover:bg-neutral-800 text-white text-base font-extrabold shadow-lg flex items-center justify-center gap-2">
                <Sparkles size={18} className="text-pink-300" />
                나도 진단하고 케미 확인하기
                <ArrowRight size={18} />
              </Button>
            </Link>
          </div>
        </div>
      </section>
    );
  }

  // Branch 2: DB 기반 모든 테스트 친구 도전 랜딩 (hogu, dopamine, sbti 등)
  if (testId) {
    const [testInfo, resultsMap] = await Promise.all([
      getTestById(testId).catch(() => null),
      getResultTypes(testId).catch(() => ({} as Record<string, any>)),
    ]);
    const result = rawTestCode ? resultsMap[rawTestCode] : null;
    if (!testInfo?.is_available || !result) {
      redirect(testInfo?.is_available ? `/${testId}` : '/');
    }
    const theme = getGenericTestTheme(testId);
    const whoLabel = nick || '친구';
    const ctaHref = `/${testId}?from=${encodeURIComponent(rawTestCode || '')}`;

    return (
      <section className="min-h-screen bg-neutral-50 pt-24 pb-16 px-4">
        <SharedLandingTracker
          testId={testId}
          code={rawTestCode || 'unknown'}
          hasNickname={Boolean(nick)}
          borderlineCount={0}
        />

        <div className="max-w-lg mx-auto space-y-5">
          <div
            className="rounded-2xl px-4 py-3 text-center text-sm font-bold shadow-sm border border-white/80"
            style={{ backgroundColor: theme.pastelBg, color: theme.badgeText }}
          >
            {nick ? `${nick}님의 ${testInfo.title} 결과가 도착했어요` : `친구의 ${testInfo.title} 결과가 도착했어요`}
          </div>

          <div className="bg-white rounded-[2rem] border border-neutral-200/80 shadow-md p-6 sm:p-8 text-center">
            <div className="text-6xl mb-4">{result.emoji || '✨'}</div>
            <p className="text-xs font-extrabold uppercase tracking-wider mb-1" style={{ color: theme.accent }}>
              {testInfo.title}
            </p>
            <h1 className="text-3xl sm:text-4xl font-black text-neutral-900 tracking-tight mb-2">
              {result.title}
            </h1>
            {result.subtitle && (
              <p
                className="inline-block text-sm sm:text-base font-bold px-4 py-2 rounded-2xl mb-4 break-keep"
                style={{ backgroundColor: theme.pastelBg, color: '#1F2937' }}
              >
                “{result.subtitle}”
              </p>
            )}
            <p className="text-sm text-neutral-600 leading-relaxed mb-5 break-keep">
              {(result.description || '').slice(0, 140)}
              {(result.description || '').length > 140 ? '…' : ''}
            </p>

            {(result.characteristics || []).length > 0 && (
              <div className="flex flex-wrap justify-center gap-2">
                {result.characteristics.slice(0, 3).map((trait: string) => (
                  <span
                    key={trait}
                    className="text-xs font-bold px-3 py-1.5 rounded-full"
                    style={{ backgroundColor: theme.badgeBg, color: theme.badgeText }}
                  >
                    #{trait}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="bg-gradient-to-br from-rose-50 via-pink-50 to-indigo-50 rounded-[2rem] border-2 border-pink-200/80 p-6 text-center shadow-sm">
            <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-600 mb-2">
              <Sparkles size={14} className="text-rose-500" />
              친구 결과 비교 도전
            </div>
            <h2 className="text-xl font-extrabold text-neutral-900 mb-3">
              {whoLabel}님과 나는 같을까 다를까?
            </h2>
            <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed mb-5 break-keep">
              1분 만에 <strong>{testInfo.title}</strong>를 마치고 내 {theme.challengeVerb} 결과를 바로 확인해보세요.
            </p>
            <Link href={ctaHref} className="block">
              <Button className="w-full h-14 rounded-2xl bg-neutral-900 hover:bg-neutral-800 text-white text-base font-extrabold shadow-lg flex items-center justify-center gap-2">
                <Sparkles size={18} className="text-pink-300" />
                나도 {testInfo.title} 해보기
                <ArrowRight size={18} />
              </Button>
            </Link>
          </div>
        </div>
      </section>
    );
  }

  // Branch 3: 기존 MBTI 개인 결과 공유 (100% 유지)
  const upper = (c || '').toUpperCase();
  if (!isValidMbtiCode(upper)) {
    redirect('/test');
  }

  const code = upper as MBTICode;
  const typeData = mbtiTypes[code];
  const breakdown = parseBreakdownFromParams(code, p);
  const borderlineCount = countBorderlineAxes(breakdown);
  const theme = getMbtiGroupTheme(code);
  const oneLiner = MBTI_VIRAL_ONELINERS[code];

  const testParams = new URLSearchParams({ from: code });
  if (nick) testParams.set('name', nick);
  const testHref = `/test?${testParams.toString()}`;
  const whoLabel = nick || code;

  return (
    <section className="min-h-screen bg-neutral-50 pt-24 pb-16 px-4">
      <SharedLandingTracker
        testId="mbti"
        code={code}
        hasNickname={Boolean(nick)}
        borderlineCount={borderlineCount}
      />

      <div className="max-w-lg mx-auto space-y-5">
        {/* 상단 초대 바 */}
        <div
          className="rounded-2xl px-4 py-3 text-center text-sm font-bold shadow-sm border border-white/80"
          style={{ backgroundColor: theme.pastelBg, color: theme.badgeText }}
        >
          {nick ? `${nick}님의 MBTI 결과가 도착했어요` : '친구의 MBTI 결과가 도착했어요'}
        </div>

        {/* 히어로 결과 카드 */}
        <div className="bg-white rounded-[2rem] border border-neutral-200/80 shadow-md p-6 sm:p-8 text-center">
          <div className="flex items-center justify-center gap-2 mb-5">
            <span
              className="text-xs font-extrabold px-3 py-1 rounded-full"
              style={{ backgroundColor: theme.badgeBg, color: theme.badgeText }}
            >
              {theme.label}
            </span>
            {borderlineCount >= 2 && (
              <span className="text-xs font-extrabold px-3 py-1 rounded-full bg-amber-100 text-amber-800">
                희귀 하이브리드
              </span>
            )}
          </div>

          <img
            src={getMbtiCharacterSrc(code)}
            alt={`${code} ${typeData.title} 캐릭터`}
            width={176}
            height={176}
            fetchPriority="high"
            decoding="async"
            className="w-44 h-44 rounded-3xl object-cover mx-auto mb-5 shadow-md border-4 border-white"
          />

          <h1 className="text-3xl sm:text-4xl font-black text-neutral-900 tracking-tight mb-2">
            {code} · {typeData.title}
          </h1>

          <p
            className="inline-block text-sm sm:text-base font-bold px-4 py-2 rounded-2xl mb-6 break-keep"
            style={{ backgroundColor: theme.pastelBg, color: '#1F2937' }}
          >
            “{oneLiner}”
          </p>

          {/* 4축 비율 막대 */}
          <div className="space-y-3.5 text-left bg-neutral-50 rounded-2xl p-4 sm:p-5 border border-neutral-100 mb-5">
            {[breakdown.EI, breakdown.SN, breakdown.TF, breakdown.JP].map((axis) => {
              const firstWins = axis.winner === axis.first;
              const winLetter = firstWins ? axis.first : axis.second;
              const winPct = firstWins ? axis.firstPercent : axis.secondPercent;
              const loseLetter = firstWins ? axis.second : axis.first;
              const losePct = firstWins ? axis.secondPercent : axis.firstPercent;
              return (
                <div key={`${axis.first}${axis.second}`} className="flex items-center gap-3">
                  <span className="w-16 text-xs sm:text-sm font-extrabold text-neutral-900 shrink-0">
                    {winLetter} {winPct}%
                  </span>
                  <div className="flex-1 h-2.5 bg-neutral-200/80 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${winPct}%`, backgroundColor: theme.accent }}
                    />
                  </div>
                  {axis.isBorderline ? (
                    <span className="w-14 text-right text-[11px] font-bold text-amber-700 shrink-0">
                      반반
                    </span>
                  ) : (
                    <span className="w-14 text-right text-xs font-semibold text-neutral-500 shrink-0">
                      {loseLetter} {losePct}%
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* 핵심 강점 칩 */}
          <div className="flex flex-wrap justify-center gap-2">
            {typeData.strengths.slice(0, 3).map((trait) => (
              <span
                key={trait}
                className="text-xs font-bold px-3 py-1.5 rounded-full"
                style={{ backgroundColor: theme.badgeBg, color: theme.badgeText }}
              >
                #{trait}
              </span>
            ))}
          </div>
        </div>

        {/* 궁합 프리뷰 티저 카드 */}
        <div className="bg-gradient-to-br from-rose-50 via-pink-50 to-indigo-50 rounded-[2rem] border-2 border-pink-200/80 p-6 text-center shadow-sm">
          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-600 mb-2">
            <Heart size={14} className="fill-rose-500 text-rose-500" />
            2인 궁합 비교 예고
          </div>
          <h2 className="text-xl font-extrabold text-neutral-900 mb-3">
            {whoLabel}님과 나의 궁합 점수는?
          </h2>
          <div className="inline-flex items-center gap-2 bg-white/90 border border-pink-200 rounded-2xl px-6 py-3 mb-3 shadow-sm">
            <Lock size={18} className="text-pink-500" />
            <span className="text-2xl font-black text-neutral-800 tracking-wider select-none blur-[2px]">
              92점
            </span>
            <span className="text-sm font-bold text-pink-600">??점</span>
          </div>
          <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed mb-5 break-keep">
            무료 64문항 검사를 마치면 <strong>{whoLabel}님과의 궁합 점수, 연애·소통 케미, 갈등 대화법</strong>이 바로 열립니다.
          </p>

          <Link href={testHref} className="block">
            <Button className="w-full h-14 rounded-2xl bg-neutral-900 hover:bg-neutral-800 text-white text-base font-extrabold shadow-lg flex items-center justify-center gap-2">
              <Sparkles size={18} className="text-pink-300" />
              내 유형 찾고 궁합 보기
              <ArrowRight size={18} />
            </Button>
          </Link>
        </div>

        {/* 보조 내부 링크 (SEO follow) */}
        <div className="text-center pt-1">
          <Link
            href={`/type/${code}`}
            className="text-sm font-semibold text-neutral-500 hover:text-neutral-900 underline underline-offset-4 transition-colors"
          >
            {code} ({typeData.title}) 상세 특징 먼저 보기 →
          </Link>
        </div>
      </div>
    </section>
  );
}
