// An uncertain provider outcome is held for reconciliation, never blindly retried.
export async function deliverOne(db, transport, { enabled = false } = {}) {
  if (!enabled) return {disabled:true};
  const row=await db.transaction(async tx=>{
    const found=(await tx.query("SELECT * FROM outbox WHERE state='queued' ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1")).rows[0];
    if (!found) return null;
    await tx.query("UPDATE outbox SET state='sending' WHERE owner_id=$1 AND id=$2",[found.owner_id,found.id]);
    return found;
  });
  if (!row) return {empty:true};
  try {
    const result=await transport.send({key:row.key,channel:row.channel,payload:row.payload});
    if (!result?.id) throw new Error('missing_delivery_identity');
    await db.query("UPDATE outbox SET state='sent',provider_id=$3 WHERE owner_id=$1 AND id=$2",[row.owner_id,row.id,result.id]);
    return {sent:true};
  } catch {
    await db.query("UPDATE outbox SET state='uncertain' WHERE owner_id=$1 AND id=$2",[row.owner_id,row.id]);
    return {uncertain:true};
  }
}
export async function recoverInterruptedSends(db) {
  await db.query("UPDATE outbox SET state='uncertain' WHERE state='sending'");
}
