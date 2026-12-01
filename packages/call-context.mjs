// Present owned, persisted call activity without exposing transport internals.
// A running job proves an attempt is in progress, never that the phone answered.
import{isImmediateCallRequest}from'./requested-calls.mjs';
export async function recentCallActivity(db,owner,{now=new Date().toISOString()}={}){
 const rows=(await db.query(`SELECT j.state,j.lease_until,c.state AS session_state,
  m.created_at AS requested_at,m.content,outcome.detail AS outcome
  FROM messages m LEFT JOIN jobs j ON j.owner_id=m.owner_id AND m.id=j.payload->>'messageId' AND j.kind='requested_call'
  LEFT JOIN call_sessions c ON c.owner_id=j.owner_id AND c.id=j.payload->>'callSessionId'
  LEFT JOIN LATERAL (SELECT detail FROM audit_log a WHERE a.owner_id=j.owner_id
   AND a.source_id=j.id AND a.action='requested_call_outcome' ORDER BY a.created_at DESC LIMIT 1) outcome ON true
  WHERE m.owner_id=$1 AND m.channel='text' AND m.direction='inbound' AND m.provider_key LIKE 'linq:%'
  AND m.created_at>=$2::timestamptz-interval '24 hours'
  AND m.created_at<=$2::timestamptz+interval '1 minute'
  ORDER BY m.created_at DESC LIMIT 50`,[owner,now])).rows;
 return rows.filter(row=>isImmediateCallRequest(row.content)).slice(0,5).map(row=>{
  let status='unconfirmed',connected=null;
  if(!row.state)status='not_started';
  else if(row.state==='cancelled')status='cancelled';
  else if(row.outcome?.held==='expired_request')status='expired';
  else if(row.outcome?.held==='cancelled_request')status='cancelled';
  else if(row.outcome?.held==='previous_dispatch_uncertain')status='unconfirmed';
  else if(row.outcome?.connected===true){connected=true;status=row.outcome.held?'interrupted':'completed';}
  else if(row.outcome?.connected===false&&['call_not_connected','call_unavailable'].includes(row.outcome.held)){connected=false;status='not_connected';}
  else if(row.state==='running'&&Date.parse(row.lease_until)>Date.parse(now)){
   status=row.session_state==='connected'?'connected':'in_progress';
   if(status==='connected')connected=true;
  }
  else if(row.state==='queued')status=Date.parse(now)-Date.parse(row.requested_at)>300000?'expired':'queued';
  else if(row.state==='held')status='held';
  return {requestedAt:row.requested_at,status,connected};
 });
}
