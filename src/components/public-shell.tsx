import Link from 'next/link';
import {Brand} from './brand';
import shared from '../../content/public/shared.json';
export function PublicShell({active,children}:{active:'/'|'/help'|'/security';children:React.ReactNode}){
 return <div className="public-site"><a className="public-skip" href="#public-main">本文へ移動</a><header className="public-site-header"><div className="public-container public-header-inner"><Brand/><nav aria-label="公開ページ">{shared.navigation.map(item=><Link key={item.href} href={item.href} aria-current={active===item.href?'page':undefined}>{item.label}</Link>)}</nav></div></header><main id="public-main">{children}</main><footer className="public-site-footer"><div className="public-container public-footer-inner"><div><strong>{shared.operator}</strong><p>{shared.tagline}</p></div><nav aria-label="運営情報">{shared.footer.map(item=><a key={item.href} href={item.href}>{item.label}</a>)}</nav></div></footer></div>;
}
