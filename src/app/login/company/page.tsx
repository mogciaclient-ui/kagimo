import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {readInteraction} from '@/lib/interaction';
import {query} from '@/lib/db';
import {hash} from '@/lib/core';
import {signalAccess} from '@/lib/signal-access';
import {SignalCompanyChoice} from '@/components/signal-company-choice';
export const dynamic='force-dynamic';
export default async function Page(){
 const jar=await cookies(),uid=readInteraction(jar.get('kg_interaction')?.value);
 if(!uid)redirect('/login');
 const interaction=(await query("SELECT payload FROM oidc_store WHERE model='Interaction' AND id=$1 AND expires_at>now()",[uid])).rows[0]?.payload;
 if(interaction?.params?.client_id!==(process.env.SIGNAL_CLIENT_ID||'signal')||interaction?.params?.redirect_uri!==process.env.SIGNAL_REDIRECT_URI)redirect('/login');
 const session=(await query("SELECT s.user_id FROM sessions s JOIN credentials c ON c.id=s.credential_id AND c.user_id=s.user_id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.auth_at>now()-interval '60 seconds' AND c.revoked_at IS NULL",[hash(jar.get('kg_session')?.value||'')])).rows[0];
 const access=session?await signalAccess(session.user_id):null;
 if(!access)redirect('/login');
 return <SignalCompanyChoice organizations={access.organizations.map(o=>({id:o.id,name:o.name}))}/>;
}
