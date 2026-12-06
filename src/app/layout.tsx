import type { Metadata } from 'next';
import './globals.css';
import './login-reference.css';
import './auth-reference.css';
import './public-pages.css';
import './staff.css';
import {privateRobots,publicOrigin} from '@/lib/public-pages';
export const metadata: Metadata={metadataBase:new URL(publicOrigin),title:{default:'kagimo.',template:'%s | kagimo.'},description:'MOGCIAのサービスに共通のログイン 使い方と安全のためのご案内',robots:privateRobots,icons:{icon:'/favicon.svg',apple:'/logo.svg'}};
export default function RootLayout({children}:{children:React.ReactNode}){
 return <html lang="ja"><head><link rel="preconnect" href="https://fonts.googleapis.com"/><link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous"/><link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet"/></head><body>{children}</body></html>;
}
