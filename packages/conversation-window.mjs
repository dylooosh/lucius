export async function conversationWindow(db,ownerId,{now=new Date().toISOString()}={}){
 const {rows}=await db.query(`WITH ordered AS (
 SELECT created_at,lag(created_at) OVER(ORDER BY created_at,id) AS previous_at
 FROM messages WHERE owner_id=$1 AND channel='text' AND created_at<=$2::timestamptz
 ) SELECT min(created_at) FILTER(WHERE previous_at IS NULL) AS first_at,
 max(created_at) FILTER(WHERE previous_at IS NULL OR created_at-previous_at>=interval '4 hours') AS started_at,
 max(created_at) AS last_at FROM ordered`,[ownerId,now]);
 const row=rows[0],last=row?.last_at?new Date(row.last_at).toISOString():null;
 const fresh=!last||Date.parse(now)-Date.parse(last)>=4*3600000;
 return{idleHours:4,startedAt:fresh?now:new Date(row.started_at).toISOString(),lastActivityAt:last,newAfterInactivity:fresh,basis:'saved_text_message_timestamps'};
}
