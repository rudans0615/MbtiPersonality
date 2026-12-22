/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.mbtifinder.com' }],
        destination: 'https://mbtifinder.com/:path*',
        permanent: true,
      },
      { source: '/teto-egen-test', destination: '/teto-egen', permanent: true },
      { source: '/drunk-test', destination: '/drunk', permanent: true },
      { source: '/travelMood2023-test', destination: '/travelMood2023', permanent: true },
      { source: '/socialMediaHabitTest2024-test', destination: '/socialMediaHabitTest2024', permanent: true },
      { source: '/shoppingMoodTest1234-test', destination: '/shoppingMoodTest1234', permanent: true },
    ];
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'api-gateway.coupang.com' },
      { protocol: 'https', hostname: 'thumbnail6.coupangcdn.com' },
      { protocol: 'https', hostname: 'thumbnail7.coupangcdn.com' },
      { protocol: 'https', hostname: 'thumbnail8.coupangcdn.com' },
      { protocol: 'https', hostname: 'thumbnail9.coupangcdn.com' },
      { protocol: 'https', hostname: 'thumbnail10.coupangcdn.com' },
      { protocol: 'https', hostname: 'image9.coupangcdn.com' },
    ],
  },
};

export default nextConfig;
