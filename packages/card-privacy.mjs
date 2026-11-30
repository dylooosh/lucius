export function cardSafeText(value){
 return String(value).replace(/\b(?:\d[ -]?){12,18}\d\b/g,'[card number omitted]').replace(/(?:\.{2,}|…)\s*\d{4}\b/g,'').replace(/\b(?:credit\s*)?card\s*[:#-]?\s*\d{4}\b/gi,'card').replace(/(?:[xX*•]{2,}[\s-]*)\d{4}\b/g,'').replace(/\b(?:ending(?:\s+in)?|last\s+(?:four|4)(?:\s+digits)?|card\s*(?:number|no\.?|#))\s*[:#-]?\s*\d{4}\b/gi,'').replace(/\b((?:Chase|Capital One|Discover|American Express|Amex|Wells Fargo|Citi|Visa|Mastercard)[A-Za-z '-]{0,60})\s*[(\[]?\d{4}[)\]]?/gi,'$1').replace(/[ \t]{2,}/g,' ').trim();
}
export function cardSafeLabel(value){return cardSafeText(value).replace(/\s*[(\[]?\d{4}[)\]]?\s*$/,'').trim();}
export function cardSafeContext(value,key=''){
 if(value instanceof Date)return value.toISOString();
 if(typeof value==='string')return /^(?:label|name)$/.test(key)?cardSafeLabel(value):cardSafeText(value);
 if(Array.isArray(value))return value.map(v=>cardSafeContext(v));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,cardSafeContext(v,k)]));
 return value;
}
