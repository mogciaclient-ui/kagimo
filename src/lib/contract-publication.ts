
// Audit records are append-only. A pause/resume (including a lapse in dates or
// replacement contract) must permanently invalidate previously queued posts.
export async function publicationEpoch(db:{query:(sql:string,values?:unknown[])=>Promise<{rows:any[]}>},organization:string,product:string){
 const result=await db.query(`SELECT COALESCE(max(id),0)::text AS epoch FROM audit_logs
 WHERE organization_id=$1 AND product_id=$2 AND action IN ('staff.subscription_state','staff.subscription_updated') AND (
 before_value IS NULL OR before_value='null'::jsonb OR before_value->>'status'<>'active' OR after_value->>'status'<>'active'
 OR (before_value->>'ends_on')::date < (created_at AT TIME ZONE 'Asia/Tokyo')::date
 OR after_value->>'starts_on'>before_value->>'starts_on'
 OR (after_value->>'ends_on' IS NOT NULL AND (before_value->>'ends_on' IS NULL OR after_value->>'ends_on'<before_value->>'ends_on')))`,[organization,product]);
 return result.rows[0].epoch as string;
}
