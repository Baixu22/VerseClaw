import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root='C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX', out='D:/tmp/tf1003-tf1008-20261129';
const [name,memory,heavy,...args]=process.argv.slice(2);
mkdirSync(out,{recursive:true});
const git=(...argv)=>execFileSync('git.exe',argv,{cwd:root,encoding:'utf8'}).trim();
const paths=[...new Set([...git('diff','406b62a406fec4b5785a252479253ba817e48dff','--name-only','-z').split('\0'),...git('ls-files','--others','--exclude-standard','-z').split('\0')])].filter(Boolean);
const job={id:'tf1003-1008-20261129-'+name,title:'TF1003-1008 '+name,owner:'codex/autoresearch-01a21c8d',threadId:'01a21c8d-a769-7a50-9798-977f9400874b',cwd:root,
 argv:['C:/Program Files/nodejs/node.exe',...args],priority:5,maxSeconds:1800,
 resources:{memoryMiB:Number(memory),commitMiB:Number(memory)+512,cpuSlots:1,diskMiB:heavy==='true'?2048:256,heavy:heavy==='true',exclusive:['tf1003-1008-01a21c8d']},dependsOn:[],
 bindings:[...paths.map(p=>join(root,p)),join(root,'package.json'),join(root,'pnpm-lock.yaml'),
  ...['tsconfig.json','eslint.config.mjs','verify-live-controls.mts','verify-policy-candidate.mts'].map(p=>join(out,p)),
  ...args.filter(p=>p.startsWith(out+'/')&&existsSync(p)&&statSync(p).isFile())].filter(existsSync)};
const path=join(out,name+'-job.json');writeFileSync(path,JSON.stringify(job,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({id:job.id,path,bindings:job.bindings.length}));
