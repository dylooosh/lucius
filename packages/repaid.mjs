// Call under the ledger's owner lock. Membership is metadata, never another credit.
export async function linkRepaidCredit(tx,{owner,transactionId,transactionIds=[transactionId],groupId,version}){
 if(!groupId)return;
 const groups=(await tx.query("SELECT id,definition FROM rules WHERE owner_id=$1 AND revoked_at IS NULL AND definition->>'action'='reimbursement_group' FOR UPDATE",[owner])).rows;
 const group=groups.find(g=>g.id===groupId);
 if(!group||groups.some(g=>g.id!==groupId&&transactionIds.some(id=>g.definition.credits.includes(id))))throw Error('invalid_repayment_group');
 const d=group.definition;
 const additions=transactionIds.filter(id=>!d.credits.includes(id));
 if(!additions.length)return;
 const ids=[...d.purchases,...d.credits,...additions];
 const rows=(await tx.query("SELECT t.data,(SELECT a.purpose FROM transaction_annotations a WHERE a.owner_id=t.owner_id AND a.transaction_id=t.id ORDER BY version DESC LIMIT 1) AS purpose FROM transactions t WHERE owner_id=$1 AND id=ANY($2::text[])",[owner,ids])).rows;
 if(!d.purchases.length||rows.length!==ids.length||new Set(rows.map(r=>r.data.id)).size!==ids.length)throw Error('invalid_repayment_group');
 let net=0;
 for(const {data:t,purpose} of rows){
  const purchase=d.purchases.includes(t.id);
  if(t.removed||t.pending||t.currency!=='USD'||!Number.isSafeInteger(t.amountCents)||(purchase? t.amountCents<=0||purpose&&purpose!=='spending':t.amountCents>=0||purpose!=='refund'))throw Error('invalid_repayment_group');
  net+=t.amountCents;
 }
 if(net<0)throw Error('repayment_exceeds_purchase');
 const definition={...d,credits:[...d.credits,...additions]};
 await tx.query("UPDATE rules SET definition=$3,version=$4 WHERE owner_id=$1 AND id=$2",[owner,groupId,definition,version]);
 await tx.query("INSERT INTO rule_revisions(owner_id,rule_id,version,definition) VALUES($1,$2,$3,$4)",[owner,groupId,version,definition]);
}
