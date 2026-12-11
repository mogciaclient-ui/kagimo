import type { NextConfig } from 'next';
const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  async rewrites(){return [
    ...['authorize','token','userinfo','jwks','logout'].map(path=>({source:`/${path}`,destination:`/api/identity/${path}`})),
    {source:'/oidc/:path*',destination:'/api/identity/oidc/:path*'},
    {source:'/.well-known/:path*',destination:'/api/identity/.well-known/:path*'},
    {source:'/interaction/:path*',destination:'/api/identity/interaction/:path*'},
  ];},
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
    ] }];
  },
};
export default config;
