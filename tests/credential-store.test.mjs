import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { EncryptedCredentialStore } from '../packages/credential-store.mjs';
test('encrypted credentials survive restart and reject a wrong key or tampering',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'lucius-credentials-')),dir=path.join(root,'auth'),key=randomBytes(32);
  try {
    const store=new EncryptedCredentialStore(dir,key);
    await store.withLock(()=>store.write({access_token:'synthetic-secret'}));
    const bytes=await readFile(path.join(dir,'session.enc'));assert.ok(!bytes.includes(Buffer.from('synthetic-secret')));
    assert.equal((await new EncryptedCredentialStore(dir,key).withLock(()=>store.read())).access_token,'synthetic-secret');
    const wrong=new EncryptedCredentialStore(dir,randomBytes(32));await assert.rejects(()=>wrong.withLock(()=>wrong.read()));
    bytes[bytes.length-1]^=1;await writeFile(path.join(dir,'session.enc'),bytes,{mode:0o600});
    await assert.rejects(()=>store.withLock(()=>store.read()));
  }finally{await rm(root,{recursive:true,force:true});}
});
