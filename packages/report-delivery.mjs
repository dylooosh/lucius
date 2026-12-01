import{randomUUID}from'node:crypto';
export async function guardReportVersion(db,row){
 if(!row.payload.reportContext)return{allowed:true};
 return db.transaction(async tx=>{
  const owner=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[row.owner_id])).rows[0];
  if(Number(owner.version)===row.payload.ledgerVersion)return{allowed:true};
  const current=(await tx.query('SELECT state,payload FROM outbox WHERE owner_id=$1 AND id=$2 FOR UPDATE',[row.owner_id,row.id])).rows[0];
  if(!current||['uncertain','sent'].includes(current.state)||current.payload.bubbleDelivery?.parts.some(p=>['uncertain','sending'].includes(p.state)))return{allowed:false,reason:'report_delivery_uncertain'};
  const report=row.payload.reportContext;
  await tx.query("INSERT INTO jobs(owner_id,id,key,kind,payload,due_at) VALUES($1,$2,$3,'requested_update',$4,now()) ON CONFLICT DO NOTHING",[row.owner_id,randomUUID(),'refresh-report:'+row.id,{...report,sourceKey:row.key,partial:current.payload.bubbleDelivery?.parts.some(p=>p.state==='sent')===true}]);
  return{allowed:false,cancel:true,reason:'obsolete_report_regenerating'};
 });
}
