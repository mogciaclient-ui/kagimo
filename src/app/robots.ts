import type {MetadataRoute} from 'next';
import {publicOrigin} from '@/lib/public-pages';
export default function robots():MetadataRoute.Robots{return {rules:{userAgent:'*',allow:'/',disallow:['/api/','/oidc/','/interaction/']},sitemap:`${publicOrigin}/sitemap.xml`};}
