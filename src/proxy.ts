import { NextResponse, type NextRequest } from 'next/server';

/**
 * 2026-11 애드센스 오버홀로 삭제된 레거시 콘텐츠는 404 대신 410 Gone으로 응답해
 * Google 색인에서 더 빨리 제거되도록 합니다.
 * - 블로그: ID ≤ LEGACY_MAX_BLOG_ID 중 LIVE_LEGACY_BLOG_IDS에 없는 글은 삭제된 글입니다.
 *   (신규 글은 auto-increment로 222 이상이므로 영향 없음. 레거시 글을 다시 공개하면 이 목록에 추가하세요.)
 */
const LEGACY_MAX_BLOG_ID = 221;
const LIVE_LEGACY_BLOG_IDS = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 58, 62, 63, 81, 86, 99, 118, 134, 154,
]);
const GONE_PATHS = new Set(['/socialMediaHabitsTest', '/stalkerReactionTest']);

function gone() {
  return new NextResponse(
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>삭제된 콘텐츠 | MBTI Finder</title></head><body style="font-family:sans-serif;text-align:center;padding:80px 20px"><h1>이 콘텐츠는 삭제되었습니다</h1><p>더 정확한 최신 콘텐츠로 개편되었습니다.</p><p><a href="/blog">심리 칼럼 보기</a> · <a href="/test">무료 MBTI 검사</a> · <a href="/">홈으로</a></p></body></html>',
    {
      status: 410,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-robots-tag': 'noindex',
      },
    }
  );
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (GONE_PATHS.has(pathname)) return gone();
  const match = pathname.match(/^\/blog\/(\d+)\/?$/);
  if (match) {
    const id = Number(match[1]);
    if (id <= LEGACY_MAX_BLOG_ID && !LIVE_LEGACY_BLOG_IDS.has(id)) return gone();
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/blog/:id', '/socialMediaHabitsTest', '/stalkerReactionTest'],
};
