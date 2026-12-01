import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root=process.cwd(),out='D:/tmp/c13-four-arm-live-20261129',base='ac6c90257e61c52ce8a02ee482b9b514571d6ddc';
const [phase,version,final]=process.argv.slice(2),dir=join(out,version);
mkdirSync(dir);
const git=(...args)=>execFileSync('git.exe',args,{encoding:'utf8'}).trim();
const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),dirty:git('status','--porcelain').length>0};
if(final==='final')assert(!candidate.dirty);
const env={...process.env,TEMP:'D:/tmp',TMP:'D:/tmp',GOMAXPROCS:'1',GOMEMLIMIT:'800MiB',GOGC:'10'};
const steps=[];
function run(name,args,cwd=root,input){const startedAt=new Date().toISOString(),start=performance.now();
 const r=spawnSync(process.execPath,args,{cwd,env,input,encoding:'utf8',windowsHide:true,timeout:1200000,maxBuffer:16*1024*1024});
 writeFileSync(join(dir,name+'.log'),(r.stdout??'')+(r.stderr??''));
 steps.push({name,args,cwd,startedAt,endedAt:new Date().toISOString(),durationMs:performance.now()-start,exitCode:r.status,error:r.error?.message??null});
 console.log(JSON.stringify({name,exitCode:r.status}));return r.status===0;
}
const tsx=['--max-old-space-size=768','--import','./node_modules/tsx/dist/loader.mjs'],runtime=join(root,'openclaw_runtime');
if(phase==='unit'){
 run('unit',['--max-old-space-size=768','node_modules/vitest/vitest.mjs','run','tests/unit/autonomy-live-history.test.ts',
  'tests/unit/autonomy-context-paired-behavior.test.ts','tests/unit/autonomy-context-model-call.test.ts','--maxWorkers=1','--no-file-parallelism','--reporter=json','--outputFile='+join(dir,'unit.json')]);
 run('runtime-unit',['--max-old-space-size=768','scripts/run-vitest.mjs','src/context-engine/registry/context-item-registry.test.ts',
  'src/agents/embedded-agent-runner/run/preemptive-compaction.test.ts','--maxWorkers=1','--no-file-parallelism','--reporter=json','--outputFile='+join(dir,'runtime-unit.json')],runtime);
}
else if(phase==='types')run('types',['node_modules/@typescript/native-preview/bin/tsgo.js','--project',out+'/tsconfig.json']);
else if(phase==='checks'){
 const paths=[...new Set([...git('diff',base,'--name-only','-z').split('\0'),...git('ls-files','--others','--exclude-standard','-z').split('\0')])].filter(path=>/\.(mts|ts|mjs)$/.test(path));
 run('lint',['--max-old-space-size=512','node_modules/eslint/bin/eslint.js',...paths,'--config','D:/tmp/tf1003-tf1008-20261129/eslint.config.mjs','--format=json','--output-file='+join(dir,'lint.json')]);
 run('harness',['harness/src/cli.mjs','validate','--spec','harness/specs/tasks/autonomy-context-c13-main-live.md','--since',base]);
 run('harness-plan',['harness/src/cli.mjs','run','--dry-run','--spec','harness/specs/tasks/autonomy-context-c13-main-live.md','--since',base]);
 run('comms-replay',['scripts/comms/replay.mjs']);run('comms-compare',['scripts/comms/compare.mjs']);
}else if(phase==='scripted'){
 for(const comparison of ['main','relevance']){
  const capture=join(dir,comparison);
  if(run(comparison+'-capture',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--comparison',comparison,'--scripted','--output-dir',capture],runtime)){
   run(comparison+'-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',capture,'--export-dir',join(dir,comparison+'-export')],runtime);
   if(comparison==='main')run('main-tamper',[...tsx,out+'/tamper.mts',capture,join(dir,'tamper')],runtime);
  }
 }
}else if(phase==='live'){
 assert(final==='final'&&!candidate.dirty&&process.env.LOCAL3065_API_KEY);
 const capture=join(dir,'main');
 if(run('live-capture',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--comparison','main','--output-dir',capture],runtime,
  JSON.stringify({endpoint:'http://127.0.0.1:3065/v1',model:'space-bunny',key:process.env.LOCAL3065_API_KEY}))){
  run('live-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',capture,'--export-dir',join(dir,'export')],runtime);
  run('live-tamper',[...tsx,out+'/tamper.mts',capture,join(dir,'tamper')],runtime);
 }
}else throw Error('Unknown phase');
const sourceUnchanged=git('rev-parse','HEAD')===candidate.commit&&(final!=='final'||git('status','--porcelain')==='');
const passed=sourceUnchanged&&steps.length>0&&steps.every(step=>step.exitCode===0);
writeFileSync(join(dir,'result.json'),JSON.stringify({driven_by:'agent',candidate,passed,sourceUnchanged,steps},null,2)+'\n');
console.log(JSON.stringify({phase,passed}));process.exitCode=passed?0:1;
