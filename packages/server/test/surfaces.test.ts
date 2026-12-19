import { expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startTestEngine, until } from '../../core/test/engine/harness';
import { NEXT_DEFAULTS } from '@conclave/core/client/people.ts';
import { SurfaceStore } from '@conclave/core/surface/store.ts';
import { openWs } from './helpers';
import { startServer } from '../src/app';

const offer = {op:'offer',offerId:'mix',title:'Gain',brief:'Adjust gain',because:'Adjust gain',placement:'panel'};
const create = {op:'create',offerId:'mix',spec:{
  v:1,catalogId:'conclave:kit/1',surfaceId:'controls',title:'Gain',placement:'panel',
  fields:{gain:{type:'number',min:1,max:10,writable:true},status:{type:'string',maxLength:100}},
  dataModel:{gain:1},tellAgent:['gain'],
  components:[{id:'root',component:'Group',children:['gain','apply']},{id:'gain',component:'Dial',label:'Gain',value:{'@path':'/gain'}},{id:'apply',component:'Button',label:'Apply',action:{event:{name:'apply'}}}],
  actions:{apply:{label:'Apply',run:'save'},send:{label:'Send',submit:true}},
  runs:{save:{tool:'Bash',on:'action',input:{command:'touch gain-{{gain}}'}}},
}};
const script = [[{tool:'ShowSurface',input:offer}],[{text:'Choose controls.'}],[{tool:'ShowSurface',input:create}],[{text:'Ready.'}],[{text:'Submitted.'}]];
const overrides = {ui:{theme:'system' as const,next:true}};

