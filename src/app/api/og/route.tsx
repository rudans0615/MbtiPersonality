import fs from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { NextRequest } from 'next/server';
import { getTestById } from '@/lib/queries';
import { mbtiTypes } from '@/lib/customTests/mbtiTypes';
import { isValidMbtiCode, type MBTICode } from '@/lib/customTests/mbtiCompatibility';
import {
  MBTI_VIRAL_ONELINERS,
  countBorderlineAxes,
  getMbtiGroupTheme,
  getMbtiShortTitle,
  parseBreakdownFromParams,
  sanitizeNickname,
} from '@/lib/customTests/mbtiViralMeta';

export const dynamic = 'force-dynamic';

async function loadMbtiAvatarDataUri(code: string, requestUrl: string): Promise<string | null> {
  try {
    const filePath = path.join(process.cwd(), 'public', 'og', 'types', `${code}.jpg`);
    const buf = await fs.readFile(filePath);
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    try {
      const res = await fetch(new URL(`/og/types/${code}.jpg`, requestUrl));
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return `data:image/jpeg;base64,${Buffer.from(arr).toString('base64')}`;
    } catch {
      return null;
    }
  }
}

async function loadKoreanFont(text: string): Promise<ArrayBuffer | null> {
  try {
    const cleanText = Array.from(new Set(text.replace(/\s+/g, ''))).join('').slice(0, 180);
    if (!cleanText) return null;
    const cssRes = await fetch(
      `https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@700&text=${encodeURIComponent(cleanText)}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1',
        },
      }
    );
    if (!cssRes.ok) return null;
    const css = await cssRes.text();
    const match = css.match(/src:\s*url\((https:[^)]+)\)\s*format\(['"](?:truetype|opentype)['"]\)/);
    if (!match) return null;
    const fontRes = await fetch(match[1]);
    if (!fontRes.ok) return null;
    return await fontRes.arrayBuffer();
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const mode = searchParams.get('mode') || 'test';
    const layoutType = searchParams.get('type') || 'share';

    let width = 1200;
    let height = 630;
    if (layoutType === 'story') {
      width = 1080;
      height = 1920;
    } else if (layoutType === 'feed') {
      width = 1080;
      height = 1080;
    }

    // 0. MBTI 개인 결과 공유 카드 (1200x630 & 스토리 1080x1920)
    if (mode === 'mbti') {
      const rawCode = (searchParams.get('c') || 'INFP').toUpperCase();
      const code: MBTICode = isValidMbtiCode(rawCode) ? rawCode : 'INFP';
      const pRaw = searchParams.get('p');
      const nick = sanitizeNickname(searchParams.get('n'));
      const breakdown = parseBreakdownFromParams(code, pRaw);
      const borderlineCount = countBorderlineAxes(breakdown);
      const theme = getMbtiGroupTheme(code);
      const shortTitle = getMbtiShortTitle(code);
      const oneLiner = MBTI_VIRAL_ONELINERS[code];
      const strengths = (mbtiTypes[code]?.strengths || []).slice(0, 2);
      const avatarUri = await loadMbtiAvatarDataUri(code, request.url);

      const axesRows = [breakdown.EI, breakdown.SN, breakdown.TF, breakdown.JP].map((axis) => {
        const firstWins = axis.winner === axis.first;
        const winLetter = firstWins ? axis.first : axis.second;
        const winPct = firstWins ? axis.firstPercent : axis.secondPercent;
        const loseLetter = firstWins ? axis.second : axis.first;
        const losePct = firstWins ? axis.secondPercent : axis.firstPercent;
        return {
          key: `${axis.first}${axis.second}`,
          winLetter,
          winPct,
          loseLetter,
          losePct,
          isBorderline: axis.isBorderline,
        };
      });

      const ownerBadge = nick ? `${nick}님의 MBTI` : `나의 MBTI · ${theme.label}`;
      const rightTag = borderlineCount >= 2 ? '희귀 하이브리드' : theme.label;
      const footerCta = '나와 궁합 보기 →';
      const storyCaption = '반박하려고 했는데 할 말이 없음 · mbtifinder.com';
      const brandText = 'mbtifinder.com';
      const allText = [
        ownerBadge,
        rightTag,
        code,
        shortTitle,
        oneLiner,
        footerCta,
        storyCaption,
        brandText,
        '반반',
        'EISNTFJP0123456789%',
        ...strengths,
      ].join('');
      const fontData = await loadKoreanFont(allText);

      if (layoutType === 'story') {
        return new ImageResponse(
          (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                height: '100%',
                backgroundColor: theme.pastelBg,
                fontFamily: fontData ? '"Noto Sans KR", sans-serif' : 'sans-serif',
                padding: '230px 72px 290px 72px',
              }}
            >
              {/* 상단 헤더 */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18 }}>
                  <div
                    style={{
                      display: 'flex',
                      backgroundColor: '#ffffff',
                      color: theme.badgeText,
                      fontSize: 28,
                      fontWeight: 700,
                      padding: '10px 26px',
                      borderRadius: 999,
                      border: `2px solid ${theme.accent}33`,
                    }}
                  >
                    {ownerBadge}
                  </div>
                  {borderlineCount >= 2 && (
                    <div
                      style={{
                        display: 'flex',
                        backgroundColor: '#FEF3C7',
                        color: '#92400E',
                        fontSize: 24,
                        fontWeight: 700,
                        padding: '10px 22px',
                        borderRadius: 999,
                      }}
                    >
                      희귀 하이브리드
                    </div>
                  )}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 20,
                    color: '#111827',
                  }}
                >
                  <div style={{ display: 'flex', fontSize: 108, fontWeight: 700, letterSpacing: -2, lineHeight: 1 }}>
                    {code}
                  </div>
                  <div style={{ display: 'flex', fontSize: 46, fontWeight: 700, color: theme.accent }}>
                    {shortTitle}
                  </div>
                </div>
              </div>

              {/* 중앙 캐릭터 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 496,
                  height: 496,
                  borderRadius: 64,
                  backgroundColor: '#ffffff',
                  padding: 8,
                  boxShadow: '0 24px 60px rgba(17,24,39,0.10)',
                }}
              >
                {avatarUri ? (
                  <img
                    src={avatarUri}
                    alt={code}
                    width={480}
                    height={480}
                    style={{ width: 480, height: 480, objectFit: 'cover', borderRadius: 56 }}
                  />
                ) : (
                  <div style={{ display: 'flex', fontSize: 140 }}>{mbtiTypes[code]?.emoji || '✨'}</div>
                )}
              </div>

              {/* 중앙 하단 정보 카드 */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  width: '100%',
                  backgroundColor: 'rgba(255,255,255,0.96)',
                  borderRadius: 44,
                  padding: '38px 46px',
                  boxShadow: '0 18px 44px rgba(17,24,39,0.08)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    backgroundColor: theme.pastelBg,
                    color: '#1F2937',
                    fontSize: 34,
                    fontWeight: 700,
                    padding: '20px 28px',
                    borderRadius: 24,
                    marginBottom: 28,
                    textAlign: 'center',
                  }}
                >
                  {`"${oneLiner}"`}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 18, width: '100%' }}>
                  {axesRows.map((row) => (
                    <div key={row.key} style={{ display: 'flex', alignItems: 'center', width: '100%', gap: 18 }}>
                      <div
                        style={{
                          display: 'flex',
                          width: 112,
                          fontSize: 28,
                          fontWeight: 700,
                          color: '#111827',
                          justifyContent: 'flex-start',
                        }}
                      >
                        {`${row.winLetter} ${row.winPct}%`}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flex: 1,
                          height: 24,
                          borderRadius: 999,
                          backgroundColor: '#F3F4F6',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            width: `${row.winPct}%`,
                            height: '100%',
                            borderRadius: 999,
                            backgroundColor: theme.accent,
                          }}
                        />
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          width: 96,
                          fontSize: 22,
                          fontWeight: 700,
                          color: row.isBorderline ? '#D97706' : '#6B7280',
                          justifyContent: 'flex-end',
                        }}
                      >
                        {row.isBorderline ? '반반' : `${row.loseLetter} ${row.losePct}%`}
                      </div>
                    </div>
                  ))}
                </div>

                {strengths.length > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'center', gap: 14, marginTop: 26 }}>
                    {strengths.map((s) => (
                      <div
                        key={s}
                        style={{
                          display: 'flex',
                          backgroundColor: theme.badgeBg,
                          color: theme.badgeText,
                          fontSize: 24,
                          fontWeight: 700,
                          padding: '10px 24px',
                          borderRadius: 999,
                        }}
                      >
                        {`#${s}`}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 하단 캡션 / 링크 스티커 존 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '100%',
                  border: `3px dashed ${theme.accent}66`,
                  backgroundColor: 'rgba(255,255,255,0.72)',
                  borderRadius: 28,
                  padding: '22px 32px',
                  fontSize: 26,
                  fontWeight: 700,
                  color: '#374151',
                }}
              >
                {storyCaption}
              </div>
            </div>
          ),
          {
            width: 1080,
            height: 1920,
            fonts: fontData ? [{ name: 'Noto Sans KR', data: fontData, weight: 700, style: 'normal' }] : [],
          }
        );
      }

      // 기본 1200x630 공유 카드 (카카오톡 피드 / OG)
      return new ImageResponse(
        (
          <div
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              height: '100%',
              backgroundColor: theme.pastelBg,
              fontFamily: fontData ? '"Noto Sans KR", sans-serif' : 'sans-serif',
              padding: '36px',
              gap: '28px',
            }}
          >
            {/* 좌측 42% 캐릭터 존 */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 452,
                height: 558,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 432,
                  height: 432,
                  borderRadius: 54,
                  backgroundColor: '#ffffff',
                  padding: 6,
                  boxShadow: '0 18px 42px rgba(17,24,39,0.10)',
                }}
              >
                {avatarUri ? (
                  <img
                    src={avatarUri}
                    alt={code}
                    width={420}
                    height={420}
                    style={{ width: 420, height: 420, objectFit: 'cover', borderRadius: 48 }}
                  />
                ) : (
                  <div style={{ display: 'flex', fontSize: 120 }}>{mbtiTypes[code]?.emoji || '✨'}</div>
                )}
              </div>
            </div>

            {/* 우측 58% 정보 패널 */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                width: 648,
                height: 558,
                backgroundColor: '#ffffff',
                borderRadius: 40,
                padding: '34px 44px',
                boxShadow: '0 14px 36px rgba(17,24,39,0.06)',
              }}
            >
              {/* 상단 배지 */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                <div
                  style={{
                    display: 'flex',
                    backgroundColor: theme.badgeBg,
                    color: theme.badgeText,
                    fontSize: 22,
                    fontWeight: 700,
                    padding: '8px 20px',
                    borderRadius: 999,
                  }}
                >
                  {ownerBadge}
                </div>
                <div
                  style={{
                    display: 'flex',
                    backgroundColor: borderlineCount >= 2 ? '#FEF3C7' : '#F3F4F6',
                    color: borderlineCount >= 2 ? '#92400E' : '#4B5563',
                    fontSize: 20,
                    fontWeight: 700,
                    padding: '8px 18px',
                    borderRadius: 999,
                  }}
                >
                  {rightTag}
                </div>
              </div>

              {/* 코드 + 유형명 + 한줄평 */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
                  <div style={{ display: 'flex', fontSize: 84, fontWeight: 700, color: '#111827', lineHeight: 1, letterSpacing: -2 }}>
                    {code}
                  </div>
                  <div style={{ display: 'flex', fontSize: 36, fontWeight: 700, color: theme.accent }}>
                    {shortTitle}
                  </div>
                </div>
                <div style={{ display: 'flex', fontSize: 27, fontWeight: 700, color: '#374151', lineHeight: 1.3 }}>
                  {`"${oneLiner}"`}
                </div>
              </div>

              {/* 4축 퍼센트 막대 */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%' }}>
                {axesRows.map((row) => (
                  <div key={row.key} style={{ display: 'flex', alignItems: 'center', width: '100%', gap: 14 }}>
                    <div style={{ display: 'flex', width: 92, fontSize: 24, fontWeight: 700, color: '#111827' }}>
                      {`${row.winLetter} ${row.winPct}%`}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flex: 1,
                        height: 20,
                        borderRadius: 999,
                        backgroundColor: '#F3F4F6',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          width: `${row.winPct}%`,
                          height: '100%',
                          borderRadius: 999,
                          backgroundColor: theme.accent,
                        }}
                      />
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        width: 82,
                        fontSize: 19,
                        fontWeight: 700,
                        color: row.isBorderline ? '#D97706' : '#6B7280',
                        justifyContent: 'flex-end',
                      }}
                    >
                      {row.isBorderline ? '반반' : `${row.loseLetter} ${row.losePct}%`}
                    </div>
                  </div>
                ))}
              </div>

              {/* 하단 CTA + 브랜드 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  paddingTop: 14,
                  borderTop: '2px solid #F3F4F6',
                }}
              >
                <div style={{ display: 'flex', fontSize: 23, fontWeight: 700, color: theme.accent }}>
                  {footerCta}
                </div>
                <div style={{ display: 'flex', fontSize: 21, fontWeight: 700, color: '#9CA3AF' }}>
                  {brandText}
                </div>
              </div>
            </div>
          </div>
        ),
        {
          width: 1200,
          height: 630,
          fonts: fontData ? [{ name: 'Noto Sans KR', data: fontData, weight: 700, style: 'normal' }] : [],
        }
      );
    }

    // 1. 2인 궁합 공유 카드
    if (mode === 'compatibility') {
      const a = (searchParams.get('a') || 'ENFJ').toUpperCase().slice(0, 4);
      const b = (searchParams.get('b') || 'INFP').toUpperCase().slice(0, 4);
      const score = (searchParams.get('score') || '95').slice(0, 3);
      const tier = (searchParams.get('tier') || '최고의 궁합').slice(0, 24);
      const typeA = mbtiTypes[a];
      const typeB = mbtiTypes[b];
      const scoreText = `${score}점`;
      const footerText = '연애 · 직장 · 갈등 대화법 분석 | MBTIFINDER.COM';
      const allText = `${a}${b}${typeA?.title || ''}${typeB?.title || ''}${tier}${scoreText}${footerText}x`;
      const fontData = await loadKoreanFont(allText);

      return new ImageResponse(
        (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              height: '100%',
              background: 'linear-gradient(135deg, #ffe4e6 0%, #f3e8ff 50%, #e0e7ff 100%)',
              fontFamily: fontData ? '"Noto Sans KR", sans-serif' : 'sans-serif',
              padding: '56px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(255,255,255,0.94)',
                borderRadius: 48,
                padding: '48px 64px',
                width: '100%',
                height: '100%',
                border: '4px solid rgba(255,255,255,0.8)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  background: '#ffe4e6',
                  color: '#be123c',
                  fontSize: 28,
                  fontWeight: 700,
                  padding: '10px 28px',
                  borderRadius: 999,
                  marginBottom: 24,
                }}
              >
                {tier}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 36,
                  marginBottom: 20,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div style={{ display: 'flex', fontSize: 64, fontWeight: 700, color: '#111827' }}>{a}</div>
                  <div style={{ display: 'flex', fontSize: 26, fontWeight: 700, color: '#6b7280', marginTop: 6 }}>
                    {typeA?.title || a}
                  </div>
                </div>
                <div style={{ display: 'flex', fontSize: 52, fontWeight: 700, color: '#ec4899' }}>x</div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div style={{ display: 'flex', fontSize: 64, fontWeight: 700, color: '#111827' }}>{b}</div>
                  <div style={{ display: 'flex', fontSize: 26, fontWeight: 700, color: '#6b7280', marginTop: 6 }}>
                    {typeB?.title || b}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', fontSize: 78, fontWeight: 700, color: '#db2777', marginBottom: 16 }}>
                {scoreText}
              </div>
              <div style={{ display: 'flex', fontSize: 24, fontWeight: 700, color: '#4b5563' }}>
                {footerText}
              </div>
            </div>
          </div>
        ),
        {
          width: 1200,
          height: 630,
          fonts: fontData ? [{ name: 'Noto Sans KR', data: fontData, weight: 700, style: 'normal' }] : [],
        }
      );
    }

    // 2. 친구 2인 궁합 초대 카드
    if (mode === 'invite') {
      const from = (searchParams.get('from') || 'INFP').toUpperCase().slice(0, 4);
      const name = (searchParams.get('name') || '').trim().slice(0, 12);
      const fromType = mbtiTypes[from];
      const senderLabel = name ? `${name}(${from})` : `${from}(${fromType?.title || 'MBTI'})`;
      const badgeLine = '2인 MBTI 궁합 초대장';
      const mainLine = `${senderLabel}님과 나의 궁합은 몇 점일까?`;
      const subLine = '지금 64문항 MBTI 검사하고 2인 궁합 리포트를 바로 확인하세요!';
      const ctaLine = '내 MBTI 검사하고 궁합 확인하기';
      const fontData = await loadKoreanFont(`${badgeLine}${mainLine}${subLine}${ctaLine}`);

      return new ImageResponse(
        (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              height: '100%',
              background: 'linear-gradient(135deg, #fbc2eb 0%, #a6c1ee 100%)',
              fontFamily: fontData ? '"Noto Sans KR", sans-serif' : 'sans-serif',
              padding: '56px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(255,255,255,0.94)',
                borderRadius: 48,
                padding: '52px 68px',
                width: '100%',
                height: '100%',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  background: '#fdf2f8',
                  color: '#db2777',
                  fontSize: 28,
                  fontWeight: 700,
                  padding: '10px 28px',
                  borderRadius: 999,
                  marginBottom: 28,
                  border: '2px solid #fbcfe8',
                }}
              >
                {badgeLine}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontSize: 52,
                  fontWeight: 700,
                  color: '#111827',
                  lineHeight: 1.3,
                  marginBottom: 22,
                }}
              >
                {mainLine}
              </div>
              <div style={{ display: 'flex', fontSize: 26, fontWeight: 700, color: '#4b5563', marginBottom: 36 }}>
                {subLine}
              </div>
              <div
                style={{
                  display: 'flex',
                  background: '#111827',
                  color: '#ffffff',
                  fontSize: 28,
                  fontWeight: 700,
                  padding: '18px 48px',
                  borderRadius: 999,
                }}
              >
                {ctaLine}
              </div>
            </div>
          </div>
        ),
        {
          width: 1200,
          height: 630,
          fonts: fontData ? [{ name: 'Noto Sans KR', data: fontData, weight: 700, style: 'normal' }] : [],
        }
      );
    }

    // 3. 개별 테스트 결과 공유 카드 (1200x630 & 인스타 스토리 1080x1920)
    if (mode === 'result') {
      const testTitle = (searchParams.get('testTitle') || '심리테스트 결과').slice(0, 40);
      const resultTitle = (searchParams.get('resultTitle') || '나의 성격유형').slice(0, 40);
      const subtitle = (searchParams.get('subtitle') || '너는 어떤 유형이 나올까?').slice(0, 60);
      const nick = sanitizeNickname(searchParams.get('n'));
      const rawAccent = (searchParams.get('accent') || '').trim();
      const rawBg = (searchParams.get('bg') || '').trim();
      const accent = /^#[0-9a-fA-F]{6}$/.test(rawAccent) ? rawAccent : '#db2777';
      const bg = /^#[0-9a-fA-F]{6}$/.test(rawBg) ? rawBg : '#fdf2f8';

      const tetoParam = searchParams.get('teto');
      const parsedTeto = tetoParam !== null && tetoParam !== '' ? Number(tetoParam) : NaN;
      const tetoPct =
        Number.isFinite(parsedTeto) && parsedTeto >= 0 && parsedTeto <= 100
          ? Math.round(parsedTeto)
          : null;
      const egenPct = tetoPct !== null ? 100 - tetoPct : null;

      const traits = (searchParams.get('traits') || '')
        .split('|')
        .map((s) => s.trim().slice(0, 20))
        .filter(Boolean)
        .slice(0, 3);

      const ownerBadge = nick ? `${nick}님의 결과` : testTitle;
      const shareBadge = nick ? `${nick}님의 ${testTitle}` : testTitle;
      const storyFooter = '너는 뭐 나올 것 같아? · mbtifinder.com';
      const ctaPill = '나도 해보고 비교하기 →';
      const brand = 'mbtifinder.com';
      const barLabels = tetoPct !== null ? `테토 ${tetoPct}% 에겐 ${egenPct}%` : '';
      const fontData = await loadKoreanFont(
        [
          ownerBadge,
          shareBadge,
          testTitle,
          resultTitle,
          subtitle,
          storyFooter,
          ctaPill,
          brand,
          barLabels,
          '#',
          ...traits,
        ].join('')
      );

      if (layoutType === 'story') {
        return new ImageResponse(
          (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                width: '100%',
                height: '100%',
                backgroundColor: bg,
                fontFamily: fontData ? '"Noto Sans KR", sans-serif' : 'sans-serif',
                padding: '220px 72px 260px 72px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  height: '100%',
                  backgroundColor: 'rgba(255,255,255,0.96)',
                  borderRadius: 56,
                  padding: '84px 64px',
                  boxShadow: '0 24px 60px rgba(17,24,39,0.08)',
                  textAlign: 'center',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
                  <div
                    style={{
                      display: 'flex',
                      backgroundColor: bg,
                      color: accent,
                      fontSize: 32,
                      fontWeight: 700,
                      padding: '12px 32px',
                      borderRadius: 999,
                      border: `2px solid ${accent}33`,
                    }}
                  >
                    {ownerBadge}
                  </div>
                  {nick && (
                    <div style={{ display: 'flex', fontSize: 30, fontWeight: 700, color: '#6b7280' }}>
                      {testTitle}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    width: '100%',
                    gap: 34,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      fontSize: 82,
                      fontWeight: 700,
                      color: '#111827',
                      lineHeight: 1.2,
                      textAlign: 'center',
                    }}
                  >
                    {resultTitle}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      backgroundColor: bg,
                      color: '#1f2937',
                      fontSize: 34,
                      fontWeight: 700,
                      padding: '22px 34px',
                      borderRadius: 28,
                      lineHeight: 1.35,
                      width: '100%',
                    }}
                  >
                    {subtitle}
                  </div>

                  {tetoPct !== null && egenPct !== null && (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        width: '100%',
                        gap: 16,
                        marginTop: 8,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          width: '100%',
                          height: 44,
                          borderRadius: 999,
                          overflow: 'hidden',
                          backgroundColor: '#f3f4f6',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            width: `${tetoPct}%`,
                            height: '100%',
                            backgroundColor: '#2563eb',
                          }}
                        />
                        <div
                          style={{
                            display: 'flex',
                            width: `${egenPct}%`,
                            height: '100%',
                            backgroundColor: '#ec4899',
                          }}
                        />
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          width: '100%',
                          fontSize: 32,
                          fontWeight: 700,
                        }}
                      >
                        <div style={{ display: 'flex', color: '#2563eb' }}>{`테토 ${tetoPct}%`}</div>
                        <div style={{ display: 'flex', color: '#db2777' }}>{`에겐 ${egenPct}%`}</div>
                      </div>
                    </div>
                  )}

                  {traits.length > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        gap: 14,
                        width: '100%',
                        marginTop: 8,
                      }}
                    >
                      {traits.map((t, i) => (
                        <div
                          key={i}
                          style={{
                            display: 'flex',
                            backgroundColor: '#f3f4f6',
                            color: '#374151',
                            fontSize: 28,
                            fontWeight: 700,
                            padding: '12px 24px',
                            borderRadius: 999,
                          }}
                        >
                          {`#${t}`}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#111827',
                    color: '#ffffff',
                    fontSize: 30,
                    fontWeight: 700,
                    padding: '22px 44px',
                    borderRadius: 999,
                  }}
                >
                  {storyFooter}
                </div>
              </div>
            </div>
          ),
          {
            width: 1080,
            height: 1920,
            fonts: fontData ? [{ name: 'Noto Sans KR', data: fontData, weight: 700, style: 'normal' }] : [],
          }
        );
      }

      return new ImageResponse(
        (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              height: '100%',
              backgroundColor: bg,
              fontFamily: fontData ? '"Noto Sans KR", sans-serif' : 'sans-serif',
              padding: '44px 52px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                backgroundColor: 'rgba(255,255,255,0.96)',
                borderRadius: 44,
                padding: '46px 60px',
                width: '100%',
                height: '100%',
                boxShadow: '0 20px 50px rgba(17,24,39,0.08)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                <div
                  style={{
                    display: 'flex',
                    backgroundColor: bg,
                    color: accent,
                    fontSize: 26,
                    fontWeight: 700,
                    padding: '10px 26px',
                    borderRadius: 999,
                    border: `2px solid ${accent}33`,
                  }}
                >
                  {shareBadge}
                </div>
                <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#9ca3af' }}>
                  {brand}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 18, width: '100%' }}>
                <div style={{ display: 'flex', fontSize: 62, fontWeight: 700, color: '#111827', lineHeight: 1.2 }}>
                  {resultTitle}
                </div>
                <div style={{ display: 'flex', fontSize: 28, fontWeight: 700, color: '#4b5563', lineHeight: 1.35 }}>
                  {subtitle}
                </div>

                {tetoPct !== null && egenPct !== null && (
                  <div style={{ display: 'flex', flexDirection: 'column', width: '100%', gap: 10, marginTop: 6 }}>
                    <div
                      style={{
                        display: 'flex',
                        width: '100%',
                        height: 28,
                        borderRadius: 999,
                        overflow: 'hidden',
                        backgroundColor: '#f3f4f6',
                      }}
                    >
                      <div style={{ display: 'flex', width: `${tetoPct}%`, height: '100%', backgroundColor: '#2563eb' }} />
                      <div style={{ display: 'flex', width: `${egenPct}%`, height: '100%', backgroundColor: '#ec4899' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', fontSize: 24, fontWeight: 700 }}>
                      <div style={{ display: 'flex', color: '#2563eb' }}>{`테토 ${tetoPct}%`}</div>
                      <div style={{ display: 'flex', color: '#db2777' }}>{`에겐 ${egenPct}%`}</div>
                    </div>
                  </div>
                )}

                {traits.length > 0 && (
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 4 }}>
                    {traits.map((t, i) => (
                      <div
                        key={i}
                        style={{
                          display: 'flex',
                          backgroundColor: '#f3f4f6',
                          color: '#374151',
                          fontSize: 22,
                          fontWeight: 700,
                          padding: '8px 20px',
                          borderRadius: 999,
                        }}
                      >
                        {`#${t}`}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                <div style={{ display: 'flex', fontSize: 24, fontWeight: 700, color: '#6b7280' }}>
                  {brand}
                </div>
                <div
                  style={{
                    display: 'flex',
                    backgroundColor: '#111827',
                    color: '#ffffff',
                    fontSize: 24,
                    fontWeight: 700,
                    padding: '14px 32px',
                    borderRadius: 999,
                  }}
                >
                  {ctaPill}
                </div>
              </div>
            </div>
          </div>
        ),
        {
          width: 1200,
          height: 630,
          fonts: fontData ? [{ name: 'Noto Sans KR', data: fontData, weight: 700, style: 'normal' }] : [],
        }
      );
    }

    // 4. 기본 테스트 카드 (?testId=...)
    const testId = searchParams.get('testId');
    if (!testId) {
      return new ImageResponse(
        (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              height: '100%',
              background: 'linear-gradient(135deg, #fbc2eb 0%, #a6c1ee 100%)',
              fontSize: 56,
              fontWeight: 700,
              color: '#111827',
            }}
          >
            MBTI Finder
          </div>
        ),
        { width, height }
      );
    }

    const testInfo = await getTestById(testId);
    if (!testInfo?.is_available) {
      return new ImageResponse(
        (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', backgroundColor: '#fff', fontSize: 40 }}>
            Test Not Found
          </div>
        ),
        { width: 1200, height: 630 }
      );
    }

    const sub = testInfo.subtitle || '나만의 특별한 성향 알아보기';
    const brand = 'MBTIFINDER.COM';
    const fontData = await loadKoreanFont(`${testInfo.title}${sub}${brand}`);

    return new ImageResponse(
      (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: '100%',
            background: 'linear-gradient(135deg, #fbc2eb 0%, #a6c1ee 100%)',
            fontFamily: fontData ? '"Noto Sans KR", sans-serif' : 'sans-serif',
            padding: layoutType === 'story' ? '120px 80px' : '64px',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(255, 255, 255, 0.92)',
              borderRadius: layoutType === 'story' ? 80 : 48,
              padding: layoutType === 'story' ? '100px 60px' : '56px 72px',
              width: '100%',
              maxWidth: 960,
              border: '4px solid rgba(255,255,255,0.6)',
            }}
          >
            <div style={{ display: 'flex', color: '#ec4899', fontSize: layoutType === 'story' ? 36 : 28, fontWeight: 700, marginBottom: 20 }}>
              {sub}
            </div>
            <div style={{ display: 'flex', fontSize: layoutType === 'story' ? 72 : 60, fontWeight: 700, color: '#111827', lineHeight: 1.25 }}>
              {testInfo.title}
            </div>
            <div style={{ display: 'flex', marginTop: 40, fontSize: 24, fontWeight: 700, color: '#6b7280', letterSpacing: 2 }}>
              {brand}
            </div>
          </div>
        </div>
      ),
      {
        width,
        height,
        fonts: fontData ? [{ name: 'Noto Sans KR', data: fontData, weight: 700, style: 'normal' }] : [],
      }
    );
  } catch {
    return new Response('Failed to generate the image', { status: 500 });
  }
}
