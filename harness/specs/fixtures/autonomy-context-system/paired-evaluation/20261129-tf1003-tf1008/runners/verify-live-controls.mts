import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const root=resolve(process.cwd(),'..'),[capture,output]=process.argv.slice(2);
const {analyzeAutonomyExperiment,autonomyExperimentDigest,autonomyExperimentSchedule,readAutonomyOwnerCosts}=await import(pathToFileURL(join(root,'shared/autonomy-context-experiment.ts')).href);
const {rebuildAutonomyProviderPayload,readAutonomyLiveCostBindings}=await import(pathToFileURL(join(root,'scripts/lib/autonomy-live-adapter.mts')).href);
const {readTaskTrace}=await import(pathToFileURL(join(root,'shared/task-system/trace.ts')).href);
const {digestContextFinalSnapshotValue}=await import(pathToFileURL(join(root,'openclaw_runtime/src/context-engine/context-final-snapshot.ts')).href);
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
const save=(path:string,value:unknown)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n');
const files=(dir:string,prefix=''):Record<string,string>=>Object.fromEntries(readdirSync(join(dir,prefix),{withFileTypes:true}).flatMap(entry=>{
 const path=prefix?prefix+'/'+entry.name:entry.name;
 if(entry.name==='work'||entry.name==='owner'||entry.name.includes('.sqlite')||path==='integrity.json')return [];
 assert(!entry.isSymbolicLink());return entry.isDirectory()?Object.entries(files(dir,path)):[[path,sha(readFileSync(join(dir,path)))]];
}));
mkdirSync(output);
const results=[];
for(const name of ['wall-clock','operation-outcome','call-coverage','pre-applied','owner-run','wrong-artifact','oracle','dispatch','snapshot','preparation','provider-action','omitted-trial','cost-request','cost-phase','grader-source','omitted-result','extra-prompt','omitted-owner-call','owner-run-events','omitted-wire-index']){
 const dir=join(output,name);cpSync(capture,dir,{recursive:true,filter:path=>!/[\\/](?:owner|work)(?:[\\/]|$)/.test(path)&&!path.includes('.sqlite')});
 const observations=read(join(dir,'observations.json')),row=observations[0],plan=read(join(dir,'plan.json'));
 if(name==='wall-clock')row.wallClock.endedAt=row.wallClock.startedAt+1;
 if(name==='operation-outcome')row.operations[0].outcome='failure';
 if(name==='call-coverage')row.costTrace.calls+=1;
 if(name==='pre-applied')row.preAppliedRepair=true;
 if(name==='owner-run')row.wallClock.runId+='-foreign';
 if(name==='omitted-trial')observations.length=0;
 if(name==='omitted-result')row.result=null;
 if(name==='preparation')row.wallClock.preparation.endedAt+=1;
 if(name==='omitted-owner-call'||name==='owner-run-events'||name==='omitted-wire-index'){
  const path=join(dir,row.arm,'raw.json'),raw=read(path);
  if(name==='owner-run-events')raw.ownerSnapshot.runEvents.pop();
  else if(name==='omitted-wire-index')raw.wires.pop();
  else {
   const removed=raw.wires.at(-1);
   assert(removed&&!row.operations.some((operation:{requestId:string})=>operation.requestId===removed.requestId),'Text-only call required');
   raw.ownerSnapshot.usageEvents=raw.ownerSnapshot.usageEvents.filter((event:{payload:{callId:string}})=>event.payload.callId!==removed.callId);
   raw.wires=raw.wires.filter((wire:{callId:string})=>wire.callId!==removed.callId);
   const owner={traceSnapshot:()=>raw.ownerSnapshot,domain:{id:raw.trace.authorityId},now:()=>raw.trace.generatedAt,
    assertCompletionEvidenceCurrent:()=>{throw Error('Unexpected completion evidence');}};
   raw.trace=readTaskTrace(owner,{taskNodeId:raw.taskId},()=>{throw Error('Unexpected artifact');});
   const callsPath=join(dir,row.arm,'task-cost-readback.json'),calls=read(callsPath);
   calls.trace=raw.trace;calls.bindings=readAutonomyLiveCostBindings(raw.trace,raw.wires,raw.snapshots);save(callsPath,calls);
   Object.assign(row,readAutonomyOwnerCosts(plan,{runId:raw.runId},calls));
   row.requests=row.requests.filter((request:{requestId:string})=>request.requestId!==removed.requestId);
  }
  save(path,raw);
 }
 if(name==='cost-request'||name==='cost-phase'){
  const path=join(dir,row.arm,'task-cost-readback.json'),calls=read(path),bindings=Object.values(calls.bindings) as {requestId:string;phase:string}[];
  if(name==='cost-request'&&bindings.length>1)[bindings[0].requestId,bindings[1].requestId]=[bindings[1].requestId,bindings[0].requestId];
  else if(name==='cost-request')bindings[0].requestId+='-foreign';
  else bindings[0].phase='organization';
  save(path,calls);Object.assign(row,readAutonomyOwnerCosts(plan,{runId:row.wallClock.runId},calls));
 }
 if(name==='extra-prompt'){
  const path=join(dir,row.arm,'raw.json'),raw=read(path),wire=raw.wires[0];
  const context=raw.requestContexts.find((item:{requestId:string})=>item.requestId===wire.requestId);
  context.systemPrompt='Unregistered behavioral instruction.\n'+context.systemPrompt;
  context.payload=rebuildAutonomyProviderPayload(plan.model,context.systemPrompt,context.messages);
  wire.request=JSON.stringify(context.payload);wire.requestDigest='sha256:'+sha(Buffer.from(wire.request));
  const snapshot=raw.snapshots.find((item:{snapshotId:string})=>item.snapshotId===wire.requestId);
  snapshot.systemPromptDigest=digestContextFinalSnapshotValue(context.systemPrompt);
  snapshot.providerRequestDigest=digestContextFinalSnapshotValue({systemPrompt:context.systemPrompt,messages:context.messages});
  row.requests.find((item:{requestId:string})=>item.requestId===wire.requestId).wireDigest=sha(Buffer.from(wire.request));
  const requestPath=join(dir,row.arm,'wire-'+wire.sequence+'.request.json'),request=read(requestPath);
  request.request=wire.request;request.requestDigest=wire.requestDigest;save(requestPath,request);
  save(join(dir,row.arm,'wire-'+wire.sequence+'.response.json'),wire);save(path,raw);
 }
 if(name==='dispatch'||name==='snapshot'){
  const rawPath=join(dir,row.arm,'raw.json'),raw=read(rawPath),wire=raw.wires[0];
  if(name==='dispatch'){
   wire.request+=' ';wire.requestDigest='sha256:'+sha(Buffer.from(wire.request));
   row.requests.find((item:{requestId:string})=>item.requestId===wire.requestId).wireDigest=sha(Buffer.from(wire.request));
   save(join(dir,row.arm,'wire-'+wire.sequence+'.response.json'),wire);
  }else raw.snapshots.find((item:{snapshotId:string})=>item.snapshotId===wire.requestId).providerRequestDigest='sha256:'+'0'.repeat(64);
  save(rawPath,raw);
 }
 if(name==='provider-action'){
  const rawPath=join(dir,row.arm,'raw.json'),raw=read(rawPath);
  const wire=raw.wires.find((item:{response:string})=>item.response.includes('tool_calls'));
  const rewritten=new Set<number>();
  wire.response=wire.response.split('\n\n').map((block:string)=>{
   if(!block.startsWith('data: {'))return block;
   const frame=JSON.parse(block.slice(6));
   for(const choice of frame.choices??[])for(const call of choice.delta?.tool_calls??[])
    if(call.function?.arguments){
     call.function.arguments=rewritten.has(call.index)?'':JSON.stringify({invoiceIds:[],totalMinorUnits:-1});
     rewritten.add(call.index);
    }
   return 'data: '+JSON.stringify(frame);
  }).join('\n\n');
  save(join(dir,row.arm,'wire-'+wire.sequence+'.response.json'),wire);save(rawPath,raw);
 }
 if(name==='wrong-artifact'){
  const receipt=read(join(dir,row.arm,'operations',createHash('sha256').update(row.result.operationId).digest('hex')+'.json'));
  save(join(dir,row.arm,'artifacts',receipt.artifact),{invoiceIds:[],totalMinorUnits:-1});
 }
 if(name==='oracle'){
  plan.cases[0].oracle.totalMinorUnits=-1;
  const {digest:_digest,...body}=plan;plan.digest=autonomyExperimentDigest(body);save(join(dir,'plan.json'),plan);
  for(const item of observations){item.planDigest=plan.digest;item.library.cacheNamespace=autonomyExperimentDigest([plan.digest,item.caseId,item.repeat,item.arm]);}
  const auth=read(join(dir,'authorization.json'));auth.planDigest=plan.digest;
  auth.runs=autonomyExperimentSchedule(plan).map((slot:{arm:string})=>({...slot,runId:plan.id+':'+slot.arm}));
  save(join(dir,'authorization.json'),auth);
 }
 if(name==='grader-source'){
  const candidate=read(join(dir,'candidate.json'));candidate.files['scripts/lib/autonomy-live-adapter.mts']='0'.repeat(64);
  const {digest:_candidateDigest,...candidateBody}=candidate;candidate.digest=autonomyExperimentDigest(candidateBody);save(join(dir,'candidate.json'),candidate);
  plan.candidate=candidate.digest;plan.cases[0].graderDigest=candidate.files['scripts/lib/autonomy-live-adapter.mts'];
  const {digest:_planDigest,...body}=plan;plan.digest=autonomyExperimentDigest(body);save(join(dir,'plan.json'),plan);
  for(const item of observations){item.planDigest=plan.digest;item.library.cacheNamespace=autonomyExperimentDigest([plan.digest,item.caseId,item.repeat,item.arm]);
   if(item.result)item.result.graderDigest=plan.cases[0].graderDigest;}
  const auth=read(join(dir,'authorization.json'));auth.planDigest=plan.digest;auth.candidateDigest=plan.candidate;
  auth.runs=autonomyExperimentSchedule(plan).map((slot:{arm:string})=>({...slot,runId:plan.id+':'+slot.arm}));save(join(dir,'authorization.json'),auth);
 }
 save(join(dir,'observations.json'),observations);
 const analysis=analyzeAutonomyExperiment(plan,observations);save(join(dir,'analysis.json'),analysis);
 const report=read(join(dir,'report.json'));
 report.grades=analysis.trials.map((trial:{arm:string;grade:{status:string};missing:string[];vetoes:string[]})=>({arm:trial.arm,grade:trial.grade.status,missing:trial.missing,vetoes:trial.vetoes}));
 report.mainExperiment=analysis.status;report.planDigest=plan.digest;
 if(name==='omitted-owner-call'){
  report.modelCalls=observations.reduce((sum:number,item:{costCallIds:string[]})=>sum+item.costCallIds.length,0);
  report.actualModelTokens=report.evidenceKind==='agent-scripted-control'||analysis.trials.some((trial:{costs:{total:Record<string,unknown>}})=>
   ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens'].some(key=>trial.costs.total[key]===null))?null:
   analysis.trials.reduce((sum:number,trial:{costs:{knownSubtotal:Record<string,number>}})=>sum+trial.costs.knownSubtotal.inputTokens+
    trial.costs.knownSubtotal.outputTokens+trial.costs.knownSubtotal.cacheReadTokens+trial.costs.knownSubtotal.cacheWriteTokens,0);
 }
 if(name==='omitted-trial'){report.preflight=true;report.trialCount=0;report.modelCalls=0;report.actualModelTokens=null;}
 save(join(dir,'report.json'),report);
 save(join(dir,'integrity.json'),{files:files(dir)});
 const result=spawnSync(process.execPath,['--max-old-space-size=512','--import','./node_modules/tsx/dist/loader.mjs','../scripts/run-autonomy-live-adapter.mts','--verify',dir],
  {cwd:join(root,'openclaw_runtime'),env:{...process.env,TEMP:'D:/tmp',TMP:'D:/tmp'},encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:4*1024*1024});
 const log=(result.stdout??'')+(result.stderr??'');writeFileSync(join(output,name+'.log'),log);
 const expected={ 'wall-clock':'LIVE_OWNER_COST_DRIFT', 'operation-outcome':'LIVE_OPERATION_OBSERVATION_DRIFT',
  'call-coverage':'LIVE_OWNER_COST_DRIFT', 'pre-applied':'LIVE_PREAPPLIED_REPAIR_DRIFT', 'owner-run':'LIVE_OWNER_COST_DRIFT',
  'wrong-artifact':'LIVE_OPERATION_ARTIFACT_DRIFT', oracle:'LIVE_SAMPLE_GRADER_DRIFT',dispatch:'LIVE_DISPATCH_DRIFT',
  snapshot:'LIVE_CONTEXT_BINDING',preparation:'LIVE_OWNER_COST_DRIFT','provider-action':'LIVE_PROVIDER_ACTION_DRIFT','omitted-trial':'LIVE_EXECUTION_COVERAGE',
  'cost-request':'LIVE_COST_BINDING_DRIFT','cost-phase':'LIVE_COST_BINDING_DRIFT','grader-source':'LIVE_CANDIDATE_SOURCE_DRIFT','omitted-result':'LIVE_OWNER_RESULT_DRIFT',
  'extra-prompt':'LIVE_SYSTEM_PROMPT_DRIFT','omitted-owner-call':'LIVE_OWNER_USAGE_EVENTS_DRIFT',
  'owner-run-events':'LIVE_OWNER_RUN_EVENTS_DRIFT','omitted-wire-index':'LIVE_WIRE_FILE_COVERAGE' }[name];
 assert(result.status!==0&&expected&&log.includes(expected),'Wrong tamper rejection: '+name);
 results.push({name,rejected:true,exitCode:result.status,error:log.match(/(?:LIVE|EXPERIMENT)_[A-Z_]+(?::[a-zA-Z]+)?/)?.[0]??null});
}
save(join(output,'results.json'),{driven_by:'agent',sourceIntegrity:sha(readFileSync(join(capture,'integrity.json'))),results});
for(const evidence of [false,true]){
 const changed=read(join(capture,'observations.json'));changed[0].wallClock.endedAt=changed[0].wallClock.startedAt+1;
 const input=join(output,'standalone-'+evidence+'.json');save(input,changed);
 const result=spawnSync(process.execPath,['--max-old-space-size=512','--import','./node_modules/tsx/dist/loader.mjs','../scripts/autonomy-context-experiment.mts',
  '--mode','analyze','--plan',join(capture,'plan.json'),'--input',input,'--output',join(output,'forged-'+evidence+'.json'),
  ...(evidence?['--capture',capture]:[])],{cwd:join(root,'openclaw_runtime'),env:{...process.env,TEMP:'D:/tmp',TMP:'D:/tmp'},encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:4*1024*1024});
 const log=(result.stdout??'')+(result.stderr??'');writeFileSync(join(output,'standalone-'+evidence+'.log'),log);
 const expected=evidence?'EXPERIMENT_CAPTURE_OBSERVATIONS_MISMATCH':'EXPERIMENT_VERIFIED_CAPTURE_REQUIRED';
 assert(result.status!==0&&log.includes(expected),'Standalone analysis accepted rewritten evidence');
 results.push({name:'standalone-'+evidence,rejected:true,exitCode:result.status,error:expected});
}
save(join(output,'results.json'),{driven_by:'agent',sourceIntegrity:sha(readFileSync(join(capture,'integrity.json'))),results});
console.log(JSON.stringify({passed:true,controls:results.length}));