test('owner offer, quiet commits, real Apply, isolated state and pinned template reuse over HTTP',async () => {
  const t = await startTestEngine({script,approve:'allow',overrides});
  const e = t.engine;
  const token = crypto.randomUUID();
  e.config.update({server:{...e.config.get().server,token}});
  const server = startServer(e,{host:'127.0.0.1',port:0});
  try {
    const request = async (path:string,body?:unknown,method = body ? 'POST':'GET',auth: string = token) => {
      const r = await fetch(server.url+'/api/'+path,{method,headers:{authorization:`Bearer ${auth}`,'content-type':'application/json'},body:JSON.stringify(body)});
      return {status:r.status,body:await r.json()};
    };
    const {id} = await e.createSession({cwd:t.cwd,agent:'coder'});
    const session = 'sessions/'+id;
    const url = session+'/surfaces';
    const input = url+'/controls/input';
    const pins = 'next/surface-templates';
    const runner = e.runnerFor(id);
    runner.noteDelayMs = 10;
    expect((await request('me',{next:{adaptive:true}},'PATCH')).status).toBe(200);
    expect((await request(url)).status).toBe(404);
    expect((await request('me',{next:{adaptiveUi:true}},'PATCH')).status).toBe(200);
    expect((await request(url)).status).toBe(404);
    expect((await request(pins)).status).toBe(404);
    const classic = e.repos.sessions.get(id)!;
    expect(e.toolsFor(classic,e.agentFor(classic),classic.mode,0).some(t => t.name === 'ShowSurface')).toBe(false);
    expect((await request('me',{next:{look:'next'}},'PATCH')).status).toBe(200);
    expect((await request(url)).status).toBe(200);
    await expect(e.surfaces.show(id,create,'fake')).rejects.toThrow('Offer it first');
    await t.run(id,'Adjust gain');
    expect(t.requests[0]).toContain('ShowSurface');
    expect((await request(url)).body.offers[0].offerId).toBe('mix');
    const password = crypto.randomUUID();
    expect((await request('people',{name:'alice',password})).status).toBe(200);
    const member = (await request('login',{account:'alice',password,name:'phone'},'POST','')).body.token;
    expect(member).toBeString();
    const ws = server.url.replace('http','ws')+'/api/ws?token=';
    const ownerSocket = await openWs(ws+token);
    const memberSocket = await openWs(ws+member);
    const accept = {accept:true,baseRevision:e.surfaces.snapshot(id).offerRevision};
    expect((await request(session+'/surface-offers/mix',accept,'POST',member)).status).toBe(404);
    expect((await request(session+'/surface-offers/mix',accept)).status).toBe(200);
    expect(await until(() => t.requests.length >= 4 && !runner.busy)).toBe(true);
    expect(t.requests[2]).toContain('accepted surface offer');
    const state = (await request(url)).body.surfaces[0];
    expect(state.spec.surfaceId).toBe('controls');
    expect((await ownerSocket.next(f => f.type === 'surface.updated' && f.op === 'create')).sessionId).toBe(id);
    expect(memberSocket.frames.some(f => f.type === 'surface.updated')).toBe(false);
    ownerSocket.close(); memberSocket.close();
    const baseRevision = state.revision;
    const invoke = {baseRevision,invoke:'apply'};
    expect((await request(input,invoke,'POST',member)).status).toBe(404);
    expect((await request(pins,undefined,'GET',member)).status).toBe(404);
    expect((await request(input,{...invoke,command:'echo no'})).status).toBe(400);
    expect((await request(input,{...invoke,invoke:'other'})).status).toBe(404);
    for (const change of [{field:'gain',value:'2'},{field:'gain',value:55},{field:'status',value:'done'}]) {
      expect((await request(input,{baseRevision,changes:[change]})).status).toBe(400);
    }
    let revision = baseRevision;
    for (const value of [3,7]) {
      const result = await request(input,{baseRevision:revision,changes:[{field:'gain',value}]});
      expect(result.status).toBe(200);
      revision = result.body.revision;
    }
    await Bun.sleep(70);
    expect(t.requests.length).toBe(4);
    expect(runner.pendingNoteCount).toBe(1);
    expect(t.approvals).toHaveLength(0);
    expect(existsSync(join(t.cwd,'gain-7'))).toBe(false);
    expect((await request(input,invoke)).status).toBe(409);
    const other = await e.createSession({cwd:t.cwd});
    expect((await request(input.replace(id,other.id),{baseRevision:revision,invoke:'apply'})).status).toBe(404);
    const applied = await request(input,{baseRevision:revision,invoke:'apply'});
    expect(applied.status).toBe(200);
    expect(t.approvals.join()).toContain('touch gain-7');
    expect(existsSync(join(t.cwd,'gain-7'))).toBe(true);
    expect(t.requests.length).toBe(4);
    expect((await request(input,{baseRevision:applied.body.revision,invoke:'send'})).status).toBe(200);
    expect(await until(() => t.requests.length === 5 && !runner.busy)).toBe(true);
    expect(t.requests[4]).toContain('owner pressed send');
    const pin = {sessionId:id,surfaceId:'controls',name:'Mix',pin:true};
    expect((await request(pins,pin)).status).toBe(400);
    expect((await request(pins,{...pin,baseRevision})).status).toBe(409);
    expect((await request(url+'/controls/layout',{baseRevision,hidden:['gain']},'PATCH')).status).toBe(409);
    expect((await request(url+'/controls?baseRevision='+baseRevision,undefined,'DELETE')).status).toBe(409);
    expect(e.surfaces.templates()).toEqual([]);
    const template = (await request(pins,{...pin,baseRevision:e.surfaces.snapshot(id).surfaces[0]!.revision})).body;
    expect(template.pinned).toBe(true);
    expect(template.spec.runs).toBeUndefined();
    expect(template.spec.dataModel).toEqual({});
    const fresh = new SurfaceStore(e);
    expect(fresh.snapshot(id).surfaces[0].dataModel.gain).toBe(7);
    expect(fresh.templates()[0].id).toBe(template.id);
    const reuse = {op:'create',template:template.id,surfaceId:'fresh',dataModel:{gain:4},runs:create.spec.runs};
    await fresh.show(other.id,reuse,'new');
    expect(fresh.snapshot(other.id).surfaces[0].dataModel.gain).toBe(4);
    expect(fresh.templates()[0].uses).toBe(1);
    expect((await request(pins+'/'+template.id,{baseRevision:template.revision,pinned:false},'PATCH')).status).toBe(200);
    await expect(fresh.show(other.id,{...reuse,surfaceId:'again'},'again')).rejects.toThrow('Unknown pinned');
    expect((await request(session,{chat:{adaptiveUi:false}},'PATCH')).status).toBe(200);
    expect((await request(url)).status).toBe(404);
    await e.deleteSession(id);
    expect(e.repos.kv.keys('surfaces:')).not.toContain('surfaces:'+id);
  } finally { await server.stop(); await t.close(); }
},15000);

