import {query} from './db';
export function signalLoginAllowed(subject:string,env:NodeJS.ProcessEnv=process.env){
 const allowed=(env.SIGNAL_LOGIN_ALLOWED_SUBJECTS||'').split(',').map(s=>s.trim()).filter(Boolean);
 return allowed.length?allowed.includes(subject):env.NODE_ENV!=='production';
}

export async function signalLoginAuthorized(subject:string){
 const row=(await query('SELECT a.enabled,a.sync_status,f.status AS staff_status FROM signal_login_access a LEFT JOIN staff f ON f.user_id=a.user_id WHERE a.user_id=$1',[subject])).rows[0];
 return row?row.enabled&&row.sync_status==='ready'&&(!row.staff_status||row.staff_status==='active'):signalLoginAllowed(subject);
}
