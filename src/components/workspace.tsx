'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {Brand,Mark} from './brand';
import {api} from '@/lib/client';
export function Workspace({children,admin=false,name='管理者',organization='ワークスペース'}:{children:React.ReactNode;admin?:boolean;name?:string;organization?:string}){
 const path=usePathname();const [mobileNav,setMobileNav]=useState(false);
 const items=admin?[['/admin','メンバー','01'],['/admin/devices','登録端末','02'],['/admin/history','ログインの履歴','03'],['/admin/settings','会社の設定','04']]:[['/account','マイページ','01']];
 useEffect(()=>{setMobileNav(false);},[path]);
 async function logout(){await api('logout',{});location.assign('/');}
 return <div className="workspace"><aside id="workspace-navigation" className={mobileNav?'open':''}><button className="sidebar-close" onClick={()=>setMobileNav(false)} aria-label="メニューを閉じる">×</button><Brand/><div className="workspace-org"><span className="eyebrow">{admin?'ADMIN CONSOLE':'MY ACCOUNT'}</span><strong>{organization}</strong></div><nav aria-label="会社の管理メニュー">{items.map(([href,label,n])=><Link key={href} onClick={()=>setMobileNav(false)} className={path===href?'active':''} href={href}><span>{n}</span>{label}<span className="nav-arrow">↗</span></Link>)}</nav><div className="sidebar-bottom"><div className="sidebar-note"><Mark type="shield"/><p>大切な仕事を、<br/>安全なつながりで</p></div><Link href="/staff">MOGCIAの管理画面 ↗</Link><a href="/help">ヘルプとサポート ↗</a><span className="tiny">© {new Date().getFullYear()} MOGCIA</span></div></aside><div className="workspace-body"><header className="workspace-header"><button className="menu-toggle" onClick={()=>setMobileNav(!mobileNav)} aria-label={mobileNav?"メニューを閉じる":"メニューを開く"} aria-controls="workspace-navigation" aria-expanded={mobileNav}>☰</button><span className="eyebrow">{admin?'WORKSPACE / ADMINISTRATION':'YOUR KAGIMO. ID'}</span><div className="user-menu"><span className="avatar">{name.slice(0,1)}</span><span>{name}</span><button onClick={logout}>ログアウト ↗</button></div></header><main className="workspace-main">{children}</main><div className="workspace-footer"><span>kagimo. by MOGCIA</span><span><i/> ひとつの鍵で、つながる</span></div></div></div>;
}
