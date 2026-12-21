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
import { SharedLandingTracker } from './SharedLandingTracker';

export const dynamic = 'force-dynamic';

type SharedResultPageProps = {
  searchParams: Promise<{ c?: string; p?: string; n?: string }>;
};

export async function generateMetadata({ searchParams }: SharedResultPageProps): Promise<Metadata> {
  const { c, p, n } = await searchParams;
  const upper = (c || '').toUpperCase();
  if (!isValidMbtiCode(upper)) {
    return {
      title: 'MBTI 검사 결과 공유',
      robots: { index: false, follow: true },
    };
  }

  const nick = sanitizeNickname(n);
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
  const { c, p, n } = await searchParams;
  const upper = (c || '').toUpperCase();
  if (!isValidMbtiCode(upper)) {
    redirect('/test');
  }

  const code = upper as MBTICode;
  const typeData = mbtiTypes[code];
  const nick = sanitizeNickname(n);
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
