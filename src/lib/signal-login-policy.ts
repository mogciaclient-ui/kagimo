export function signalLoginAllowed(subject:string,env:NodeJS.ProcessEnv=process.env){
 const allowed=(env.SIGNAL_LOGIN_ALLOWED_SUBJECTS||'').split(',').map(s=>s.trim()).filter(Boolean);
 return allowed.length?allowed.includes(subject):env.NODE_ENV!=='production';
}
