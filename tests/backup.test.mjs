import test from'node:test';import assert from'node:assert/strict';import{generateKeyPairSync}from'node:crypto';import{mkdtemp,writeFile,readFile,stat,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';
import{encryptBackup,decryptBackup}from'../scripts/backup-crypto.mjs';
test('Owner-held backup key restores authenticated data; tampering leaves no plaintext',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'lucius-backup-')),{publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 try{const input=join(dir,'in'),sealed=join(dir,'sealed'),restored=join(dir,'restored');await writeFile(input,'synthetic data');await encryptBackup(input,sealed,publicKey);await decryptBackup(sealed,restored,privateKey);assert.equal(await readFile(restored,'utf8'),'synthetic data');
 await assert.rejects(decryptBackup(sealed,restored,privateKey));assert.equal(await readFile(restored,'utf8'),'synthetic data');
 const bytes=await readFile(sealed);bytes[bytes.length-20]^=1;await writeFile(sealed,bytes);await assert.rejects(decryptBackup(sealed,join(dir,'bad'),privateKey));await assert.rejects(stat(join(dir,'bad')));
 }finally{await rm(dir,{recursive:true,force:true});}
});
