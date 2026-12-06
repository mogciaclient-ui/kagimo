'use client';
import {useEffect,useState} from 'react';
import {api,errorMessage} from '@/lib/client';
type Employee={user_id:string;name:string;email:string;role:string;status:string;products:string[]};
type Product={id:string;name:string};
function EmployeeForm({person,products,onSave}:{person?:Employee;products:Product[];onSave:(body:unknown)=>Promise<void>}){
 const [role,setRole]=useState(person?.role||'viewer'),[restricted,setRestricted]=useState(Boolean(person?.products.length)),[selected,setSelected]=useState(person?.products||[]),[busy,setBusy]=useState(false);
 return <form className="panel staff-form" onSubmit={async event=>{event.preventDefault();if(busy)return;const form=new FormData(event.currentTarget);setBusy(true);try{await onSave({userId:person?.user_id,email:form.get('email'),role,status:form.get('status')||'active',products:role==='owner'||!restricted?[]:selected});}finally{setBusy(false);}}}><h2>{person?.name||'登録済みのkagimo. IDを社員に追加'}</h2>{person?<p>{person.email}</p>:<label>登録したメールアドレス<input name="email" type="email" required/></label>}<label>権限<select value={role} onChange={e=>{setRole(e.target.value);if(e.target.value==='owner')setRestricted(false);}}>{['owner','manager','support','viewer'].map(role=><option key={role} value={role}>{role}</option>)}</select></label><label>状態<select name="status" defaultValue={person?.status||'active'}><option value="active">有効</option><option value="suspended">停止</option></select></label><fieldset><legend>担当プロダクト</legend><label className="staff-checkbox"><input type="checkbox" checked={!restricted} disabled={role==='owner'} onChange={e=>setRestricted(!e.target.checked)}/>すべてのプロダクト</label>{role!=='owner'&&restricted?products.map(product=><label className="staff-checkbox" key={product.id}><input type="checkbox" checked={selected.includes(product.id)} onChange={e=>setSelected(e.target.checked?[...selected,product.id]:selected.filter(id=>id!==product.id))}/>{product.name}</label>):null}</fieldset><p className="tiny">ownerはすべての操作、managerは会社と契約の管理、supportは閲覧と管理者の再招待、viewerは閲覧のみです</p><button className="secondary" disabled={busy||restricted&&!selected.length}>{person?'変更する':'社員を追加'}</button></form>;
}
export function StaffRoster({products,loginURL}:{products:Product[];loginURL:string}){
 const [employees,setEmployees]=useState<Employee[]>([]),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function load(){try{setEmployees(await api('staff/staff'));}catch(e){setError(errorMessage(e));}}
 useEffect(()=>{void load();},[]);
 async function save(body:unknown){setError('');setNotice('');try{await api('staff/staff',body);await load();setNotice('社員の設定を保存しました');}catch(e){setError(errorMessage(e));}}
 return <><h1>MOGCIAの社員</h1>{error?<p className="error" role="alert">{error} <a href={loginURL}>本人確認へ</a></p>:null}{notice?<p className="success" role="status">{notice}</p>:null}{employees.map(person=><EmployeeForm key={`${person.user_id}:${person.role}:${person.status}:${person.products.join(',')}`} person={person} products={products} onSave={save}/>)}<EmployeeForm products={products} onSave={save}/></>;
}
