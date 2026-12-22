import { SITE_URL } from '@/lib/siteConfig';
import { sanitizeNickname } from './mbtiViralMeta';

export { sanitizeNickname };

export interface ViralTheme {
  pastelBg: string;
  accent: string;
  badgeBg: string;
  badgeText: string;
  challengeVerb: string;
}

export const TETO_EGEN_VIRAL_META: Record<
  string,
  {
    oneLiner: string;
    pastelBg: string;
    accent: string;
    badgeBg: string;
    badgeText: string;
    bestCode: string;
  }
> = {
  TETO_M: {
    oneLiner: '말보다 행동이 먼저, 고민은 3초 컷 직진 본능',
    pastelBg: '#EFF6FF',
    accent: '#2563EB',
    badgeBg: '#DBEAFE',
    badgeText: '#1E40AF',
    bestCode: 'EGEN_F',
  },
  TETO_F: {
    oneLiner: '기다리지 않고 직접 판을 뒤집는 걸크러시 직진형',
    pastelBg: '#FEF2F2',
    accent: '#DC2626',
    badgeBg: '#FEE2E2',
    badgeText: '#991B1B',
    bestCode: 'TETO_M',
  },
  EGEN_M: {
    oneLiner: '말투 하나에도 온도를 읽는 다정함의 정석',
    pastelBg: '#F5F3FF',
    accent: '#7C3AED',
    badgeBg: '#EDE9FE',
    badgeText: '#5B21B6',
    bestCode: 'TETO_F',
  },
  EGEN_F: {
    oneLiner: '부드러움 속에 단단한 취향이 숨어있는 감성파',
    pastelBg: '#FDF2F8',
    accent: '#DB2777',
    badgeBg: '#FCE7F3',
    badgeText: '#9D174D',
    bestCode: 'TETO_M',
  },
};

export function getGenericTestTheme(testId: string): ViralTheme {
  switch (String(testId || '').toLowerCase()) {
    case 'hogu':
      return {
        pastelBg: '#FFF1F2',
        accent: '#E11D48',
        badgeBg: '#FFE4E6',
        badgeText: '#9F1239',
        challengeVerb: '연애 호구력',
      };
    case 'dopamine':
      return {
        pastelBg: '#F5F3FF',
        accent: '#7C3AED',
        badgeBg: '#EDE9FE',
        badgeText: '#5B21B6',
        challengeVerb: '도파민 중독도',
      };
    case 'sbti':
      return {
        pastelBg: '#ECFDF5',
        accent: '#059669',
        badgeBg: '#D1FAE5',
        badgeText: '#065F46',
        challengeVerb: 'SBTI 성향',
      };
    default:
      return {
        pastelBg: '#FDF2F8',
        accent: '#DB2777',
        badgeBg: '#FCE7F3',
        badgeText: '#9D174D',
        challengeVerb: '유형 결과',
      };
  }
}

export function clampTetoPercent(
  raw: string | number | null | undefined,
  fallback = 50
): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function buildPersonalTestShareUrl({
  testId,
  code,
  tetoPct,
  nickname,
}: {
  testId: string;
  code: string;
  tetoPct?: number | null;
  nickname?: string | null;
}): string {
  const params = new URLSearchParams({
    t: String(testId || '').trim(),
    code: String(code || '').trim(),
  });
  if (typeof tetoPct === 'number' && Number.isFinite(tetoPct)) {
    params.set('p', String(clampTetoPercent(tetoPct)));
  }
  const cleanNick = sanitizeNickname(nickname);
  if (cleanNick) {
    params.set('n', cleanNick);
  }
  return `${SITE_URL}/r?${params.toString()}`;
}

export function buildResultStoryOgUrl({
  testTitle,
  resultTitle,
  subtitle,
  nickname,
  tetoPct,
  traits,
  accent,
  bg,
  layoutType = 'share',
}: {
  testId?: string;
  testTitle: string;
  resultTitle: string;
  subtitle?: string | null;
  nickname?: string | null;
  tetoPct?: number | null;
  traits?: string[];
  accent?: string;
  bg?: string;
  layoutType?: 'share' | 'story';
}): string {
  const params = new URLSearchParams({
    mode: 'result',
    type: layoutType,
    testTitle: String(testTitle || '심리테스트').slice(0, 40),
    resultTitle: String(resultTitle || '나의 결과').slice(0, 40),
  });
  if (subtitle) {
    params.set('subtitle', String(subtitle).slice(0, 60));
  }
  const cleanNick = sanitizeNickname(nickname);
  if (cleanNick) {
    params.set('n', cleanNick);
  }
  if (typeof tetoPct === 'number' && Number.isFinite(tetoPct)) {
    params.set('teto', String(clampTetoPercent(tetoPct)));
  }
  if (Array.isArray(traits) && traits.length > 0) {
    const cleanTraits = traits
      .map((t) => String(t || '').trim().slice(0, 20))
      .filter(Boolean)
      .slice(0, 3);
    if (cleanTraits.length > 0) {
      params.set('traits', cleanTraits.join('|'));
    }
  }
  if (accent && /^#[0-9a-fA-F]{6}$/.test(accent)) {
    params.set('accent', accent);
  }
  if (bg && /^#[0-9a-fA-F]{6}$/.test(bg)) {
    params.set('bg', bg);
  }
  return `${SITE_URL}/api/og?${params.toString()}`;
}
