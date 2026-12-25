// A successful worker exit alone cannot establish delivery. Use persisted
// state, never automatic replay, to surface stuck or ambiguous dispatches.
export async function checkDeliveryHealth(db,owner){
 const row=(await db.query("SELECT 1 FROM provider_health WHERE owner_id=$1 AND provider='alert_delivery' AND checked_at>now()-interval '2 minutes'",[owner])).rows[0];
 if(row)return;
 const {rows}=await db.query(`SELECT
 EXISTS(SELECT FROM jobs j JOIN questions q ON q.id=j.question_id AND q.owner_id=j.owner_id
 WHERE j.owner_id=$1 AND j.kind='event_text' AND q.state='open' AND
 ((j.state='held' AND j.payload ? 'workerFailure') OR (j.state IN ('queued','running') AND j.due_at<now()-interval '5 minutes'))) AS overdue,
 EXISTS(SELECT FROM outbox o WHERE o.owner_id=$1 AND o.state='uncertain' AND (o.payload ? 'alert' OR o.payload ? 'follow')) AS uncertain,
 EXISTS(SELECT FROM provider_health WHERE owner_id=$1 AND provider='backup_restore' AND (status='failed' OR checked_at<now()-interval '36 hours')) AS recovery`,[owner]);
 const issues=Object.keys(rows[0]).filter(k=>rows[0][k]);
 const saved=await db.query(`INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class)
 VALUES($1,'alert_delivery',$2,now(),$3) ON CONFLICT(owner_id,provider) DO UPDATE SET status=excluded.status,checked_at=now(),error_class=excluded.error_class RETURNING status`,[owner,issues.length?'degraded':'healthy',issues.join(',')||null]);
 if(issues.length&&saved.rows.length)console.warn(JSON.stringify({deliveryHealth:issues}));
 return issues;
}
