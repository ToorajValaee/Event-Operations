import express from 'express';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=process.cwd();
const temp=mkdtempSync(path.join(tmpdir(),'eventops-browser-'));
process.chdir(temp);
// Isolated fixture server: never uses real configured external services or real credentials.
Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:'',REDIS_URL:'',ADMIN_SECRET_KEY:'browser-fixture-admin-key',JWT_SECRET:'browser-fixture-jwt-secret-not-production',ADMIN_PHONES:'',SMS_IR_API_KEY:'',SMS_IR_LINE_NUMBER:'',MINIO_ENDPOINT:'',MINIO_ACCESS_KEY:'',MINIO_SECRET_KEY:''});
const {apiRouter}=await import('../server/routes.ts');
const {db}=await import('../server/db.ts');
await db.ready;
const app=express();
app.use(express.json({limit:'25mb'}));
app.use('/api',apiRouter);
app.use('/api',(_req,res)=>res.sendStatus(404));
app.use(express.static(path.join(root,'dist')));
app.get('*',(_req,res)=>res.sendFile(path.join(root,'dist','index.html')));
const server=app.listen(Number(process.env.E2E_PORT||4175),'127.0.0.1');
function shutdown(){server.close(()=>{rmSync(temp,{recursive:true,force:true});process.exit(0);});}
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
