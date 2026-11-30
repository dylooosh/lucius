const verbs='(?:saved|updated|changed|scheduled|cancelled|canceled|recorded|marked|deferred)';
export function hasUncommittedCompletion(text){
 let value=String(text);
 value=value.replace(new RegExp('\\b(?:not|never|haven[’\x27]t|hasn[’\x27]t|wasn[’\x27]t|isn[’\x27]t)\\s+(?:been\\s+)?'+verbs+'\\b','gi'),'');
 value=value.replace(new RegExp('\\b(?:nothing|no\\s+(?:transfer|payment|reminder|change|record|rule)s?)\\s+(?:(?:has|have|is|are|was|were)\\s+)?(?:been\\s+)?'+verbs+'\\b','gi'),'');
 value=value.replace(new RegExp('\\b(?:if|suppose)\\s+(?:i|we)\\s+(?:had\\s+)?'+verbs+'\\b','gi'),'');
 if(new RegExp('\\b(?:i|we)(?:[’\x27]ve|\\s+have)?\\s+(?:(?:just|already|now|successfully)\\s+)?'+verbs+'\\b','i').test(value))return true;
 if(new RegExp('(?:^|[.!?]\\s+)'+verbs+'(?:[.!]|$|\\s+(?:your|the|that|those|this|a|an|it|them)\\b)','i').test(value))return true;
 return new RegExp('\\b(?:your|the|that|this)\\s+(?:budget|reminder|answer|note|category|rule|goal|setting|proposal|record|schedule|plan|change)\\s+(?:is|are|was|were|has been|have been)\\s+(?:(?:now|just)\\s+)?'+verbs+'\\b','i').test(value);
}
export function hasForbiddenFinancialAction(text){
 return /\b(?:i|we)(?:['’]ve|['’]ll|\s+(?:have|will|can))?\s+(?:(?:just|already|successfully)\s+)?(?:transfer(?:red)?|pay|paid|purchase(?:d)?|buy|bought|sell|sold|trade(?:d)?|freeze|froze|frozen)\b/i.test(String(text));
}
