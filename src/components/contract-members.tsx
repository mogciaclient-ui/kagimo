'use client';
import {useEffect,useState} from 'react';
import {api,errorMessage} from '@/lib/client';
export function ContractMembers({contractId,members,manage}:{contractId:string;members:{id:string;name:string;email:string}[];manage:boolean}){
 const [users,setUsers]=useState<any[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{void api<any[]>(`staff/contract-members/${contractId}`).then(setUsers).catch(e=>setError(errorMessage(e)));},[contractId]);
 async function change(body:any){setBusy(true);setError('');try{setUsers(await api(`staff/contract-members/${contractId}`,body));}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 return <details><summary>利用者 {users.length}人</summary>{error?<p className="error" role="alert">{error}</p>:null}{users.map(u=><p key={u.user_id}>{u.name} · {u.email} · {u.role}{manage?<button className="text-button" disabled={busy} onClick={()=>void change({action:'remove',userId:u.user_id})}>利用者を削除</button>:null}</p>)}{manage?<form className="staff-form" onSubmit={e=>{e.preventDefault();void change({...Object.fromEntries(new FormData(e.currentTarget)),action:'add'});}}><label>会社のメンバー<select name="userId" required><option value="">選択してください</option>{members.filter(m=>!users.some(u=>u.user_id===m.id)).map(m=><option key={m.id} value={m.id}>{m.name} · {m.email}</option>)}</select></label><label>役割<select name="role"><option value="viewer">閲覧者</option><option value="editor">編集者</option><option value="approver">承認者</option><option value="owner">管理者</option></select></label><button className="secondary" disabled={busy}>利用者を追加</button><p className="tiny">利用者の変更には10分以内の本人確認が必要です</p></form>:null}</details>;
}
