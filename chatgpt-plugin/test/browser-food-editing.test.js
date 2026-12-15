import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {encryptNutrilogPayload,decryptNutrilogPayload} from '../worker/index.js';
const html=await readFile(new URL('../../index.html',import.meta.url),'utf8');
const key='AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const base={id:'row-1',date:'2026-10-10',name:'Oats',meal:'Breakfast',amountLabel:'100g',cal:380,prot:13,carb:62,fat:7,fiber:10,updatedAt:'2026-10-10T08:00:00Z'};
const edited={...base,amountLabel:'50g',cal:190,prot:6.5,carb:31,fat:3.5,fiber:5,updatedAt:'2026-10-10T09:00:00Z'};
const edit={format:'nutrilog-food-edit',version:1,action:'update_food_log',operation_id:'test-edit-0001',created_at:edited.updatedAt,entry:edited};
function range(start,end){const a=html.indexOf(start),b=html.indexOf(end,a);assert.ok(a>=0&&b>a,start);return html.slice(a,b);}
function context(){
  const elements={'chatgpt-editing-msg':{style:{}},'gist-token-input':{value:'ghp_fixtureTokenOnly'},'sync-status':{}};
  const ctx=vm.createContext({crypto:globalThis.crypto,Date,AbortController,URL,TextEncoder,TextDecoder,btoa,atob,setTimeout,clearTimeout,console,
    ENCRYPTED_GIST_FORMAT:'nutrilog-encrypted',ENCRYPTED_GIST_VERSION:1,document:{getElementById:id=>elements[id]},
    state:{log:{},tombstones:{},gistToken:'ghp_fixtureTokenOnly',gistId:'abc123',gistEncryptionKey:key},persist(){},lsSet(){},lsGet:()=> '[]',showSyncStatus(){},recordSyncSuccess(){},mergeBodyMeasurements(){},mergeRecoveryData(){},
  });
  vm.runInContext(range('function bytesToBase64Url(bytes)','function todayISO()'),ctx);
  vm.runInContext(range('function createLogEntryId()','state.log=normalizeLogData(state.log)'),ctx);
  vm.runInContext(range('function mergeLogData(local','function showSyncStatus(status)'),ctx);
  vm.runInContext(range('// ChatGPT saves each change separately','function applyRemotePayload(p)'),ctx);
  vm.runInContext(range('function targetHistoryKey(item)','let chartCal='),ctx);
  vm.runInContext(range('function getTargetHistoryEntries()','function getCalorieTargetSeries(dates)'),ctx);
  vm.runInContext(range('function targetEntryToTargets(entry)','function loadTargetsForm()'),ctx);
  vm.runInContext(range('function measurementKey(item)','function saveBodyMeasurements()'),ctx);
  ctx.todayISO=()=> '2026-10-24';
  ctx.state.measurements=[];ctx.state.targetHistory=[];ctx.state.targets={cal:2100};
  ctx.dataPayload=()=>({targets:ctx.state.targets,targetHistory:ctx.state.targetHistory,measurements:ctx.state.measurements,measurementTombstones:ctx.state.measurementTombstones,log:ctx.state.log,tombstones:ctx.state.tombstones});
  return {ctx,elements};
}
async function gist(){return {files:{'nutrilog.json':{content:JSON.stringify(await encryptNutrilogPayload({targets:{cal:2100},log:{'2026-10-10':[base]}},key))},'nutrilog-food-edit-test-edit-0001.json':{content:JSON.stringify(await encryptNutrilogPayload(edit,key))}}};}
test('all inline scripts compile',()=>{for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(match[1]);});
test('device and worker embed identical profile merge rules',async()=>{
  const source=await readFile(new URL('../worker/profile.js',import.meta.url),'utf8');
  assert.ok(html.includes(source.replace('export function','function')));
});
test('app imports encrypted connector edit once and respects later local edits and deletions',async()=>{
  const {ctx}=context();const cloud=await gist();
  let p={log:{'2026-10-10':[base]}};
  await ctx.mergeConnectorFoodEdits(p,cloud);assert.equal(p.log['2026-10-10'][0].cal,190);
  await ctx.mergeConnectorFoodEdits(p,cloud);assert.equal(p.log['2026-10-10'].length,1);
  ctx.state.log={'2026-10-10':[{...base,cal:250,updatedAt:'2026-10-10T10:00:00Z'}]};
  p=await ctx.mergeConnectorFoodEdits({log:ctx.state.log},cloud);assert.equal(p.log['2026-10-10'][0].cal,250);
  ctx.state.tombstones={'2026-10-10':[{id:base.id}]};ctx.state.log={};
  p=await ctx.mergeConnectorFoodEdits({log:{}},cloud);assert.equal(p.log['2026-10-10'],undefined);
  ctx.cleanupData();assert.equal(ctx.state.tombstones['2026-10-10'].length,1);
});
test('enabling writes only encrypted credentials; disabling removes only access file',async()=>{
  const {ctx,elements}=context();const cloud=await gist();const writes=[];
  ctx.fetch=async(url,options)=>{if(options.method==='PATCH')writes.push(JSON.parse(options.body));return new Response(JSON.stringify(cloud),{status:200});};
  await ctx.setChatGPTFoodEditing(true);assert.match(elements['chatgpt-editing-msg'].textContent,/Enabled/);
  assert.deepEqual(Object.keys(writes[0].files),['nutrilog-connector-access.json']);
  assert.equal(JSON.stringify(writes[0]).includes('ghp_fixture'),false);
  const access=await decryptNutrilogPayload(JSON.parse(writes[0].files['nutrilog-connector-access.json'].content),key);
  assert.equal(access.token,'ghp_fixtureTokenOnly');assert.equal(access.gist_id,'abc123');
  await ctx.setChatGPTFoodEditing(false);assert.equal(writes[1].files['nutrilog-connector-access.json'],null);
});
test('auto push incorporates encrypted changes before writing the backup',async()=>{
  const {ctx}=context();const cloud=await gist();let written;
  ctx.fetch=async(url,options)=>{if(options.method==='PATCH'){written=JSON.parse(options.body);return new Response('{}',{status:200});}return new Response(JSON.stringify(cloud),{status:200});};
  await ctx.silentPush();assert.ok(written);
  const p=await decryptNutrilogPayload(JSON.parse(written.files['nutrilog.json'].content),key);
  assert.equal(p.log['2026-10-10'][0].cal,190);
});
test('auto push stops rather than overwriting data when remote read or edit decryption fails',async()=>{
  for(const bad of ['http','edit']){
    const {ctx}=context();const cloud=await gist();let patched=false;
    if(bad==='edit')cloud.files['nutrilog-food-edit-test-edit-0001.json'].content='{"bad":true}';
    ctx.fetch=async(url,options)=>{if(options.method==='PATCH')patched=true;return new Response(JSON.stringify(cloud),{status:bad==='http'?403:200});};
    await ctx.silentPush();assert.equal(patched,false);
  }
});
test('auto push preserves ChatGPT body records and nutrition targets alongside later device changes',async()=>{
  const {ctx}=context();const cloud=await gist();let written;
  const stamp='2026-10-24T08:00:00.000Z';
  const body={format:'nutrilog-profile-edit',version:1,action:'add_body_measurement',operation_id:'body-sync-test',created_at:stamp,entry:{id:'chatgpt-body-body-sync-test',date:'2026-10-24',weight:104,updatedAt:stamp}};
  const target={format:'nutrilog-profile-edit',version:1,action:'set_nutrition_targets',operation_id:'target-sync-test',created_at:stamp,entry:{effectiveDate:'2026-10-24',calories:1900,protein:130,carbs:250,fat:65,fiber:30,timestamp:Date.parse(stamp)}};
  for(const edit of [body,target])cloud.files['nutrilog-profile-edit-'+edit.operation_id+'.json']={content:JSON.stringify(await encryptNutrilogPayload(edit,key))};
  ctx.fetch=async(url,options)=>{if(options.method==='PATCH'){written=JSON.parse(options.body);return new Response('{}');}return new Response(JSON.stringify(cloud));};
  await ctx.silentPush();assert.ok(written);
  let p=await decryptNutrilogPayload(JSON.parse(written.files['nutrilog.json'].content),key);assert.equal(p.targets.cal,1900);assert.equal(p.measurements[0].weight,104);
  ctx.state.measurements[0].weight=103;ctx.state.measurements[0].updatedAt='2026-10-24T09:00:00Z';
  ctx.state.targetHistory.push({...target.entry,calories:1850,timestamp:Date.parse('2026-10-24T09:00:00Z')});
  await ctx.silentPush();p=await decryptNutrilogPayload(JSON.parse(written.files['nutrilog.json'].content),key);assert.equal(p.targets.cal,1850);assert.equal(p.measurements.length,1);assert.equal(p.measurements[0].weight,103);
  cloud.files['nutrilog-profile-edit-bad-file.json']={content:'{"bad":true}'};written=null;await ctx.silentPush();assert.equal(written,null);
});

test('encrypted deletion survives repeated merges with a stale diary and update',async()=>{
  const {ctx}=context(),cloud=await gist();
  const deletion={...edit,action:'delete_food_log',operation_id:'test-delete-0001'};
  cloud.files['nutrilog-food-edit-test-delete-0001.json']={content:JSON.stringify(await encryptNutrilogPayload(deletion,key))};
  for(let i=0;i<2;i++){
    const p=await ctx.mergeConnectorFoodEdits({log:{[base.date]:[base]}},cloud);
    assert.equal(p.log[base.date],undefined);
    assert.equal(ctx.state.tombstones[base.date].length,1);
    assert.equal(ctx.mergeLogData({[base.date]:[base]},p.log,p.tombstones)[base.date],undefined);
  }
});
