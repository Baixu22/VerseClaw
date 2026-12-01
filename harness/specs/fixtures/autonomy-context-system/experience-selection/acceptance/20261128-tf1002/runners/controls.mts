import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { verifyCooldown } from 'file:///C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/run-experience-cooldown.mts';
import { computeContextHandleId } from 'file:///C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/shared/types/context-folding.ts';
const [source, output]=process.argv.slice(2);
mkdirSync(output);
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const read=(p:string)=>JSON.parse(readFileSync(p,'utf8'));
const write=(p:string,data:unknown)=>writeFileSync(p,JSON.stringify(data,null,2)+'\n');
const files=(dir:string,prefix=''):Record<string,string>=>Object.fromEntries(readdirSync(join(dir,prefix),{withFileTypes:true}).flatMap(e=>e.isDirectory()?Object.entries(files(dir,prefix+e.name+'/')):[[prefix+e.name,hash(readFileSync(join(dir,prefix,e.name)))]]));
const results=[];
for(const kind of ['summary','history','operation','cost','owner-body','generated','duplicate-request','checkpoint','attempt','sequence','conflicting-order','retention-cost','frozen-source','protection-kind','handle-mode']) {
 const dir=join(output,kind);cpSync(source,dir,{recursive:true});
 if(kind==='summary'){const p=join(dir,'cooldown-recovery.json'),r=read(p);r.summary.cooldownMisses=0;write(p,r);}
 else { const p=join(dir,'cases/cooldown-recovered/raw.json'),r=read(p);
   if(kind==='history')r.cooldown.retainedHistory.pop();
   if(kind==='operation')r.events=r.events.filter((e:{evidence:{trigger:string}})=>e.evidence.trigger!=='operation');
   if(kind==='cost')r.cooldown.maintenance.costUsd=0;
   if(kind==='owner-body')r.cooldown.afterPreparation.full_content='Changed advice';
   if(kind==='generated')r.generatedOpportunities.pop();
   if(kind==='duplicate-request') {
     const first=r.generatedOpportunities[0].metadata.opportunity;
     r.generatedOpportunities[1].metadata.opportunity={...first};
   }
   if(kind==='checkpoint')r.generatedOpportunities[0].metadata.opportunity.scope.checkpointId='sha256:'+'a'.repeat(64);
   if(kind==='attempt')r.generatedOpportunities[0].metadata.opportunity.scope.attemptId='sha256:'+'a'.repeat(64);
   if(kind==='sequence')r.generatedOpportunities.forEach((row:{metadata:{sequence:number}},index:number)=>row.metadata.sequence=index);
   if(kind==='retention-cost')r.cooldown.maintenance.opportunityWrites=r.cooldown.maintenance.opportunityWrites.filter((row:{kind:string})=>row.kind!=='retention');
   if(kind==='frozen-source')r.cooldown.original.action='Use a different frozen principle';
   if(kind==='protection-kind')r.cooldown.original.metadata.experienceKind='fact';
   if(kind==='handle-mode')for(const rows of [r.cooldown.history,r.cooldown.retainedHistory])rows[0].receipts.condition.allowedExpansion.modes=['aggregate'];
   if(kind==='conflicting-order') {
     const resource=r.cooldown.history[0].receipts.selection.resourceId;
     const receipt=JSON.parse(r.cooldown.receiptFiles[resource]); receipt.sequence+=1;
     const content=JSON.stringify(receipt);r.cooldown.receiptFiles[resource]=content;
     for(const rows of [r.cooldown.history,r.cooldown.retainedHistory])
       for(const row of rows)if(row.receipts.selection.resourceId===resource){
         const handle=row.receipts.selection;handle.checksum='sha256:'+hash(Buffer.from(content));
         handle.handleId=computeContextHandleId(handle,(value:string)=>hash(Buffer.from(value)));
       }
   }
   write(p,r);
 }
 const manifest=files(dir);delete manifest['integrity.json'];write(join(dir,'integrity.json'),{schema:'ExperienceCooldownIntegrity/v1',files:manifest});
 let error='';try{verifyCooldown(dir);}catch(e){error=String(e);}
 assert(error,kind+' was accepted');assert(!error.includes('cooldown-evidence-integrity'),kind+' only failed the byte manifest');
 results.push({kind,rejected:true,error});
}
write(join(output,'results.json'),{driven_by:'agent',passed:true,results});
console.log(JSON.stringify({passed:true,controls:results.length}));
