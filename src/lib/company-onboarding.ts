import {randomUUID} from 'node:crypto';
import {query,transaction} from './db';
import {assert,hash,secret,origin} from './core';
import {authorizeStaff,type StaffIdentity} from './staff-policy';
import {sendInvitation} from './mail';

export async function createCustomerCompany(actor:StaffIdentity,input:Record<string,unknown>,send=sendInvitation){
 authorizeStaff(actor,'companies');
 const product=String(input.productId||'signal');authorizeStaff(actor,'contracts',product);
 const name=typeof input.name==='string'?input.name.trim():'',contact=typeof input.adminName==='string'?input.adminName.trim():'',email=typeof input.adminEmail==='string'?input.adminEmail.trim().toLowerCase():'';
 const note=typeof input.note==='string'?input.note.trim():'';
 assert(name.length>0&&name.length<=200&&contact.length>0&&contact.length<=100&&email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&note.length<=1000,'会社名・管理者の名前・メールを確認してください');
 assert((await query('SELECT 1 FROM products WHERE id=$1',[product])).rowCount,'プロダクトを確認してください');
 const token=secret();
 const org=await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,487005))',[email]);
  assert(!(await db.query('SELECT 1 FROM users WHERE email=$1',[email])).rowCount,'登録済みメールの別会社への追加はできません。所属会社を確認してください',409);
  assert(!(await db.query('SELECT 1 FROM invitations WHERE email=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()',[email])).rowCount,'このメールには有効な招待があります。所属会社を確認してください',409);
  const org=(await db.query('INSERT INTO organizations(name,contact_name,note,created_by) VALUES($1,$2,$3,$4) RETURNING *',[name,contact,note,actor.user_id])).rows[0];
  await db.query('INSERT INTO organization_contract_integrations(organization_id,product_id) VALUES($1,$2)',[org.id,product]);
  if(product==='signal'){
   // Reserve the administrator identity now; invite only after Signal provisioning succeeds.
   const userId=randomUUID();await db.query('INSERT INTO users(id,name,email) VALUES($1,$2,$3)',[userId,contact,email]);
   const member=(await db.query('INSERT INTO memberships(organization_id,user_id,is_admin) VALUES($1,$2,true) RETURNING id',[org.id,userId])).rows[0];
   await db.query("INSERT INTO product_roles(membership_id,product,role) VALUES($1,'signal','owner')",[member.id]);
   await db.query('INSERT INTO signal_login_access(user_id,organization_id) VALUES($1,$2)',[userId,org.id]);
  }else{
   await db.query('INSERT INTO invitations(organization_id,email,name,is_admin,roles,token_hash,invited_by) VALUES($1,$2,$3,true,$4,$5,$6)',[org.id,email,contact,JSON.stringify({[product]:'owner'}),hash(token),actor.user_id]);
  }
  await db.query("INSERT INTO audit_logs(action,user_id,organization_id,target,after_value) VALUES('staff.organization_created',$1,$2,$3,$4)",[actor.user_id,org.id,org.id,JSON.stringify({...org,invitationDeferred:product==='signal'})]);return org;
 });
 if(product==='signal')return {organization:org,invitationDeferred:true};
 try{await send(email,contact,name,`${origin}/invite#token=${token}`);}catch{await query('UPDATE invitations SET revoked_at=now(),delivery_failed=true WHERE token_hash=$1',[hash(token)]);return {organization:org,mailFailed:true};}
 return {organization:org};
}
