import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const repairs=await import('../../web/repairs.js').catch(()=>({}));
const oldImage='/functions/v1/app/image?job=original-job';
const entry={world:'original-world',tile:5,job:'original-job',original:oldImage,image:'/assets/repairs/A06/tile.png',art:'/assets/repairs/A06/art.png',share:{url:'https://unit-test.oss-cn-beijing.aliyuncs.com/render.png?signature=fake',expires_at:200000}};
const tile={idx:5,label:'A06',state:'done',mine:false,updated:1000,image:oldImage,art:oldImage+'&kind=art',prompt:'一个像素街区',nickname:'存档点',kind:'ai'};

test('world replacements update wall art and download metadata without changing ownership or other tiles',()=>{
  assert.equal(typeof repairs.applyRepairs,'function');
  const other={...tile,idx:6,label:'A07',image:'/untouched.png'};
  const state={world:{id:'original-world'},done:2,tiles:[tile,other]};
  const result=repairs.applyRepairs(state,[entry]);
  assert.equal(result.tiles[0].image,'/assets/repairs/A06/tile.png');
  assert.equal(result.tiles[0].art,'/assets/repairs/A06/art.png');
  assert.deepEqual(result.tiles[0].repairShare,entry.share);
  assert.equal(result.tiles[0].nickname,'存档点');
  assert.equal(result.tiles[0].mine,false);
  assert.deepEqual(result.tiles[1],other);
  assert.equal(state.tiles[0].image,oldImage);
  for(const replacement of [{...tile,state:'running'},{...tile,image:'/functions/v1/app/image?job=new-job'},{...tile,idx:7}]){
    assert.deepEqual(repairs.applyRepairs({world:{id:'original-world'},tiles:[replacement]},[entry]).tiles[0],replacement);
  }
  assert.deepEqual(repairs.applyRepairs({...state,world:{id:'other-world'}},[entry]),{...state,world:{id:'other-world'}});
});

test('job detail and my works use the same corrected artwork while unrelated responses stay unchanged',()=>{
  assert.equal(typeof repairs.applyRepairs,'function');
  const job={id:'original-job',world:'original-world',tile:5,state:'done',image:oldImage,art:oldImage+'&kind=art',prompt:'一个像素街区',nickname:'存档点',mode:'ai'};
  assert.equal(repairs.applyRepairs(job,[entry]).art,'/assets/repairs/A06/art.png');
  assert.equal(repairs.applyRepairs({jobs:[job]},[entry]).jobs[0].image,'/assets/repairs/A06/tile.png');
  assert.deepEqual(repairs.applyRepairs({ok:true},[entry]),{ok:true});
});

test('browser API applies repairs to read responses but never to write requests',async(t)=>{
  const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),oldFetch=globalThis.fetch;
  t.after(()=>{if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;globalThis.fetch=oldFetch;});
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=> 'fake-test-visitor-123456',setItem:()=>{}}});
  let manifestReads=0;
  globalThis.fetch=async(url,options)=>{
    if(url==='/assets/world-repairs.json'){manifestReads++;return Response.json([entry]);}
    if(url==='/functions/v1/app/state')return Response.json({world:{id:'original-world'},tiles:[tile]});
    assert.equal(url,'/functions/v1/app/release');
    assert.equal(options.method,'POST');
    return Response.json({ok:true});
  };
  const {api}=await import('../../web/common.js?repair-api-test');
  assert.equal((await api('state')).tiles[0].image,'/assets/repairs/A06/tile.png');
  assert.equal((await api('state')).tiles[0].art,'/assets/repairs/A06/art.png');
  assert.deepEqual(await api('release',{world:'original-world',tile:5}),{ok:true});
  assert.equal(manifestReads,1);
});

test('repaired QR links expire at their own deadline and never fall back to the old artwork',()=>{
  assert.equal(typeof repairs.shareAt,'function');
  assert.deepEqual(repairs.shareAt(entry.share,199),{available:true,url:entry.share.url,expires_at:200,server_time:199});
  assert.deepEqual(repairs.shareAt(entry.share,200),{available:false,expired:true,server_time:200});
  assert.deepEqual(repairs.shareAt(null,199),{available:false,server_time:199});
});

test('inline completion carries the repaired share link and explicit unavailable state into the result dialog',async()=>{
  const source=fs.readFileSync(new URL('../../web/world.js',import.meta.url),'utf8');
  const start=source.indexOf('async function pollJob(){'),end=source.indexOf('\nconst STEPS=',start);
  assert.ok(start>=0&&end>start);
  for(const repairShare of [entry.share,null]){
    const state={tiles:[{...tile,state:'running'}]};
    let shown;
    await vm.runInNewContext(source.slice(start,end)+'\npollJob();',{
      jobId:'original-job',job:null,state,selected:0,
      api:async()=>({id:'original-job',state:'done',image:entry.image,art:entry.art,repairShare}),
      arrive:idx=>{shown={...state.tiles[idx]};},refresh:()=>{},
      toast:error=>{throw new Error(error);}
    });
    assert.equal(shown.image,entry.image);
    assert.deepEqual(shown.repairShare,repairShare);
  }
});
