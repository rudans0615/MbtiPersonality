import { NextRequest, NextResponse } from 'next/server';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_REDIRECTS = 2;
const FETCH_TIMEOUT_MS = 8000;

const ALLOWED_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function isIpOrLocalhost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (h.includes(':')) return true;
  return false;
}

function isAllowedImageHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (isIpOrLocalhost(h)) return false;
  if (
    h === 'api-gateway.coupang.com' ||
    h === 'coupangcdn.com' ||
    h.endsWith('.coupangcdn.com') ||
    h === 'coupang.com' ||
    h.endsWith('.coupang.com')
  ) {
    return true;
  }
  if (process.env.NODE_ENV !== 'production' && h === 'via.placeholder.com') {
    return true;
  }
  return false;
}

function validateAllowedImageUrl(rawUrl: string): URL | null {
  if (!rawUrl || rawUrl.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (!isAllowedImageHost(parsed.hostname)) return null;
  return parsed;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const imageUrl = searchParams.get('url');

  if (!imageUrl) {
    return NextResponse.json({ error: 'url is required' }, { status: 400 });
  }

  let currentUrl = validateAllowedImageUrl(imageUrl);
  if (!currentUrl) {
    return NextResponse.json({ error: 'Image host not allowed' }, { status: 403 });
  }

  try {
    let response: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1',
          'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
          Referer: 'https://www.coupang.com/',
          'Sec-Fetch-Dest': 'image',
          'Sec-Fetch-Mode': 'no-cors',
          'Sec-Fetch-Site': 'cross-site',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        if (hop === MAX_REDIRECTS) {
          return NextResponse.json({ error: 'Image host not allowed' }, { status: 403 });
        }
        const location = response.headers.get('location');
        if (!location) {
          return NextResponse.json({ error: 'Failed to load image' }, { status: 502 });
        }
        const nextUrl = validateAllowedImageUrl(new URL(location, currentUrl).toString());
        if (!nextUrl) {
          return NextResponse.json({ error: 'Image host not allowed' }, { status: 403 });
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      return NextResponse.json({ error: 'Failed to load image' }, { status: 502 });
    }

    const rawType = response.headers.get('content-type') || '';
    const baseType = rawType.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_CONTENT_TYPES.has(baseType)) {
      return NextResponse.json({ error: 'Unsupported media type' }, { status: 415 });
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const parsedLen = Number(contentLengthHeader);
      if (Number.isFinite(parsedLen) && parsedLen > MAX_IMAGE_BYTES) {
        return NextResponse.json({ error: 'Image too large' }, { status: 413 });
      }
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: 'Image too large' }, { status: 413 });
    }

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': baseType === 'image/jpg' ? 'image/jpeg' : baseType,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=43200',
      },
    });
  } catch (error) {
    console.error('Image proxy error:', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Failed to load image' }, { status: 502 });
  }
}
