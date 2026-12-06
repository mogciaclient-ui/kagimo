import type {MetadataRoute} from 'next';
import {publicOrigin,publicPagePaths} from '@/lib/public-pages';
export default function sitemap():MetadataRoute.Sitemap{return publicPagePaths.map(path=>({url:`${publicOrigin}${path}`,changeFrequency:'monthly'}));}
