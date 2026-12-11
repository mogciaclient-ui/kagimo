import {NextRequest,NextResponse} from 'next/server';
export function proxy(req:NextRequest){
 const adminHost=new URL(process.env.ADMIN_ORIGIN||'https://admin.kagimo.app').host;
 if(process.env.NODE_ENV==='production'&&(req.nextUrl.pathname==='/staff'||req.nextUrl.pathname.startsWith('/staff/'))&&req.headers.get('host')!==adminHost){
  return NextResponse.redirect(new URL(`${req.nextUrl.pathname}${req.nextUrl.search}`,process.env.ADMIN_ORIGIN||'https://admin.kagimo.app'));
 }
 if(req.headers.get('host')===adminHost&&req.nextUrl.pathname==='/')return NextResponse.rewrite(new URL('/staff',req.url));
 return NextResponse.next();
}
export const config={matcher:['/','/staff/:path*']};
