"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { MBTIType } from "@/lib/customTests/mbtiTypes";
import { toCanonicalPair } from "@/lib/customTests/mbtiCompatibility";
import type { MBTIAxesBreakdown } from "@/utils/mbtiCalculator";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { CoupangRecommend } from "@/components/CoupangRecommend";
import { FriendInviteBox } from "@/components/FriendInviteBox";
import { IS_ADSENSE_REVIEW_MODE } from "@/lib/siteConfig";
import { shareToKakao } from "@/lib/kakaoShare";
import { withShareUtm } from "@/lib/shareUtm";
import {
  MBTI_VIRAL_ONELINERS,
  buildMbtiOgUrl,
  buildPersonalShareUrl,
  getMbtiCharacterSrc,
  getMbtiGroupTheme,
  getMbtiShortTitle,
  sanitizeNickname,
  serializeBreakdownToP,
} from "@/lib/customTests/mbtiViralMeta";
import type { MBTICode } from "@/lib/customTests/mbtiCompatibility";
import {
  ArrowRight,
  BookOpen,
  Briefcase,
  Check,
  Download,
  Heart,
  Link2,
  MessageCircle,
  RotateCcw,
  Share2,
  Sprout,
  Star,
} from "lucide-react";

interface ResultCardProps {
  mbtiType: MBTIType;
  breakdown?: MBTIAxesBreakdown | null;
  onRestart: () => void;
  onShare: (platform: string) => void;
}

