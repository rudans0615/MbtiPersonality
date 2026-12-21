import { mbtiTypes } from '@/lib/customTests/mbtiTypes';
import type { MBTICode } from '@/lib/customTests/mbtiCompatibility';
import { SITE_URL } from '@/lib/siteConfig';
import type { MBTIAxesBreakdown, MBTIAxisScore } from '@/utils/mbtiCalculator';

export const MBTI_ASSET_VERSION = '1';

export type MbtiGroupKey = 'NT' | 'NF' | 'SJ' | 'SP';

export interface MbtiGroupTheme {
  key: MbtiGroupKey;
  label: string;
  accent: string;
  pastelBg: string;
  badgeBg: string;
  badgeText: string;
}

export const MBTI_GROUP_THEMES: Record<MbtiGroupKey, MbtiGroupTheme> = {
  NT: {
    key: 'NT',
    label: '분석가형',
    accent: '#4F46E5',
    pastelBg: '#EEF2FF',
    badgeBg: '#E0E7FF',
    badgeText: '#3730A3',
  },
  NF: {
    key: 'NF',
    label: '외교관형',
    accent: '#EC4899',
    pastelBg: '#FCE7F3',
    badgeBg: '#FCE7F3',
    badgeText: '#9D174D',
  },
  SJ: {
    key: 'SJ',
    label: '관리자형',
    accent: '#14B8A6',
    pastelBg: '#CCFBF1',
    badgeBg: '#CCFBF1',
    badgeText: '#115E59',
  },
  SP: {
    key: 'SP',
    label: '탐험가형',
    accent: '#F97316',
    pastelBg: '#FFEDD5',
    badgeBg: '#FFEDD5',
    badgeText: '#9A3412',
  },
};

export function getMbtiGroupKey(code: string): MbtiGroupKey {
  const upper = code.toUpperCase();
  if (upper[1] === 'N' && upper[2] === 'T') return 'NT';
  if (upper[1] === 'N' && upper[2] === 'F') return 'NF';
  if (upper[3] === 'J') return 'SJ';
  return 'SP';
}

export function getMbtiGroupTheme(code: string): MbtiGroupTheme {
  return MBTI_GROUP_THEMES[getMbtiGroupKey(code)];
}

export const MBTI_VIRAL_ONELINERS: Record<MBTICode, string> = {
  INTJ: '머릿속엔 이미 플랜D까지 있음',
  INTP: '생각은 완결인데 몸이 안 감',
  ENTJ: '답답해서 결국 내가 다 하게 됨',
  ENTP: '싸우자는 게 아니라 진짜 궁금함',
  INFJ: '표정은 평온한데 속은 퇴사 중',
  INFP: '낮에 한 말 새벽까지 복기 중',
  ENFJ: '남 기분 챙기다 내 기분 실종됨',
  ENFP: '벌여놓은 일만 벌써 시즌5',
  ISTJ: '변수는 사양함 예정대로 가자',
  ISFJ: '괜찮다면서 속으로 서운함 적립',
  ESTJ: '돌려 말하지 말고 결론부터 줘',
  ESFJ: '모임 총무는 안 정해도 내 몫',
  ISTP: '말은 짧은데 고쳐는 드립니다',
  ISFP: '약속 전날까지 갈까 말까 고민',
  ESTP: '고민할 시간에 일단 질러버림',
  ESFP: '분위기 무거우면 바로 개그 침',
};

export function getMbtiShortTitle(code: string): string {
  const upper = code.toUpperCase();
  if (upper === 'ENFP') return '활동가';
  return mbtiTypes[upper]?.title || upper;
}

export function getMbtiCharacterSrc(code: string): string {
  return `/og/types/${code.toUpperCase()}.jpg`;
}

export function sanitizeNickname(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, 10);
}

function defaultFirstPercent(code: string, index: number, firstLetter: string): number {
  return code[index]?.toUpperCase() === firstLetter ? 68 : 32;
}

