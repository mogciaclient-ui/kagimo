import {HttpError} from './core';
export type StaffIdentity={user_id:string;role:string;products:unknown;auth_at:Date|string};
export type Capability='read'|'companies'|'contracts'|'invite'|'plans'|'staff';
const roles:Record<Capability,string[]>={read:['owner','manager','support','viewer'],companies:['owner','manager'],contracts:['owner','manager'],invite:['owner','manager','support'],plans:['owner'],staff:['owner']};
export function staffScope(staff:StaffIdentity):string[]|null{
 if(!Array.isArray(staff.products)||staff.products.some(p=>typeof p!=='string')||!roles.read.includes(staff.role)||staff.role==='owner'&&staff.products.length)throw new HttpError(403,'社員の権限設定を確認してください');
 return staff.products.length?staff.products:null;
}
export function authorizeStaff(staff:StaffIdentity,capability:Capability,product?:string){
 const scope=staffScope(staff);if(!roles[capability].includes(staff.role)||product&&scope&&!scope.includes(product))throw new HttpError(403,'この操作の権限がありません');
}
export function requireStaffFresh(staff:StaffIdentity){if(Date.now()-new Date(staff.auth_at).getTime()>600000)throw new HttpError(403,'もう一度本人確認してください','STAFF_REAUTH_REQUIRED');}
