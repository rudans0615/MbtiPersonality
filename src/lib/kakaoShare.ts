import { KAKAO_JS_KEY, SITE_URL } from '@/lib/siteConfig';

export const KAKAO_SDK_URL = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js';

interface KakaoLink {
  mobileWebUrl: string;
  webUrl: string;
}

interface KakaoSDK {
  init: (appKey: string) => void;
  isInitialized: () => boolean;
  Share?: {
    sendDefault: (settings: {
      objectType: 'feed';
      content: {
        title: string;
        description: string;
        imageUrl: string;
        link: KakaoLink;
      };
      buttons: Array<{
        title: string;
        link: KakaoLink;
      }>;
    }) => void;
  };
}

export interface KakaoShareButton {
  title: string;
  url: string;
}

export interface KakaoShareOptions {
  title: string;
  description: string;
  imageUrl: string;
  linkUrl: string;
  buttons?: KakaoShareButton[];
}

function getKakaoGlobal(): KakaoSDK | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Kakao?: KakaoSDK }).Kakao;
}

function initKakao(kakao: KakaoSDK): boolean {
  try {
    if (!kakao.isInitialized()) {
      kakao.init(KAKAO_JS_KEY);
    }
    return kakao.isInitialized();
  } catch {
    return false;
  }
}

let loadPromise: Promise<boolean> | null = null;

export function loadKakao(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }

  if (!KAKAO_JS_KEY) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[kakaoShare] NEXT_PUBLIC_KAKAO_JS_KEY 미설정 — 링크 복사로 폴백합니다.');
    }
    return Promise.resolve(false);
  }

  const existing = getKakaoGlobal();
  if (existing && initKakao(existing)) {
    return Promise.resolve(true);
  }

  if (loadPromise) return loadPromise;

  loadPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok) loadPromise = null;
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), 5000);

    const onLoad = () => {
      const kakao = getKakaoGlobal();
      finish(Boolean(kakao && initKakao(kakao)));
    };

    const onError = () => finish(false);

    let script = document.querySelector<HTMLScriptElement>(
      `script[src="${KAKAO_SDK_URL}"]`
    );

    if (script) {
      script.addEventListener('load', onLoad, { once: true });
      script.addEventListener('error', onError, { once: true });
      const kakao = getKakaoGlobal();
      if (kakao) onLoad();
      return;
    }

    script = document.createElement('script');
    script.src = KAKAO_SDK_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    document.head.appendChild(script);
  });

  return loadPromise;
}

export async function shareToKakao(options: KakaoShareOptions): Promise<boolean> {
  const ready = await loadKakao();
  if (!ready) return false;

  const kakao = getKakaoGlobal();
  if (!kakao?.Share?.sendDefault) return false;

  const { title, description, imageUrl, linkUrl } = options;
  const rawButtons =
    options.buttons && options.buttons.length > 0
      ? options.buttons.slice(0, 2)
      : [{ title: '결과 보기', url: linkUrl }];

  try {
    kakao.Share.sendDefault({
      objectType: 'feed',
      content: {
        title,
        description,
        imageUrl,
        link: {
          mobileWebUrl: linkUrl,
          webUrl: linkUrl,
        },
      },
      buttons: rawButtons.map((btn) => ({
        title: btn.title,
        link: {
          mobileWebUrl: btn.url,
          webUrl: btn.url,
        },
      })),
    });
    return true;
  } catch {
    return false;
  }
}

export function buildResultOgUrl(
  testTitle: string,
  resultTitle: string,
  subtitle?: string
): string {
  const params = new URLSearchParams({
    mode: 'result',
    testTitle,
    resultTitle,
  });
  if (subtitle) params.set('subtitle', subtitle);
  return `${SITE_URL}/api/og?${params.toString()}`;
}

export function buildCompatibilityOgUrl(
  a: string,
  b: string,
  score: number,
  tier: string
): string {
  const params = new URLSearchParams({
    mode: 'compatibility',
    a,
    b,
    score: String(score),
    tier,
  });
  return `${SITE_URL}/api/og?${params.toString()}`;
}

export function buildInviteOgUrl(from: string, name?: string): string {
  const params = new URLSearchParams({
    mode: 'invite',
    from,
  });
  if (name) params.set('name', name);
  return `${SITE_URL}/api/og?${params.toString()}`;
}
