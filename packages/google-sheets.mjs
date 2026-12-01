import{SignJWT,importPKCS8}from'jose';

const API='https://sheets.googleapis.com/v4/spreadsheets/';
const TOKEN='https://oauth2.googleapis.com/token';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Only the Sheets scope; access to any given file must be granted separately.
export class GoogleSheets {
 constructor({credentials,spreadsheetId,fetcher=fetch}){
  if(credentials?.type!=='service_account'||!/^[-a-z0-9]+@[-a-z0-9.]+\.iam\.gserviceaccount\.com$/.test(credentials.client_email||'')||typeof credentials.private_key!=='string'||!/^[A-Za-z0-9_-]{20,100}$/.test(spreadsheetId||''))throw Error('invalid_sheets_configuration');
  this.credentials=credentials;this.id=spreadsheetId;this.fetcher=fetcher;this.token=null;
 }
 async json(url,options){
  for(let attempt=0;;attempt++){
   const r=await this.fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(25000)});
   if([429,500,502,503,504].includes(r.status)&&attempt<3){await r.body?.cancel();await wait(1000*2**attempt);continue;}
   if(!r.ok){await r.body?.cancel();throw Error('sheets_http_'+r.status);}
   const reader=r.body.getReader(),chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>12*1024*1024){await reader.cancel();throw Error('sheets_response_too_large');}chunks.push(value);}
   return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
 }
 async accessToken(){
  if(this.token&&this.token.expiresAt>Date.now()+60000)return this.token.value;
  const key=await importPKCS8(this.credentials.private_key,'RS256');
  const assertion=await new SignJWT({scope:'https://www.googleapis.com/auth/spreadsheets'}).setProtectedHeader({alg:'RS256',typ:'JWT'}).setIssuer(this.credentials.client_email).setAudience(TOKEN).setIssuedAt().setExpirationTime('5m').sign(key);
  const token=await this.json(TOKEN,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
  if(typeof token.access_token!=='string'||!Number.isFinite(token.expires_in)||token.expires_in<=0)throw Error('invalid_sheets_token');
  this.token={value:token.access_token,expiresAt:Date.now()+token.expires_in*1000};return this.token.value;
 }
 async request(suffix='',options={}){return this.json(API+this.id+suffix,{...options,headers:{authorization:'Bearer '+await this.accessToken(),'content-type':'application/json'}});}
 metadata(){return this.request('?fields=sheets(properties,tables(tableId,name,range))');}
 async readTransactions(rowCount){
  if(!Number.isInteger(rowCount)||rowCount<7||rowCount>25000)throw Error('invalid_sheets_grid');
  const params=new URLSearchParams({ranges:'Transactions!B6:R'+rowCount,includeGridData:'true',fields:'sheets(data(rowData(values(userEnteredValue))))'});
  const rows=(await this.request('?'+params)).sheets?.[0]?.data?.[0]?.rowData||[];
  return{headers:(rows[0]?.values||[]).map(c=>c.userEnteredValue?.stringValue||''),rows:rows.slice(1)};
 }
 batch(requests){return this.request(':batchUpdate',{method:'POST',body:JSON.stringify({requests})});}
}
