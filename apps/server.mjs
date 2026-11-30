import pg from 'pg';
import {PgDatabase} from '../packages/ledger.mjs';
import {runtimeConfig} from '../packages/runtime-config.mjs';
import {createAdminServer} from '../packages/admin-server.mjs';
const secret=process.env.LUCIUS_ADMIN_TOKEN;
if(!secret||secret.length<32||!process.env.DATABASE_URL)throw Error('Configure DATABASE_URL and a random LUCIUS_ADMIN_TOKEN of at least 32 characters.');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
createAdminServer({db:new PgDatabase(pool),secret,capabilities:()=>runtimeConfig()}).listen(4318,'127.0.0.1',()=>console.log('Lucius private status service listening on 127.0.0.1:4318'));
