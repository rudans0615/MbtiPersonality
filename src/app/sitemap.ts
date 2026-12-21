import type { MetadataRoute } from 'next';
import { getTests, getBlogPostSummaries } from '@/lib/queries';
import { mbtiTypes } from '@/lib/customTests/mbtiTypes';
import { IS_ALL_COMPATIBILITY_INDEXED } from '@/lib/siteConfig';
import { CURATED_PAIR_KEYS, getAllCanonicalPairs } from '@/lib/customTests/mbtiCompatibility';

export const revalidate = 3600;

const CONTENT_UPDATED = new Date('2026-12-21');

function parseKoreanDate(dateStr?: string | null): Date {
  if (!dateStr) return new Date('2026-09-01');
  const m = dateStr.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
  if (!m) return new Date('2026-09-01');
  return new Date(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`);
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://mbtifinder.com';

  const [activeTests, activeBlogPosts] = await Promise.all([
    getTests().catch(() => []),
    getBlogPostSummaries().catch(() => []),
  ]);

  const availableTests = (activeTests || []).filter((t: any) => t.is_available !== false);

  const latestPostDate = (activeBlogPosts || []).reduce<Date>((latest, post) => {
    const d = parseKoreanDate(post.date);
    return d > latest ? d : latest;
  }, CONTENT_UPDATED);

  const staticPages: MetadataRoute.Sitemap = [
    { url: baseUrl, lastModified: latestPostDate, changeFrequency: 'daily', priority: 1.0 },
    { url: `${baseUrl}/test`, lastModified: new Date('2026-09-12'), changeFrequency: 'weekly', priority: 0.9 },
    { url: `${baseUrl}/type`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${baseUrl}/compatibility`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${baseUrl}/blog`, lastModified: latestPostDate, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/about`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/contact`, lastModified: new Date('2026-09-12'), changeFrequency: 'monthly', priority: 0.4 },
    { url: `${baseUrl}/privacy`, lastModified: CONTENT_UPDATED, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/terms`, lastModified: new Date('2025-06-27'), changeFrequency: 'yearly', priority: 0.3 },
  ];

  // 16가지 MBTI 유형 백과 페이지
  const typePages: MetadataRoute.Sitemap = Object.keys(mbtiTypes).map((code) => ({
    url: `${baseUrl}/type/${code}`,
    lastModified: CONTENT_UPDATED,
    changeFrequency: 'monthly' as const,
    priority: 0.8,
  }));

  // 활성 테스트 페이지 (중복 /test 제외)
  const seenUrls = new Set(staticPages.map((p) => p.url));
  const testPages: MetadataRoute.Sitemap = availableTests
    .filter((test) => test.href && !seenUrls.has(`${baseUrl}${test.href}`))
    .map((test) => ({
      url: `${baseUrl}${test.href}`,
      lastModified: CONTENT_UPDATED,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    }));

  // 정예 심리 칼럼 페이지
  const blogPages: MetadataRoute.Sitemap = (activeBlogPosts || []).map((post) => ({
    url: `${baseUrl}/blog/${post.id}`,
    lastModified: parseKoreanDate(post.date),
    changeFrequency: 'monthly' as const,
    priority: 0.7,
  }));

  // MBTI 궁합 페이지 (옵션 A: 핵심 32쌍 우선 색인, 승인 후 환경변수로 136쌍 개방)
  const pairKeys = IS_ALL_COMPATIBILITY_INDEXED ? getAllCanonicalPairs() : CURATED_PAIR_KEYS;
  const compatibilityPages: MetadataRoute.Sitemap = pairKeys.map((pair) => ({
    url: `${baseUrl}/compatibility/${pair}`,
    lastModified: CONTENT_UPDATED,
    changeFrequency: 'monthly' as const,
    priority: 0.8,
  }));

  return [...staticPages, ...typePages, ...compatibilityPages, ...testPages, ...blogPages];
}
