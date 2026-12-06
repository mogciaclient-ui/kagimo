export const publicPagePaths=['/','/help','/security'] as const;
export function isPublicPage(pathname:string){return (publicPagePaths as readonly string[]).includes(pathname);}
export const publicOrigin='https://kagimo.app';
export const privateRobots={index:false,follow:false,noarchive:true};
export const publicRobots={index:true,follow:true};
