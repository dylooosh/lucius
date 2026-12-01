// Focus obvious read-only turns without another model call. The ledger still
// computes all financial facts; transaction/reconciliation work keeps full data.
export function focusVoiceContext(context,refs,{message,voiceSession}){
 const text=String(message).trim();
 const social=voiceSession.mayEndCall===true||voiceSession.phase==='recognition_uncertain'||(voiceSession.phase==='opening'&&voiceSession.ownerRequested===true);
 const direct=/^(?:(?:hey|hi)[, ]+)?(?:what(?:['’]s| is| are)|how much|tell me|remind me)\b/i.test(text);
 const topic=/\b(?:budget|monthly allocation|spending target|balance|due date|minimum payment|monthly plan)\b/i.test(text);
 const detailed=/\b(?:transactions?|purchases?|charges?|merchants?|refunds?|(?:un)?reconcil\w*|(?:un)?classif\w*|categor\w*|rule|change\w*|updat\w*|set|save|why|which|where|bought|spent|recent|unresolved|transfers?|paid|paycheck|income|yesterday|previous|history|if|would|should|could|afford|forecast|explain)\b|last (?:week|month)/i.test(text);
 const summary=voiceSession.phase==='conversation'&&direct&&topic&&!detailed&&(text.match(/\?/g)||[]).length<=1;
 if(social){
  return {mode:'social',refs:{},context:{ownerGuidelines:context.ownerGuidelines,conversationContext:context.conversationContext,channel:'voice',voiceSession,channelCapabilities:context.channelCapabilities,committedChange:context.committedChange,history:(context.currentVoiceHistory||context.history).slice(-4)}};
 }
 if(summary){
  const counts={};for(const event of context.events)counts[event.severity]=(counts[event.severity]||0)+1;
  const {insights,...coreFacts}=context.facts;
  const facts=Object.hasOwn(context.facts,'insights')?coreFacts:context.facts;
  return {mode:'summary',refs:Object.fromEntries(Object.entries(refs).filter(([key])=>!key.startsWith('question.')&&!key.startsWith('report.'))),context:{...context,facts,questions:[],openQuestionCount:context.questions.length,events:[],eventCounts:counts,recentTransactions:[],annotations:[]}};
 }
 return {mode:'full',context,refs};
}
