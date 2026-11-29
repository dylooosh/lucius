import{randomBytes,publicEncrypt,privateDecrypt,createCipheriv,createDecipheriv,constants}from'node:crypto';
import{readFile,writeFile,open,unlink}from'node:fs/promises';import{createReadStream,createWriteStream}from'node:fs';import{pipeline}from'node:stream/promises';
export async function encryptBackup(input,output,publicKey){
 const key=randomBytes(32),iv=randomBytes(12);
 const header=Buffer.from(JSON.stringify({version:1,key:publicEncrypt({key:publicKey,oaepHash:'sha256',padding:constants.RSA_PKCS1_OAEP_PADDING},key).toString('base64'),iv:iv.toString('base64')}));
 const length=Buffer.alloc(4);length.writeUInt32BE(header.length);const prefix=Buffer.concat([length,header]);
 await writeFile(output,prefix,{flag:'wx',mode:0o600});
 const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(prefix);
 try{await pipeline(createReadStream(input),cipher,createWriteStream(output,{flags:'a'}));const file=await open(output,'a');try{await file.write(cipher.getAuthTag());await file.sync();}finally{await file.close();}}
 catch(error){await unlink(output).catch(()=>{});throw error;}finally{key.fill(0);}
}
export async function decryptBackup(input,output,privateKey){
 const file=await open(input,'r');let key;
 try{
  const length=Buffer.alloc(4);await file.read(length,0,4,0);const size=length.readUInt32BE();if(size>8192||size<20)throw Error('invalid_backup');
  const header=Buffer.alloc(size);await file.read(header,0,size,4);const data=JSON.parse(header);if(data.version!==1)throw Error('invalid_backup_version');
  const stat=await file.stat();if(stat.size<4+size+16)throw Error('invalid_backup');
  const tag=Buffer.alloc(16);await file.read(tag,0,16,stat.size-16);
  key=privateDecrypt({key:privateKey,oaepHash:'sha256',padding:constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(data.key,'base64'));
  const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(data.iv,'base64'));cipher.setAAD(Buffer.concat([length,header]));cipher.setAuthTag(tag);
  // Decryption produces plaintext before authentication completes: keep it private and delete on any failure.
  try{await pipeline(createReadStream(input,{start:4+size,end:stat.size-17}),cipher,createWriteStream(output,{flags:'wx',mode:0o600}));}
  catch(error){if(error.code!=='EEXIST')await unlink(output).catch(()=>{});throw error;}
 }finally{key?.fill(0);await file.close();}
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const[mode,input,output,keyPath]=process.argv.slice(2);
 if(!['encrypt','decrypt'].includes(mode)||!keyPath)throw Error('Usage: backup-crypto.mjs encrypt|decrypt input output key-file');
 await(mode==='encrypt'?encryptBackup:decryptBackup)(input,output,await readFile(keyPath));
 console.log(JSON.stringify({completed:true,mode}));
}
