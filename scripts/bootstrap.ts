import {transaction,closeDatabase} from '../src/lib/db';
import {hash,secret,origin} from '../src/lib/core';
import {sendInvitation} from '../src/lib/mail';
const [email,name,company]=process.argv.slice(2);
if(!email||!name||!company)throw new Error('Usage: npm run bootstrap -- email@example.com Name Company');
if(process.env.NODE_ENV==='production'&&!process.env.RESEND_API_KEY)throw new Error('RESEND_API_KEY is required in production');
const token=secret();
await transaction(async db=>{
 const existing=await db.query('SELECT 1 FROM memberships WHERE is_admin LIMIT 1');
 if(existing.rowCount)throw new Error('An administrator already exists. Use the administration screen.');
 const org=(await db.query('INSERT INTO organizations(name) VALUES($1) RETURNING id',[company])).rows[0];
 await db.query('INSERT INTO invitations(organization_id,email,name,roles,is_admin,token_hash) VALUES($1,$2,$3,$4,true,$5)',[org.id,email.toLowerCase(),name,JSON.stringify({signal:'owner'}),hash(token)]);
});
const link=`${origin}/invite#token=${token}`;
if(process.env.RESEND_API_KEY){await sendInvitation(email,name,company,link);console.log('Administrator invitation sent.');}
else if(process.env.NODE_ENV!=='production'){console.log('LOCAL DEVELOPMENT ONLY — administrator invitation (keep private):');console.log(link);}
else throw new Error('RESEND_API_KEY is required in production');
await closeDatabase();
