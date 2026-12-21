import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { mbtiTypes } from "@/lib/customTests/mbtiTypes";
import { toCanonicalPair, type MBTICode } from "@/lib/customTests/mbtiCompatibility";
import {
  MBTI_VIRAL_ONELINERS,
  buildMbtiOgUrl,
  getMbtiCharacterSrc,
  getMbtiGroupTheme,
  serializeBreakdownToP,
} from "@/lib/customTests/mbtiViralMeta";
import { MBTI_PILLAR_CONTENT } from "@/lib/customTests/mbtiPillarContent";
import { getBlogPostSummaries } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { ArrowLeft, ArrowRight, Briefcase, Heart, Lightbulb, Sparkles, CheckCircle2, AlertCircle, MessageCircle, Zap, Repeat } from "lucide-react";

export const revalidate = 86400;

const ALL_CODES = Object.keys(mbtiTypes);

const AXIS_INFO: Record<string, { label: string; desc: string }> = {
  E: { label: "외향 (Extraversion)", desc: "외부 세계와의 교류, 대화, 적극적인 활동을 통해 에너지를 충전합니다." },
  I: { label: "내향 (Introversion)", desc: "혼자만의 깊은 사색과 조용한 집중의 시간을 통해 내면의 에너지를 회복합니다." },
  S: { label: "감각 (Sensing)", desc: "실제 경험과 눈앞의 구체적인 사실, 실용적인 디테일을 바탕으로 세상을 이해합니다." },
  N: { label: "직관 (Intuition)", desc: "현상 이면의 의미와 전체 패턴, 아직 실현되지 않은 미래의 가능성에 주목합니다." },
  T: { label: "사고 (Thinking)", desc: "상황을 객관적으로 분석하고 논리적 일관성과 공정한 기준을 중심으로 판단합니다." },
  F: { label: "감정 (Feeling)", desc: "관계의 조화와 타인의 감정, 개인이 소중히 여기는 가치를 중심으로 판단합니다." },
  J: { label: "판단 (Judging)", desc: "명확한 목표와 계획을 세워 체계적으로 진행하고 마무리하는 과정에서 안정감을 느낍니다." },
  P: { label: "인식 (Perceiving)", desc: "열린 가능성을 유지하며 변화하는 상황에 유연하고 즉흥적으로 대응하는 편을 선호합니다." },
};

