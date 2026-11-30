import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, lstat, rm, open } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
export class EncryptedCredentialStore {
  constructor(directory,key) {
    if (!path.isAbsolute(directory) || !(key instanceof Uint8Array) || key.length!==32) throw new Error('explicit_directory_and_256_bit_key_required');
    this.directory=directory;this.key=Buffer.from(key);
  }
  async withLock(fn) {
    await mkdir(this.directory,{recursive:true,mode:0o700});
    const stat=await lstat(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode&0o077)) throw new Error('unsafe_credential_directory');
    const release=await lockfile.lock(this.directory,{realpath:false,stale:120000,retries:{retries:10,minTimeout:100,maxTimeout:1000}});
    try{return await fn();}finally{await release();}
  }
  async read() {
    const filename=path.join(this.directory,'session.enc');
    let stat;
    try{stat=await lstat(filename);}catch(error){if(error.code==='ENOENT')return null;throw error;}
    if(!stat.isFile() || stat.isSymbolicLink() || (stat.mode&0o077) || stat.size>1024*1024)throw new Error('unsafe_credential_file');
    const bytes=await readFile(filename);
    if(bytes.length<29 || bytes[0]!==1)throw new Error('invalid_envelope');
    const decipher=createDecipheriv('aes-256-gcm',this.key,bytes.subarray(1,13));
    decipher.setAAD(Buffer.from('lucius-session-v1'));decipher.setAuthTag(bytes.subarray(13,29));
    try{return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(29)),decipher.final()]).toString('utf8'));}
    catch{throw new Error('credential_decryption_failed');}
  }
  async write(value) {
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key,iv);cipher.setAAD(Buffer.from('lucius-session-v1'));
    const encrypted=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
    const envelope=Buffer.concat([Buffer.from([1]),iv,cipher.getAuthTag(),encrypted]);
    const temporary=path.join(this.directory,`.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary,envelope,{flag:'wx',mode:0o600,flush:true});
      await rename(temporary,path.join(this.directory,'session.enc'));
      // A rotated refresh token must survive a host crash after the atomic rename.
      const directory=await open(this.directory,'r');
      try{await directory.sync();}finally{await directory.close();}
    } finally {await rm(temporary,{force:true});}
  }
}
