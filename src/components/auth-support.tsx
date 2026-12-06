import Link from 'next/link';
import shared from '../../content/public/shared.json';
export function AuthSupport(){return <nav className="auth-support-links" aria-label="使い方と安全のご案内">{shared.authLinks.map(link=><Link key={link.href} href={link.href}>{link.label}</Link>)}</nav>;}
