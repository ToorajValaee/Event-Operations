import assert from 'node:assert/strict';
import {eventContractText} from './src/utils/registration';
import express from 'express';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const original=process.cwd();
const temp=mkdtempSync(path.join(tmpdir(),'eventops-test-'));
process.chdir(temp);
Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:'',REDIS_URL:'',ADMIN_SECRET_KEY:'test-admin-secret-not-for-production',JWT_SECRET:'test-jwt-secret-not-for-production',ADMIN_PHONES:'',SMS_IR_API_KEY:'',SMS_IR_LINE_NUMBER:'',MINIO_ENDPOINT:'',MINIO_ACCESS_KEY:'',MINIO_SECRET_KEY:''});

const {apiRouter}=await import('./server/routes.ts');
const {db}=await import('./server/db.ts');
const {sendOtpSms}=await import('./server/sms.ts');
const {normalizePhone,validShamsi}=await import('./server/validation.ts');
await db.ready;
const app=express();
app.use(express.json({limit:'25mb'}));
app.use('/api',apiRouter);
const server=app.listen(0,'127.0.0.1');
await new Promise<void>(resolve=>server.once('listening',resolve));
const base='http://127.0.0.1:'+ (server.address() as any).port+'/api';
let checks=0;
async function request(url:string,method='GET',body?:unknown,token?:string) {
  const headers:Record<string,string>={};
  if(body!==undefined) headers['Content-Type']='application/json';
  if(token) headers.Authorization='Bearer '+token;
  return fetch(base+url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
}
async function expect(url:string,status:number,method='GET',body?:unknown,token?:string) {
  const res=await request(url,method,body,token);
  const output=await res.text();
  assert.equal(res.status,status,method+' '+url+' '+output);
  checks++;
  try{return JSON.parse(output)}catch{return output}
}
async function login(phone:string,role='vendor') {
  const otp=await expect('/auth/send-otp',200,'POST',{phone});
  return expect('/auth/verify-otp',200,'POST',{phone,code:otp.devCode,role});
}
try {
  assert.equal(normalizePhone('+989121111111'),'09121111111');
  assert.equal(normalizePhone('۰۹۱۲۱۱۱۱۱۱۱'),'09121111111');
  assert.equal(normalizePhone('0912xxxxxxx'),null);
  assert.ok(validShamsi('1405/01/01'));
  assert.ok(!validShamsi('1405/07/31'));
  assert.ok(!validShamsi('1405/13/01'));
  checks+=6;
  for(const [url,method,body,status] of [
    ['/admins','POST',{phone:'09120000000'},403],
    ['/Admins/','GET',undefined,403],
    ['/Events/x/','DELETE',undefined,403],
    ['/vendors/x/STATUS/','PATCH',{status:'approved'},403],
    ['/vendors','POST',{},401]
  ] as const) await expect(url,status,method,body);
  await expect('/auth/send-otp',400,'POST',{phone:'invalid'});
  await expect('/auth/verify-otp',400,'POST',{phone:'09120000000',code:process.env.ADMIN_SECRET_KEY});
  const admin=await expect('/auth/admin-login',200,'POST',{phone:'09120000000',secretKey:process.env.ADMIN_SECRET_KEY});
  const vessel=await login('+989121111111','admin');
  assert.equal(vessel.user.role,'vendor');
  assert.equal(vessel.user.phone,'09121111111');
  checks+=2;
  const other=await login('09122222222');
  await expect('/vendor-profile',401);
  assert.equal((await expect('/vendor-profile',200,'GET',undefined,vessel.token)).profile,null);checks++;
  const profile={brandName:'Stored profile',guildGroup:'Technology',website:'example.org',description:'Before registration',logoUrl:'',documents:[]};
  const savedProfile=await expect('/vendor-profile',200,'PUT',profile,vessel.token);
  assert.equal(savedProfile.profile.website,'https://example.org');checks++;
  assert.equal((await expect('/vendor-profile',200,'GET',undefined,vessel.token)).profile.brandName,'Stored profile');checks++;
  assert.equal((await expect('/vendor-profile',200,'GET',undefined,other.token)).profile,null);checks++;
  const pendingOtp=await expect('/auth/send-otp',200,'POST',{phone:'09123333333'});
  const concurrent=await Promise.all([request('/auth/verify-otp','POST',{phone:'09123333333',code:pendingOtp.devCode}),request('/auth/verify-otp','POST',{phone:'09123333333',code:pendingOtp.devCode})]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,400]); checks++;
  const wrong=await expect('/auth/send-otp',200,'POST',{phone:'09124444444'});
  for(let i=0;i<5;i++) await expect('/auth/verify-otp',400,'POST',{phone:'09124444444',code:wrong.devCode==='00000'?'11111':'00000'});
  await expect('/auth/verify-otp',400,'POST',{phone:'09124444444',code:wrong.devCode});
  process.env.NODE_ENV='production';
  assert.equal((await sendOtpSms('09125555555','12345')).success,false);
  await expect('/auth/send-otp',503,'POST',{phone:'09125555555'});
  await expect('/auth/verify-otp',400,'POST',{phone:'09125555555',code:'12345'});
  process.env.NODE_ENV='test';
  await expect('/events',400,'POST',{title:'bad',location:'x',shamsiStartDate:'1405/13/40'},admin.token);
  const event=(await expect('/events',201,'POST',{title:'Test event',location:'Tehran',shamsiStartDate:'1500/01/01',maxBooths:2,boothLocations:['Main'],boothTypes:[{id:'standard',title:'Standard'}],boothRequirements:['Power']},admin.token)).event;
  const reg={eventId:event.id,brandName:'Test',guildGroup:'__proto__',website:'example.org',selectedLocation:'Main',boothType:'Standard',requestedFacilities:['Power']};
  await expect('/vendors',400,'POST',{...reg,isContractSigned:true},vessel.token);
  await expect('/vendors',409,'POST',{...reg,isContractSigned:true,signedBy:'Owner',acceptedContractText:'incorrect'},vessel.token);
  await expect('/vendors',400,'POST',{...reg,selectedLocation:'Invalid'},vessel.token);
  const docPayload={purpose:'document',mimeType:'application/pdf',dataUrl:'data:application/pdf;base64,'+Buffer.from('%PDF-1.4 test').toString('base64')};
  await expect('/upload',401,'POST',docPayload);
  await expect('/upload',400,'POST',{mimeType:'image/png',dataUrl:'data:image/png;base64,PHNjcmlwdD4='});
  const document=await expect('/upload',201,'POST',docPayload,vessel.token);
  await expect(document.url.replace('/api',''),401);
  await expect(document.url.replace('/api',''),404,'GET',undefined,other.token);
  await expect(document.url.replace('/api',''),200,'GET',undefined,vessel.token);
  await expect(document.url.replace('/api',''),200,'GET',undefined,admin.token);
  await expect('/vendors',400,'POST',{...reg,documents:[{name:'document',url:document.url,type:'license'}]},other.token);
  const duplicate=await Promise.all([request('/vendors','POST',{...reg,documents:[{name:'document',url:document.url,type:'license'}]},vessel.token),request('/vendors/register','POST',reg,vessel.token)]);
  assert.deepEqual(duplicate.map(r=>r.status).sort(),[201,409]);checks++;
  const created=await duplicate.find(r=>r.status===201)!.json() as any;
  const vendor=created.vendor;
  await expect('/vendors/'+vendor.id,403,'PATCH',{brandName:'not mine'},other.token);
  await expect('/vendors/'+vendor.id,403,'PATCH',{status:'approved'},vessel.token);
  await expect('/vendors/'+vendor.id+'/status',400,'PATCH',{status:'bad'},admin.token);
  await expect('/vendors/'+vendor.id+'/review',404,'POST',{stars:5,eventId:event.id});
  await expect('/vendors/'+vendor.id,409,'PATCH',{isContractSigned:true,signedBy:'Owner',acceptedContractText:'old terms'},vessel.token);
  const signed=await expect('/vendors/'+vendor.id,200,'PATCH',{isContractSigned:true,signedBy:'Owner',signedAt:'fake',acceptedContractText:eventContractText(event)},vessel.token);
  assert.notEqual(signed.vendor.signedAt,'fake');assert.equal(signed.vendor.signedContractText,eventContractText(event));checks+=2;
  await expect('/events/'+event.id,200,'PATCH',{contractTemplateText:'Updated contractual terms'},admin.token);
  const signedAgain=await expect('/vendors/'+vendor.id,200,'PATCH',{isContractSigned:true,signedBy:'Someone else'},vessel.token);
  assert.equal(signedAgain.vendor.signedBy,'Owner');assert.equal(signedAgain.vendor.signedContractText,eventContractText(event));checks+=2;
  await expect('/vendors/'+vendor.id+'/resubmit',409,'POST',undefined,vessel.token);
  await expect('/vendors/'+vendor.id+'/status',200,'PATCH',{status:'revision_needed'},admin.token);
  await expect('/vendors/'+vendor.id+'/resubmit',404,'POST',undefined,other.token);
  await expect('/vendors/'+vendor.id+'/resubmit',200,'POST',undefined,vessel.token);
  assert.equal((await expect('/vendor-profile',200,'PUT',{...profile,brandName:'Revised brand',guildGroup:'__proto__',documents:[{name:'document',url:document.url,type:'license'}]},vessel.token)).profile.brandName,'Revised brand');checks++;
  await expect('/vendors/'+vendor.id+'/status',200,'PATCH',{status:'approved',assignedBoothNumber:'A1'},admin.token);
  const second=(await expect('/vendors',201,'POST',reg,other.token)).vendor;
  assert.equal((await expect('/events/'+event.id,200)).activeRegistrationCount,2);checks++;
  await expect('/vendors/'+second.id+'/status',409,'PATCH',{status:'approved',assignedBoothNumber:'a1'},admin.token);
  await expect('/vendors/'+vendor.id+'/review',400,'POST',{stars:0});
  await expect('/vendors/'+vendor.id+'/review',400,'POST',{stars:4,eventId:'fake'});
  const review=await expect('/vendors/'+vendor.id+'/review',201,'POST',{stars:4});
  for(const key of ['phone','email','documents','userId','signedBy','signedAt','signedContractText','adminNotes']) assert.ok(!(key in review.vendor),key);
  assert.equal(review.vendor.ratingAverage,4);checks+=9;
  const catalog=await expect('/catalog/'+event.id,200);
  assert.equal(catalog.categories.__proto__[0].id,vendor.id);checks++;
  const sponsor=(await expect('/sponsors',201,'POST',{eventId:event.id,brandName:'Sponsor',contactPerson:'Contact',phone:'09123333333',tier:'platinum',budgetProposal:'Private'})).sponsor;
  await expect('/sponsors/'+sponsor.id+'/status',200,'PATCH',{status:'approved'},admin.token);
  const sponsors=await expect('/sponsors',200);
  assert.equal(sponsors[0].budgetProposal,undefined);checks++;
  const elevated=await expect('/admins',200,'POST',{phone:'09122222222'},admin.token);
  await expect('/admins',401,'GET',undefined,other.token);
  const newAdmin=await login('09122222222');
  await expect('/admins',200,'GET',undefined,newAdmin.token);
  await expect('/admins/'+elevated.user.id,200,'DELETE',undefined,admin.token);
  await expect('/admins',401,'GET',undefined,newAdmin.token);
  await expect('/auth/me',401,'GET',undefined,newAdmin.token);
  await expect('/events/'+event.id,200,'DELETE',undefined,admin.token);
  assert.equal((await expect('/vendors',200,'GET',undefined,admin.token)).length,0);
  assert.equal((await expect('/sponsors',200,'GET',undefined,admin.token)).length,0);
  assert.equal(JSON.parse(readFileSync(path.join(temp,'data','eventops_data.json'),'utf8')).reviews.length,0);checks+=3;
  assert.equal((await expect('/vendor-profile',200,'GET',undefined,vessel.token)).profile.brandName,'Revised brand');checks++;
  console.log('Passed '+checks+' assertions (local state API integration)');
} finally {
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  process.chdir(original);
  rmSync(temp,{recursive:true,force:true});
}