export default function ResultCard({ mbtiType, breakdown, onRestart, onShare }: ResultCardProps) {
  const { toast } = useToast();
  const [canShare, setCanShare] = useState(false);
  const [nickname, setNickname] = useState("");
  const [storySaving, setStorySaving] = useState(false);
  const [storySaved, setStorySaved] = useState(false);

  useEffect(() => {
    setCanShare(typeof navigator.share === "function");
  }, []);

  const code = mbtiType.code as MBTICode;
  const theme = getMbtiGroupTheme(code);
  const shortTitle = getMbtiShortTitle(code);
  const oneLiner = MBTI_VIRAL_ONELINERS[code] || mbtiType.subtitle;
  const cleanNick = sanitizeNickname(nickname);
  const pStr = serializeBreakdownToP(breakdown, code);
  const personalUrl = buildPersonalShareUrl({ code, p: pStr, nickname: cleanNick });
  const inviteTestUrl = (() => {
    const params = new URLSearchParams({ from: code });
    if (cleanNick) params.set("name", cleanNick);
    return `https://mbtifinder.com/test?${params.toString()}`;
  })();

  const trackShare = (platform: string) => {
    if (typeof window !== "undefined" && (window as any).gtag) {
      (window as any).gtag("event", "share_clicked", {
        platform,
        test_path: window.location.pathname,
      });
    }
  };

  const handleStorySaveOrShare = async () => {
    if (storySaving) return;
    trackShare("story_image");
    onShare("story_image");
    setStorySaving(true);
    try {
      const storyUrl = buildMbtiOgUrl({
        code,
        p: pStr,
        nickname: cleanNick,
        layoutType: "story",
      });
      const res = await fetch(storyUrl);
      if (!res.ok) throw new Error("Story image generation failed");
      const blob = await res.blob();
      const fileName = `MBTI-${code}-스토리.png`;

      if (
        typeof File !== "undefined" &&
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function"
      ) {
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: `${code} ${shortTitle} 결과`,
              text: "반박하려고 했는데 할 말이 없음",
            });
            setStorySaved(true);
            setTimeout(() => setStorySaved(false), 2000);
            return;
          } catch (shareErr) {
            if ((shareErr as DOMException)?.name === "AbortError") return;
          }
        }
      }

      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download = fileName;
      link.href = objectUrl;
      link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setStorySaved(true);
      setTimeout(() => setStorySaved(false), 2000);
    } catch {
      toast({
        title: "스토리 이미지 생성 실패",
        description: "잠시 후 다시 시도해주세요.",
        variant: "destructive",
      });
    } finally {
      setStorySaving(false);
    }
  };

  const handleKakaoShare = async () => {
    trackShare("kakao");
    onShare("kakao");
    const kakaoTitle = cleanNick
      ? `${cleanNick}님 결과는 ${mbtiType.code} ${shortTitle}`
      : `내 결과는 ${mbtiType.code} ${shortTitle}`;
    const ok = await shareToKakao({
      title: kakaoTitle,
      description: `${oneLiner} · 너도 해보고 궁합 맞춰보자`,
      imageUrl: buildMbtiOgUrl({
        code,
        p: pStr,
        nickname: cleanNick,
        layoutType: "share",
      }),
      linkUrl: withShareUtm(personalUrl, "kakao", "mbti", "personal"),
      buttons: [
        { title: "결과·궁합 보기", url: withShareUtm(personalUrl, "kakao", "mbti", "personal") },
        { title: "나도 검사하기", url: withShareUtm(inviteTestUrl, "kakao", "mbti", "cta") },
      ],
    });
    if (ok) return;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: kakaoTitle,
          text: `${oneLiner} · 너도 해보고 궁합 맞춰보자`,
          url: withShareUtm(personalUrl, "kakao", "mbti", "personal"),
        });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return;
      }
    }
    handleShare("copy");
  };

  const handleShare = (platform: string) => {
    trackShare(platform);
    const shareText = cleanNick
      ? `${cleanNick}님 MBTI 결과는 ${mbtiType.code}(${shortTitle})! "${oneLiner}" 너랑 궁합 몇 점인지 확인해봐 👉`
      : `내 MBTI 결과는 ${mbtiType.code}(${shortTitle})! "${oneLiner}" 너랑 궁합 몇 점인지 확인해봐 👉`;

    if (platform === "native" && "share" in navigator && navigator.share) {
      navigator
        .share({
          title: `MBTI 성격유형: ${mbtiType.code}(${shortTitle})`,
          text: shareText,
          url: withShareUtm(personalUrl, "native", "mbti", "personal"),
        })
        .catch(() => {});
      return;
    }

    if (platform === "copy") {
      const shareMessage = `${shareText}\n\n${withShareUtm(personalUrl, "copy", "mbti", "personal")}`;
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard
          .writeText(shareMessage)
          .then(() => {
            toast({
              title: "링크가 복사되었습니다!",
              description: "친구들과 공유해보세요.",
            });
          })
          .catch(() => fallbackCopyTextToClipboard(shareMessage));
      } else {
        fallbackCopyTextToClipboard(shareMessage);
      }
      return;
    }

    onShare(platform);
  };

  const fallbackCopyTextToClipboard = (text: string) => {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.top = "0";
    textArea.style.left = "0";
    textArea.style.position = "fixed";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
      document.execCommand("copy");
      toast({
        title: "링크가 복사되었습니다!",
        description: "친구들과 공유해보세요.",
      });
    } catch {
      toast({
        title: "복사 실패",
        description: "수동으로 링크를 복사해주세요.",
        variant: "destructive",
      });
    }
    document.body.removeChild(textArea);
  };

  return (
    <Card className="bg-white/95 backdrop-blur-xl border border-neutral-100 rounded-[2rem] shadow-[0_8px_32px_rgba(99,102,241,0.08)] p-6 sm:p-10 relative z-10 animate-slide-up overflow-hidden">
      <div className="absolute top-0 left-0 w-full h-2.5 bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500" />
      <CardContent className="p-0">
        <div className="text-center mb-8 pt-2">
          <img
            src={getMbtiCharacterSrc(mbtiType.code)}
            alt={`${mbtiType.code} ${mbtiType.title} 캐릭터`}
            width={160}
            height={160}
            fetchPriority="high"
            decoding="async"
            className="w-36 h-36 sm:w-40 sm:h-40 rounded-3xl object-cover mx-auto mb-4 shadow-lg border-4 border-white"
          />
          <div className="mb-3">
            <span
              className="inline-flex items-center px-3.5 py-1 rounded-full text-xs font-extrabold tracking-wider"
              style={{ backgroundColor: theme.badgeBg, color: theme.badgeText }}
            >
              {mbtiType.code} · {theme.label}
            </span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-neutral-900 mb-3 tracking-tight">
            {mbtiType.emoji} {mbtiType.title}
          </h2>
          <p
            className="inline-block text-sm sm:text-base font-bold px-4 py-2 rounded-2xl mb-2 break-keep"
            style={{ backgroundColor: theme.pastelBg, color: "#1F2937" }}
          >
            “{oneLiner}”
          </p>
          <p className="text-sm sm:text-base text-neutral-500 font-medium break-keep mt-1">
            {mbtiType.subtitle}
          </p>
        </div>

        <div className="bg-neutral-50/80 border border-neutral-100 rounded-2xl p-5 sm:p-6 text-neutral-700 mb-8 leading-relaxed whitespace-pre-line text-sm sm:text-base">
          {mbtiType.description}
        </div>

        {/* 4가지 선호 지표 백분율 분석 */}
        {breakdown && (
          <div className="bg-white rounded-3xl border border-neutral-200/80 p-6 mb-8 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
              <h3 className="text-lg font-bold text-neutral-900">📊 나의 4가지 선호 지표 비율</h3>
              <span className="text-xs text-neutral-500">64문항 (지표별 8:8 대칭 측정)</span>
            </div>
            <div className="space-y-5">
              {[
                { key: "EI", axis: breakdown.EI, barColor: "from-blue-500 to-indigo-500" },
                { key: "SN", axis: breakdown.SN, barColor: "from-emerald-500 to-teal-500" },
                { key: "TF", axis: breakdown.TF, barColor: "from-rose-500 to-pink-500" },
                { key: "JP", axis: breakdown.JP, barColor: "from-amber-500 to-orange-500" },
              ].map(({ key, axis, barColor }) => {
                const firstWins = axis.winner === axis.first;
                return (
                  <div key={key}>
                    <div className="flex items-center justify-between text-xs sm:text-sm mb-1.5">
                      <span className={firstWins ? "font-extrabold text-neutral-900" : "font-medium text-neutral-500"}>
                        {axis.firstLabel} {axis.firstPercent}%
                      </span>
                      {axis.isBorderline && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                          경계 성향
                        </span>
                      )}
                      <span className={!firstWins ? "font-extrabold text-neutral-900" : "font-medium text-neutral-500"}>
                        {axis.secondPercent}% {axis.secondLabel}
                      </span>
                    </div>
                    <div className="w-full h-3 bg-neutral-100 rounded-full overflow-hidden flex">
                      <div
                        className={`h-full bg-gradient-to-r ${barColor} transition-all duration-500`}
                        style={{ width: `${axis.firstPercent}%`, opacity: firstWins ? 1 : 0.35 }}
                      />
                      <div
                        className={`h-full bg-gradient-to-r ${barColor} transition-all duration-500`}
                        style={{ width: `${axis.secondPercent}%`, opacity: !firstWins ? 1 : 0.35 }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-neutral-500 mt-5 leading-relaxed bg-neutral-50 p-3.5 rounded-xl border border-neutral-100">
              💡 <strong>경계 성향(45~55%)</strong>으로 표시된 지표는 상황에 따라 두 성향을 유연하게 함께 사용하는 균형형입니다. 컨디션이나 환경에 따라 경계 지표 한 글자가 다르게 나올 수 있습니다.
            </p>
          </div>
        )}

        {/* 개인 공유 & 인스타 스토리 카드 */}
        <div
          className="rounded-3xl p-5 sm:p-6 mb-8 border border-neutral-200/80"
          style={{ backgroundColor: theme.pastelBg }}
        >
          <div className="flex flex-col sm:flex-row items-center gap-4 mb-4">
            <img
              src={getMbtiCharacterSrc(mbtiType.code)}
              alt={`${mbtiType.code} 공유 카드 미리보기`}
              width={88}
              height={88}
              loading="lazy"
              decoding="async"
              className="w-20 h-20 rounded-2xl object-cover border-2 border-white shadow-sm shrink-0"
            />
            <div className="text-center sm:text-left flex-1 min-w-0">
              <div className="text-xs font-extrabold mb-1" style={{ color: theme.badgeText }}>
                내 개인 결과 카드 (카톡·인스타 스토리용)
              </div>
              <div className="text-lg font-black text-neutral-900 truncate">
                {cleanNick ? `${cleanNick}님의 ${mbtiType.code} · ${shortTitle}` : `${mbtiType.code} · ${shortTitle}`}
              </div>
              <div className="text-xs sm:text-sm font-semibold text-neutral-700 break-keep">
                “{oneLiner}”
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <Input
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              maxLength={10}
              placeholder="카드에 표시할 닉네임 (선택, 예: 지민)"
              className="bg-white border-white/80 rounded-xl h-12 text-sm shadow-sm"
            />
            <Button
              type="button"
              onClick={() => void handleStorySaveOrShare()}
              disabled={storySaving}
              className={`h-12 px-5 rounded-xl font-bold shrink-0 shadow-sm ${
                storySaved
                  ? "bg-emerald-500 hover:bg-emerald-600 text-white"
                  : "bg-neutral-900 hover:bg-neutral-800 text-white"
              }`}
            >
              {storySaved ? (
                <>
                  <Check size={17} className="mr-1.5" /> 준비 완료!
                </>
              ) : storySaving ? (
                "이미지 생성 중..."
              ) : (
                <>
                  <Download size={17} className="mr-1.5" /> 인스타 스토리 이미지 저장·공유 📸
                </>
              )}
            </Button>
          </div>
          <p className="text-[11px] text-neutral-600 mt-2.5 text-center sm:text-left">
            닉네임을 입력하면 아래 카카오톡 공유 카드와 스토리 이미지에도 함께 표시됩니다. (추천 캡션: “반박하려고 했는데 할 말이 없음”)
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-6 mb-8">
          <div className="bg-pink-50/60 rounded-3xl p-6 border border-pink-100">
            <h3 className="text-lg font-bold text-pink-600 mb-4 flex items-center gap-2">
              <Star size={20} className="fill-yellow-400 text-yellow-500" />
              매력 포인트
            </h3>
            <ul className="space-y-2.5 text-sm sm:text-base">
              {mbtiType.strengths.map((strength, index) => (
                <li key={index} className="flex items-start text-neutral-700">
                  <span className="text-pink-400 mr-2 mt-0.5">✨</span>
                  <span>{strength}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-indigo-50/60 rounded-3xl p-6 border border-indigo-100">
            <h3 className="text-lg font-bold text-indigo-600 mb-4 flex items-center gap-2">
              <Sprout size={20} className="text-indigo-500" />
              성장 포인트
            </h3>
            <ul className="space-y-2.5 text-sm sm:text-base">
              {mbtiType.weaknesses.map((weakness, index) => (
                <li key={index} className="flex items-start text-neutral-700">
                  <span className="text-indigo-400 mr-2 mt-0.5">🌱</span>
                  <span>{weakness}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="bg-gradient-to-br from-rose-50 to-pink-50 rounded-3xl p-6 mb-8 border border-pink-100">
          <h3 className="text-lg font-bold text-rose-600 mb-4 flex items-center justify-center gap-2">
            <Heart size={20} className="fill-rose-400 text-rose-500" />
            나와 찰떡인 궁합 유형
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {mbtiType.compatible.map((type, index) => {
              const pairSlug = toCanonicalPair(mbtiType.code, type);
              return (
                <Link
                  key={index}
                  href={pairSlug ? `/compatibility/${pairSlug}` : `/type/${type}`}
                  className="bg-white/90 rounded-2xl p-4 text-center border border-white hover:border-rose-200 hover:shadow-md transition-all cursor-pointer group block"
                >
                  <div className="font-extrabold text-rose-600 mb-1 group-hover:scale-105 transition-transform">
                    {type}
                  </div>
                  <div className="text-xs text-rose-400 font-semibold">궁합 분석 보기 →</div>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="bg-gradient-to-br from-purple-50 to-indigo-50 rounded-3xl p-6 mb-8 border border-purple-100">
          <h3 className="text-lg font-bold text-purple-700 mb-4 flex items-center justify-center gap-2">
            <Briefcase size={20} className="text-purple-500" />
            어울리는 일 · 직무
          </h3>
          <div className="flex flex-wrap gap-2 justify-center">
            {mbtiType.careers.map((career, index) => (
              <span
                key={index}
                className="bg-white/90 px-4 py-2 rounded-full text-sm font-medium text-purple-700 border border-purple-100 shadow-sm"
              >
                #{career}
              </span>
            ))}
          </div>
        </div>

        {/* 유형 백과 심층 가이드 바로가기 */}
        <div className="mb-8">
          <Link
            href={`/type/${mbtiType.code}`}
            className="flex items-center justify-between gap-3 p-5 rounded-2xl bg-neutral-900 text-white hover:bg-neutral-800 transition-colors group"
          >
            <div className="flex items-center gap-3">
              <BookOpen size={20} className="text-pink-300 shrink-0" />
              <div className="text-left">
                <div className="font-bold text-sm sm:text-base">
                  {mbtiType.code} ({mbtiType.title}) 연애·직장·성장 조언 전체 보기
                </div>
                <div className="text-xs text-neutral-300">
                  16유형 백과에서 내 유형의 상세 공략집을 확인하세요
                </div>
              </div>
            </div>
            <ArrowRight size={18} className="shrink-0 group-hover:translate-x-1 transition-transform" />
          </Link>
        </div>

        {/* 2인 궁합 친구 초대 박스 */}
        <FriendInviteBox myCode={mbtiType.code} myTitle={mbtiType.title} />

        {/* 제휴 마케팅 추천 스캐폴딩: 심사 기간 중 비노출 */}
        {!IS_ADSENSE_REVIEW_MODE && <CoupangRecommend keyword={mbtiType.title} />}

        <div className="text-center space-y-4 mt-8">
          <h3 className="text-base font-bold text-neutral-600">🔥 내 결과 친구들에게 공유하기</h3>
          <div className="flex justify-center gap-3 flex-wrap">
            <Button
              type="button"
              onClick={() => void handleKakaoShare()}
              className="bg-[#FEE500] text-[#191919] px-6 h-12 rounded-2xl hover:bg-[#FEE500]/90 transition-all shadow-md font-bold"
            >
              <MessageCircle size={17} className="mr-2" /> 카카오톡
            </Button>
            {canShare && (
              <Button
                type="button"
                onClick={() => handleShare("native")}
                className="bg-neutral-900 text-white px-6 h-12 rounded-2xl hover:bg-neutral-800 transition-all shadow-md font-bold"
              >
                <Share2 size={17} className="mr-2" /> 공유하기
              </Button>
            )}
            <Button
              type="button"
              onClick={() => handleShare("copy")}
              className="bg-white text-neutral-800 border-2 border-neutral-200 px-6 h-12 rounded-2xl hover:border-neutral-300 hover:bg-neutral-50 transition-all shadow-sm font-bold"
            >
              <Link2 size={17} className="mr-2" /> 링크 복사
            </Button>
          </div>
          <Button
            type="button"
            onClick={onRestart}
            className="w-full max-w-sm mx-auto mt-4 bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 text-white px-8 h-14 rounded-2xl text-base font-bold hover:opacity-95 transition-all shadow-lg flex items-center justify-center gap-2"
          >
            <RotateCcw size={18} /> MBTI 검사 다시하기
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
