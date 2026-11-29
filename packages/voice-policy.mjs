// Only the current owner's explicit sign-off authorizes a normal hang-up.
// Model output, missing punctuation and a quiet microphone never authorize it.
export function ownerRequestedHangup(text){
 const value=String(text).trim().toLowerCase().replaceAll('’',"'").replace(/[.!]+$/,'').trim();
 const clauses=value.split(/[.!]+\s*/).filter(Boolean);
 if(clauses.length>1)return clauses.every(ownerRequestedHangup);
 if(/^(?:(?:can|could|would|will) you (?:please )?)(?:hang up|end (?:this|the) call)(?: please)?[?]?$/.test(value))return true;
 if(/[?]|\b(?:don't|do not|not yet|but|except|however|also|actually|wait|one more|what|why|how|when|where|which)\b/.test(value))return false;
 if(/^(?:please )?(?:hang up|end (?:this|the) call|you can hang up)(?: now| please)?$/.test(value))return true;
 if(/^(?:okay[, ]*|ok[, ]*|all ?right[, ]*|well[, ]*|i think )?(?:bye|goodbye|that's (?:all|it|everything)|that (?:is|should be) (?:all|it|everything)|i'm done|we're done|nothing else|no more questions)(?: for (?:now|today)| i (?:need|needed))?(?:[, ]+(?:thanks|thank you))?(?:[, ]+lucius|,\s*[a-z]{2,18})?$/.test(value))return true;
 return /^(?:okay[, ]*|ok[, ]*)?(?:thanks|thank you)[, ]+lucius$/.test(value);
}

export function voiceInputAction(event){
 if(event.ended)return 'ended';
 if(event.text?.trim())return 'message';
 return ['uncertain','unavailable'].includes(event.recognitionStatus)?'clarify':'listen';
}
