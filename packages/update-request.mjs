import{localDate,monthWindow}from'./finance.mjs';
// Route explicit report requests, not report discussions, schedule changes or
// quoted examples. This selects an action; GPT still writes every report.
export function requestedUpdateDate(message,{now=new Date()}={}){
 const text=String(message).trim().toLowerCase().replace(/[’']/g,'').replace(/check[- ]?in/g,'checkin').replace(/[?!.,]/g,'').replace(/\s+/g,' ');
 const subject='(?:(?:my|the|a|an|another|updated|new|regular) )*(?:(?:daily|spending|budget|financial) )?(?:checkin|update|summary|report)';
 const prefix='(?:(?:hey|hi)(?: lucius)? )?(?:please )?(?:(?:can|could|would) you (?:please )?)?(?:send|give|show|run|do)(?: me)? ';
 const direct=new RegExp('^(?:'+prefix+subject+'|'+subject+'|(?:whats|what is) my (?:(?:daily|spending|budget|financial) )?(?:checkin|update|summary|report)'+')(?: (?:for )?(today|yesterday|\\d{4}-\\d{2}-\\d{2}))?(?: (?:please|now|again|once more))?$').exec(text);
 if(!direct)return null;
 const today=localDate(now),target=direct[1];
 const date=target==='yesterday'?new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10):!target||target==='today'?today:target;
 try{monthWindow(date);}catch{return null;}
 return date<=today?date:null;
}
