import type { Metadata } from 'next';
import Script from 'next/script';
import { Inter } from 'next/font/google';
import './globals.css';
import Navigation from '@/components/Navigation';
import Footer from '@/components/Footer';
import { Toaster } from '@/components/ui/toaster';
import { getTests } from '@/lib/queries';

const inter = Inter({ subsets: ['latin'], display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://mbtifinder.com'),
  title: {
    default: 'MBTI 성격유형 검사 | 심리테스트 모음 - MBTI Finder',
    template: '%s | MBTI Finder',
  },
  description: '무료 64문항 정밀 MBTI 성격유형 검사, 16유형 백과·궁합, 테토-에겐 진단과 심리 칼럼을 한곳에서 만나보세요.',
  keywords: ['MBTI', '성격유형 검사', '심리테스트', 'MBTI 궁합', '연애 테스트', '성격 테스트', 'INFP', 'ENFJ', '호르몬 성격', '테토 에겐'],
  authors: [{ name: 'MBTI Finder' }],
  openGraph: {
    type: 'website',
    locale: 'ko_KR',
    siteName: 'MBTI Finder',
    title: 'MBTI 성격유형 검사 | 심리테스트 모음',
    description: '무료 64문항 정밀 MBTI 성격유형 검사, 16유형 백과·궁합, 테토-에겐 진단과 심리 칼럼을 한곳에서 만나보세요.',
  },
  twitter: {
    card: 'summary_large_image',
  },
  verification: {
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
      ? { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION }
      : {}),
    other: {
      'naver-site-verification': 'c3f5cd8a078f04143833a1c733cbba5e26a2b3a0',
    },
  },
};

const jsonLdWebSite = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'MBTI Finder',
  url: 'https://mbtifinder.com',
  description: '무료 64문항 MBTI 검사와 연애·성향 심리테스트, 16유형 백과와 궁합 분석을 제공하는 MBTI Finder.',
  inLanguage: 'ko',
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const allTests = await getTests().catch(() => []);
  const navTests = allTests
    .filter((t: any) => t.is_available !== false)
    .map((t: any) => ({
      id: t.id,
      category: t.category,
      title: t.title,
      subtitle: t.subtitle,
      emoji: t.emoji,
      href: t.href,
    }));

  return (
    <html lang="ko">
      <head>
        <link rel="preconnect" href="https://pagead2.googlesyndication.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://www.googletagmanager.com" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLdWebSite) }}
        />
        <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1176633482077881" crossOrigin="anonymous"></script>
      </head>
      <body className={inter.className}>
        <Script
          src="https://www.googletagmanager.com/gtag/js?id=G-D8R12Q412M"
          strategy="afterInteractive"
        />
        <Script id="ga4-init" strategy="afterInteractive">
          {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', 'G-D8R12Q412M');`}
        </Script>
        <div className="min-h-screen bg-[#F8F9FB] flex flex-col">
          <Navigation availableTests={navTests} />
          <main className="flex-grow">
            {children}
          </main>
          <Footer availableTests={navTests} />
        </div>
        <Toaster />
      </body>
    </html>
  );
}
