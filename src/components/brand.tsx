import Link from 'next/link';
export function Brand({small=false}:{small?:boolean}){
 return <Link className={`brand ${small?'small':''}`} href="/" aria-label="kagimo. ホーム"><img src="/logo.svg" width="52" height="52" alt=""/><span>kagimo<span className="blue">.</span></span></Link>;
}
export function Footer(){return <footer><span>© {new Date().getFullYear()} MOGCIA</span><span>ひとつの鍵で、つながる</span><a href="/help">ヘルプ <span aria-hidden>↗</span></a></footer>;}
export function Mark({type='key'}:{type?:'key'|'phone'|'check'|'shield'|'arrow'}) {
 const paths={key:<><circle cx="7" cy="12" r="4"/><path d="M11 12h10m-5 0v4m4-4v3"/></>,phone:<><rect x="6" y="2" width="12" height="20"/><path d="M10 18h4"/></>,check:<path d="m5 12 4 4L19 6"/>,shield:<><path d="m12 2 8 3v7c0 5-8 10-8 10S4 17 4 12V5z"/><path d="m8 11 3 3 5-5"/></>,arrow:<path d="M4 12h16m-6-6 6 6-6 6"/>};
 return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" aria-hidden>{paths[type]}</svg>;
}
