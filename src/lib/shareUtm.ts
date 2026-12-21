import { SITE_URL } from '@/lib/siteConfig';

export type ShareSource = 'kakao' | 'native' | 'x' | 'instagram' | 'copy';

/** 자사 도메인 링크에만 공유 UTM을 붙입니다. 기존 utm_* 값은 덮어씁니다. */
export function withShareUtm(
  url: string,
  source: ShareSource,
  campaign: string,
  content?: string
): string {
  try {
    const u = new URL(url, SITE_URL);
    if (u.origin !== new URL(SITE_URL).origin) return url;
    u.searchParams.set('utm_source', source);
    u.searchParams.set('utm_medium', 'share');
    u.searchParams.set('utm_campaign', campaign);
    if (content) u.searchParams.set('utm_content', content);
    else u.searchParams.delete('utm_content');
    return u.toString();
  } catch {
    return url;
  }
}

/** URL 경로에서 캠페인명 추출: /teto-egen → teto-egen, /x/results → x, /test·/type/* → mbti, / → home */
export function campaignFromUrl(url: string): string {
  try {
    const seg = new URL(url, SITE_URL).pathname.split('/').filter(Boolean)[0] || 'home';
    if (seg === 'test' || seg === 'type' || seg === 'results') return 'mbti';
    return seg;
  } catch {
    return 'unknown';
  }
}