test('approval rejection and deny rules stop surface runs; media reads stay scoped',async () => {
  const opts: Parameters<typeof startTestEngine>[0] = {script:[[{text:'ok'}]],approve:'deny',overrides:{...overrides,permissions:{mode:'default',deny:['Bash(touch gain-2)'],ask:[],allow:[],additionalDirectories:[]}}};
  const t = await startTestEngine(opts);
  const e = t.engine;
  try {
    const s = await e.createSession({cwd:t.cwd,chat:{adaptiveUi:true},agent:'coder'});
    expect(e.surfaces.allowed(s)).toBe(false);
    e.people.update('owner',{settings:{next:{...NEXT_DEFAULTS,look:'next'}}});
    const id = s.id;
    for (const patch of [{accountId:'other'},{incognito:true},{meta:{untrusted:true}},{routineId:'r'},{parentId:'s'}]) expect(e.surfaces.allowed({...s,...patch})).toBe(false);
    expect(e.toolsFor(s,e.agentFor(s),s.mode,1).some(t => t.name === 'ShowSurface')).toBe(false);
    const available = (tools: string[], disallowedTools: string[] = []) => e.toolsFor(s,{...e.agentFor(s),tools,disallowedTools},s.mode,0).some(t => t.name === 'ShowSurface');
    expect(available(['Read'])).toBe(false);
    expect(available(['ShowSurface'])).toBe(true);
    expect(available(['ShowSurface'],['ShowSurface'])).toBe(false);
    await e.surfaces.show(id,offer,'1','Adjust gain');
    e.runnerFor(id).noteDelayMs=10;
    e.surfaces.decide(id,'mix',true,e.surfaces.snapshot(id).offerRevision!);
    expect(await until(() => t.requests.length === 1 && !e.runnerFor(id).busy)).toBe(true);
    const path = join(t.cwd,'test.png');
    writeFileSync(path,'test');
    await e.surfaces.show(id,{...create,spec:{...create.spec,assets:{src:{path}}}},'2');
    expect((await e.surfaces.asset(id,'controls','src')).mediaType).toBe('image/png');
    await expect(e.surfaces.asset(id,'controls','missing')).rejects.toThrow();
    let baseRevision = e.surfaces.snapshot(id).surfaces[0].revision;
    const apply = () => e.surfaces.input(id,'controls',{baseRevision,invoke:'apply'});
    await expect(apply()).rejects.toThrow('denied');
    expect(t.approvals).toHaveLength(1);
    baseRevision = (await e.surfaces.input(id,'controls',{baseRevision,changes:[{field:'gain',value:2}]})).revision;
    await expect(apply()).rejects.toThrow('Permission denied');
    expect(t.approvals).toHaveLength(1);
    expect(existsSync(join(t.cwd,'gain-1'))).toBe(false);
    expect(existsSync(join(t.cwd,'gain-2'))).toBe(false);
    baseRevision = (await e.surfaces.input(id,'controls',{baseRevision,changes:[{field:'gain',value:3}]})).revision;
    opts.approve = 'pending';
    const off = e.bus.on(event => {
      if (event.type !== 'approval.requested') return;
      void e.surfaces.input(id,'controls',{baseRevision,changes:[{field:'gain',value:4}]});
      queueMicrotask(() => e.resolveApproval(event.approval.id,{decision:'allow',scope:'session',rule:'Bash'}));
    });
    try { await expect(apply()).rejects.toThrow(/Refresh this surface|Surface changed/); } finally { off(); }
    expect(e.surfaces.snapshot(id).surfaces[0]!.dataModel.gain).toBe(4);
    expect(e.runnerFor(id).sessionAllow).toEqual([]);
    expect(existsSync(join(t.cwd,'gain-3'))).toBe(false);
  } finally { await t.close(); }
});