export async function generateStaticParams() {
  return ALL_CODES.map((code) => ({ code }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  const upper = code.toUpperCase();
  const data = mbtiTypes[upper];
  if (!data) {
    return { title: "유형을 찾을 수 없습니다", robots: { index: false, follow: false } };
  }

  const ogUrl = buildMbtiOgUrl({
    code: upper,
    p: serializeBreakdownToP(null, upper),
    layoutType: "share",
  });

  return {
    title: `${data.code} (${data.title}) 특징·연애·직장·궁합 총정리`,
    description: `${data.code} ${data.title} — ${data.subtitle}. 강점과 약점, 연애 스타일, 직장 생활, 추천 직업, 잘 맞는 궁합 유형과 성장 조언을 확인하세요.`,
    alternates: { canonical: `/type/${upper}` },
    openGraph: {
      title: `${data.code} (${data.title}) 성격유형 완벽 가이드 | MBTI Finder`,
      description: data.subtitle,
      type: "article",
      url: `https://mbtifinder.com/type/${upper}`,
      images: [{ url: ogUrl, width: 1200, height: 630, alt: `${data.code} ${data.title}` }],
    },
    twitter: {
      card: "summary_large_image",
      images: [ogUrl],
    },
  };
}

export default async function MbtiTypeDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const upper = code.toUpperCase();
  const data = mbtiTypes[upper];

  if (!data) {
    notFound();
  }
  if (code !== upper) {
    permanentRedirect(`/type/${upper}`);
  }

  const allPosts = await getBlogPostSummaries().catch(() => []);
  const pillar = MBTI_PILLAR_CONTENT[upper as MBTICode];
  const theme = getMbtiGroupTheme(upper);
  const axisKeywords = [
    theme.key,
    upper[0] === "I" ? "내향" : "외향",
    upper[1] === "S" ? "감각" : "직관",
    upper[2] === "T" ? "T형" : "F형",
    upper[3] === "J" ? "판단" : "인식",
  ];
  const exactPosts = allPosts.filter((p) =>
    `${p.title || ""} ${(p.tags || []).join(" ")} ${p.excerpt || ""}`.includes(upper)
  );
  const topicPosts = allPosts.filter(
    (p) =>
      !exactPosts.some((e) => e.id === p.id) &&
      axisKeywords.some((kw) => `${p.title || ""} ${(p.tags || []).join(" ")}`.includes(kw))
  );
  const displayPosts = [...exactPosts, ...topicPosts, ...allPosts]
    .filter((post, idx, arr) => arr.findIndex((x) => x.id === post.id) === idx)
    .slice(0, 3);

  const letters = upper.split("");

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: `${data.code} (${data.title}) 성격유형 특징, 연애, 직장, 궁합 가이드`,
    description: data.subtitle,
    author: { "@type": "Organization", name: "MBTI Finder 편집팀", url: "https://mbtifinder.com/about" },
    publisher: { "@type": "Organization", name: "MBTI Finder", url: "https://mbtifinder.com" },
    mainEntityOfPage: `https://mbtifinder.com/type/${upper}`,
    inLanguage: "ko",
  };

  return (
    <div className="min-h-screen bg-neutral-50 pt-24 pb-16">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <div className="max-w-4xl mx-auto px-6">
        {/* Breadcrumb */}
        <div className="mb-6">
          <Link
            href="/type"
            className="inline-flex items-center text-sm font-medium text-neutral-500 hover:text-primary transition-colors"
          >
            <ArrowLeft size={16} className="mr-1.5" /> 16가지 MBTI 유형 백과로 돌아가기
          </Link>
        </div>

        {/* Hero Card */}
        <header className="bg-white rounded-3xl border border-neutral-200 shadow-sm p-8 md:p-10 mb-8 text-center">
          <img
            src={getMbtiCharacterSrc(upper)}
            alt={`${data.code} ${data.title} 캐릭터`}
            width={144}
            height={144}
            fetchPriority="high"
            decoding="async"
            className="w-32 h-32 md:w-36 md:h-36 rounded-3xl object-cover mx-auto mb-5 shadow-md border-4 border-white"
          />
          <div className="text-sm font-bold tracking-widest text-primary uppercase mb-2">
            MBTI 성격유형 가이드
          </div>
          <h1 className="text-3xl md:text-5xl font-extrabold text-neutral-900 mb-3 tracking-tight">
            {data.code} · {data.title}
          </h1>
          <p className="text-lg md:text-xl text-neutral-600 max-w-2xl mx-auto leading-relaxed mb-4">
            {data.subtitle}
          </p>
          <span
            className="inline-block text-sm md:text-base font-bold px-4 py-2 rounded-2xl break-keep"
            style={{
              backgroundColor: getMbtiGroupTheme(upper).pastelBg,
              color: getMbtiGroupTheme(upper).badgeText,
            }}
          >
            “{MBTI_VIRAL_ONELINERS[upper as MBTICode]}”
          </span>
        </header>

        <article className="space-y-8">
          {/* 핵심 개요 */}
          <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
            <h2 className="text-2xl font-bold text-neutral-900 mb-4">{data.code} 성격 특징 요약</h2>
            <div className="space-y-4 text-neutral-700 leading-relaxed text-[1.02rem] whitespace-pre-line">
              {data.description}
            </div>
          </section>

          {/* 4가지 지표 구성 해석 */}
          <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
            <h2 className="text-2xl font-bold text-neutral-900 mb-5">{data.code}를 이루는 4가지 선호 지표</h2>
            <div className="grid sm:grid-cols-2 gap-4">
              {letters.map((ch) => {
                const info = AXIS_INFO[ch];
                return (
                  <div key={ch} className="p-4 rounded-2xl bg-neutral-50 border border-neutral-100">
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-neutral-900 text-white text-sm font-bold">
                        {ch}
                      </span>
                      <h3 className="font-bold text-neutral-900 text-sm">{info.label}</h3>
                    </div>
                    <p className="text-sm text-neutral-600 leading-relaxed">{info.desc}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 강점 & 보완 포인트 */}
          <section className="grid md:grid-cols-2 gap-6">
            <div className="bg-white rounded-3xl border border-emerald-100 p-7 shadow-sm">
              <h2 className="text-xl font-bold text-emerald-700 mb-4 flex items-center">
                <CheckCircle2 size={20} className="mr-2" /> 주요 강점
              </h2>
              <ul className="space-y-2.5 text-neutral-700 text-sm">
                {data.strengths.map((item) => (
                  <li key={item} className="flex items-center gap-2 bg-emerald-50/60 px-3.5 py-2.5 rounded-xl">
                    <span className="text-emerald-500 font-bold">✓</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white rounded-3xl border border-amber-100 p-7 shadow-sm">
              <h2 className="text-xl font-bold text-amber-700 mb-4 flex items-center">
                <AlertCircle size={20} className="mr-2" /> 주의 및 보완 포인트
              </h2>
              <ul className="space-y-2.5 text-neutral-700 text-sm">
                {data.weaknesses.map((item) => (
                  <li key={item} className="flex items-center gap-2 bg-amber-50/60 px-3.5 py-2.5 rounded-xl">
                    <span className="text-amber-500 font-bold">•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* 연애 및 대인관계 */}
          <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
            <h2 className="text-2xl font-bold text-neutral-900 mb-4 flex items-center">
              <Heart size={22} className="mr-2 text-rose-500" /> {data.code}의 연애와 인간관계
            </h2>
            <p className="text-neutral-700 leading-relaxed text-[1.02rem]">{data.relationships}</p>

            <div className="mt-6 pt-6 border-t border-neutral-100">
              <h3 className="text-base font-bold text-neutral-800 mb-3">잘 어울리는 궁합 유형</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {data.compatible.map((partnerCode) => {
                  const pairSlug = toCanonicalPair(upper, partnerCode);
                  return (
                    <Link
                      key={partnerCode}
                      href={pairSlug ? `/compatibility/${pairSlug}` : `/type/${partnerCode}`}
                      className="p-3.5 rounded-2xl bg-rose-50/60 border border-rose-100 hover:border-rose-300 hover:bg-rose-50 transition-all text-center group"
                    >
                      <img
                        src={getMbtiCharacterSrc(partnerCode)}
                        alt={`${partnerCode} 캐릭터`}
                        width={48}
                        height={48}
                        loading="lazy"
                        decoding="async"
                        className="w-12 h-12 rounded-xl object-cover mx-auto mb-1.5 border border-white shadow-sm"
                      />
                      <div className="font-extrabold text-rose-600 group-hover:underline">{partnerCode}</div>
                      <div className="text-xs text-neutral-500">궁합 분석 보기 →</div>
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 직장 생활 및 추천 직업 */}
          <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
            <h2 className="text-2xl font-bold text-neutral-900 mb-4 flex items-center">
              <Briefcase size={22} className="mr-2 text-indigo-500" /> {data.code}의 직장 생활과 추천 직업
            </h2>
            <p className="text-neutral-700 leading-relaxed text-[1.02rem] mb-6">{data.workplace}</p>
            <h3 className="text-base font-bold text-neutral-800 mb-3">어울리는 직무·분야</h3>
            <div className="flex flex-wrap gap-2">
              {data.careers.map((career) => (
                <span
                  key={career}
                  className="px-4 py-2 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 text-sm font-medium"
                >
                  #{career}
                </span>
              ))}
            </div>
          </section>

          {/* 카톡·썸 호감 시그널 (P1-7 서브필러) */}
          {pillar && (
            <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
              <h2 className="text-2xl font-bold text-neutral-900 mb-5 flex items-center">
                <MessageCircle size={22} className="mr-2" style={{ color: theme.accent }} /> {data.code} 카톡·썸 호감 시그널
              </h2>
              <div className="grid md:grid-cols-2 gap-4">
                <div className="rounded-2xl p-5 border border-white" style={{ backgroundColor: theme.pastelBg }}>
                  <div className="text-xs font-extrabold mb-2" style={{ color: theme.badgeText }}>
                    💚 호감 있을 때
                  </div>
                  <p className="text-sm text-neutral-800 leading-relaxed">{pillar.kakaoSignals.likeSignal}</p>
                </div>
                <div className="rounded-2xl p-5 bg-neutral-50 border border-neutral-200/70">
                  <div className="text-xs font-extrabold text-neutral-600 mb-2">
                    🧊 관심 없을 때
                  </div>
                  <p className="text-sm text-neutral-700 leading-relaxed">{pillar.kakaoSignals.coldSignal}</p>
                </div>
              </div>
            </section>
          )}

          {/* 스트레스 뇌관 & 맞춤 회복법 (P1-7 서브필러) */}
          {pillar && (
            <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
              <h2 className="text-2xl font-bold text-neutral-900 mb-5 flex items-center">
                <Zap size={22} className="mr-2 text-amber-500" /> {data.code} 스트레스 뇌관 &amp; 맞춤 회복법
              </h2>
              <div className="grid md:grid-cols-2 gap-4">
                <div className="rounded-2xl p-5 bg-rose-50/70 border border-rose-100">
                  <div className="text-xs font-extrabold text-rose-700 mb-2">
                    멘탈이 흔들리는 순간
                  </div>
                  <p className="text-sm text-neutral-800 leading-relaxed">{pillar.stressGuide.trigger}</p>
                </div>
                <div className="rounded-2xl p-5 bg-emerald-50/70 border border-emerald-100">
                  <div className="text-xs font-extrabold text-emerald-700 mb-2">
                    잘 먹히는 위로 &amp; 회복 루틴
                  </div>
                  <p className="text-sm text-neutral-800 leading-relaxed">{pillar.stressGuide.recovery}</p>
                </div>
              </div>
            </section>
          )}

          {/* 갈등 대화 1줄 번역기 (P1-7 서브필러) */}
          {pillar && (
            <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
              <h2 className="text-2xl font-bold text-neutral-900 mb-5 flex items-center">
                <Repeat size={22} className="mr-2 text-indigo-500" /> {data.code} 갈등 대화 1줄 번역기
              </h2>
              <div className="space-y-3 mb-4">
                <div className="rounded-2xl p-4 bg-rose-50 border border-rose-100">
                  <div className="text-xs font-extrabold text-rose-600 mb-1">❌ 싸움을 키우는 말</div>
                  <p className="text-sm sm:text-base font-bold text-neutral-900">“{pillar.conflictTranslator.dontSay}”</p>
                </div>
                <div className="rounded-2xl p-4 bg-emerald-50 border border-emerald-100">
                  <div className="text-xs font-extrabold text-emerald-700 mb-1">⭕ 마음이 바로 풀리는 말</div>
                  <p className="text-sm sm:text-base font-bold text-neutral-900">“{pillar.conflictTranslator.doSay}”</p>
                </div>
              </div>
              <p className="text-sm text-neutral-600 leading-relaxed bg-neutral-50 rounded-2xl p-4 border border-neutral-100">
                {pillar.conflictTranslator.why}
              </p>
            </section>
          )}

          {/* 성장을 위한 조언 */}
          <section className="bg-white rounded-3xl border border-neutral-200 p-8 shadow-sm">
            <h2 className="text-2xl font-bold text-neutral-900 mb-4 flex items-center">
              <Lightbulb size={22} className="mr-2 text-amber-500" /> {data.code} 성장을 위한 실천 조언
            </h2>
            <ol className="space-y-3 text-neutral-700">
              {data.advice.map((tip, idx) => (
                <li key={idx} className="flex items-start gap-3 p-4 rounded-2xl bg-neutral-50 border border-neutral-100">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-neutral-900 text-white text-xs font-bold shrink-0 mt-0.5">
                    {idx + 1}
                  </span>
                  <span className="leading-relaxed">{tip}</span>
                </li>
              ))}
            </ol>
          </section>

          {/* 검사 유도 CTA */}
          <section className="bg-gradient-to-br from-neutral-900 to-neutral-800 text-white rounded-3xl p-8 flex flex-col sm:flex-row items-center justify-between gap-6">
            <div>
              <div className="inline-flex items-center text-xs font-bold text-pink-300 mb-2">
                <Sparkles size={14} className="mr-1.5" /> 무료 64문항 정밀 검사
              </div>
              <h2 className="text-2xl font-bold mb-1">내가 정말 {data.code} 유형일까요?</h2>
              <p className="text-sm text-neutral-300">
                지금 바로 64문항 MBTI 성격유형 검사를 통해 현재 나의 성향 조합을 확인해보세요.
              </p>
            </div>
            <Link href="/test" className="shrink-0">
              <Button size="lg" className="bg-white text-neutral-900 hover:bg-neutral-100 rounded-full px-7 font-bold">
                MBTI 검사 시작하기 <ArrowRight size={16} className="ml-1.5" />
              </Button>
            </Link>
          </section>

          {/* 관련 칼럼 */}
          {displayPosts.length > 0 && (
            <section className="pt-4">
              <h2 className="text-xl font-bold text-neutral-900 mb-4">함께 읽으면 좋은 심리 칼럼</h2>
              <div className="grid sm:grid-cols-3 gap-4">
                {displayPosts.map((post) => (
                  <Link
                    key={post.id}
                    href={`/blog/${post.id}`}
                    className="p-4 rounded-2xl bg-white border border-neutral-200 hover:border-pink-300 hover:shadow-md transition-all flex flex-col"
                  >
                    <span className="text-xs font-semibold text-pink-500 mb-1.5">{post.category || "심리분석"}</span>
                    <h3 className="font-bold text-neutral-800 text-sm line-clamp-2 mb-2">{post.title}</h3>
                    <p className="text-xs text-neutral-500 line-clamp-2 mt-auto">{post.excerpt}</p>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* 다른 유형 빠른 이동 */}
          <section className="bg-white rounded-3xl border border-neutral-200 p-6">
            <h2 className="text-base font-bold text-neutral-800 mb-4">다른 MBTI 유형 둘러보기</h2>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {ALL_CODES.map((c) => (
                <Link
                  key={c}
                  href={`/type/${c}`}
                  className={`text-center py-2 rounded-xl text-xs font-bold border transition-colors ${
                    c === upper
                      ? "bg-neutral-900 text-white border-neutral-900"
                      : "bg-neutral-50 text-neutral-700 border-neutral-200 hover:border-primary hover:text-primary"
                  }`}
                >
                  {c}
                </Link>
              ))}
            </div>
          </section>
        </article>
      </div>
    </div>
  );
}