export function serializeBreakdownToP(
  breakdown: MBTIAxesBreakdown | null | undefined,
  code: string
): string {
  const upper = code.toUpperCase();
  const e = breakdown ? Math.round(breakdown.EI.firstPercent) : defaultFirstPercent(upper, 0, 'E');
  const s = breakdown ? Math.round(breakdown.SN.firstPercent) : defaultFirstPercent(upper, 1, 'S');
  const t = breakdown ? Math.round(breakdown.TF.firstPercent) : defaultFirstPercent(upper, 2, 'T');
  const j = breakdown ? Math.round(breakdown.JP.firstPercent) : defaultFirstPercent(upper, 3, 'J');
  return [e, s, t, j]
    .map((n) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 50)))
    .join(',');
}

function buildParsedAxis<A extends 'E' | 'S' | 'T' | 'J', B extends 'I' | 'N' | 'F' | 'P'>(
  first: A,
  second: B,
  firstLabel: string,
  secondLabel: string,
  firstPercent: number,
  winner: A | B
): MBTIAxisScore {
  const clamped = Math.max(0, Math.min(100, Math.round(firstPercent)));
  return {
    first,
    second,
    firstLabel,
    secondLabel,
    firstPercent: clamped,
    secondPercent: 100 - clamped,
    winner,
    isBorderline: clamped >= 45 && clamped <= 55,
  };
}

export function parseBreakdownFromParams(code: string, pRaw?: string | null): MBTIAxesBreakdown {
  const upper = code.toUpperCase();
  const parts = (pRaw || '').split(',').map((v) => v.trim());
  const pick = (idx: number, firstLetter: string): number => {
    const fallback = defaultFirstPercent(upper, idx, firstLetter);
    if (parts.length !== 4 || !/^\d{1,3}$/.test(parts[idx] || '')) return fallback;
    const n = Number(parts[idx]);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };

  return {
    EI: buildParsedAxis('E', 'I', '외향 (E)', '내향 (I)', pick(0, 'E'), upper[0] === 'E' ? 'E' : 'I'),
    SN: buildParsedAxis('S', 'N', '감각 (S)', '직관 (N)', pick(1, 'S'), upper[1] === 'S' ? 'S' : 'N'),
    TF: buildParsedAxis('T', 'F', '사고 (T)', '감정 (F)', pick(2, 'T'), upper[2] === 'T' ? 'T' : 'F'),
    JP: buildParsedAxis('J', 'P', '판단 (J)', '인식 (P)', pick(3, 'J'), upper[3] === 'J' ? 'J' : 'P'),
  };
}

export function countBorderlineAxes(breakdown: MBTIAxesBreakdown): number {
  return [breakdown.EI, breakdown.SN, breakdown.TF, breakdown.JP].filter((a) => a.isBorderline).length;
}

export function buildPersonalSharePath(options: {
  code: string;
  breakdown?: MBTIAxesBreakdown | null;
  p?: string;
  nickname?: string;
}): string {
  const upper = options.code.toUpperCase();
  const pStr = options.p || serializeBreakdownToP(options.breakdown, upper);
  const params = new URLSearchParams({ c: upper, p: pStr });
  const nick = sanitizeNickname(options.nickname);
  if (nick) params.set('n', nick);
  return `/r?${params.toString()}`;
}

export function buildPersonalShareUrl(options: {
  code: string;
  breakdown?: MBTIAxesBreakdown | null;
  p?: string;
  nickname?: string;
}): string {
  return `${SITE_URL}${buildPersonalSharePath(options)}`;
}

export function buildMbtiOgUrl(options: {
  code: string;
  p: string;
  nickname?: string;
  layoutType?: 'share' | 'story';
}): string {
  const upper = options.code.toUpperCase();
  const params = new URLSearchParams({
    mode: 'mbti',
    c: upper,
    p: options.p,
  });
  const nick = sanitizeNickname(options.nickname);
  if (nick) params.set('n', nick);
  if (options.layoutType === 'story') params.set('type', 'story');
  params.set('v', MBTI_ASSET_VERSION);
  return `${SITE_URL}/api/og?${params.toString()}`;
}
