import {$,esc,api,uid,toast,statusText,modeNote,createURL,worldURL,download,saveBlob,ideaSets,renderShare,openViewer} from './common.js';
import {signArt,makeCard,canvasBlob,fileSafe} from './card.js';
const params=new URLSearchParams(location.search);let world=params.get('world'),tile=Number(params.get('tile')),state,jobId=null,job=null,requestId=uid(),busy=false,claimed=false,leaseUntil=0,serverOffset=0,signed=null;
let ideaIndex=0;
function ideas(){ $('#ideas').innerHTML=ideaSets[ideaIndex].map(s=>`<button type="button" class="idea-chip">${esc(s)}</button>`).join('');$('#ideas').querySelectorAll('button').forEach(b=>b.onclick=()=>{$('#prompt').value=b.textContent;count();}); }
function count(){$('#charCount').textContent=$('#prompt').value.length+' / 1000';}
$('#prompt').oninput=count;$('#shuffleIdeas').onclick=()=>{ideaIndex=(ideaIndex+1)%ideaSets.length;ideas();};ideas();
function view(id){document.body.dataset.view=id;['loadingView','promptForm','jobView','resultView','errorView'].forEach(v=>$('#'+v).hidden=v!==id);}
function error(message,title='这块地暂时无法创作',retry=false){view('errorView');$('#errorTitle').textContent=title;$('#errorMessage').textContent=message;$('#retryJob').hidden=!retry;}
function links(){document.querySelectorAll('#backWorld,#jobWorld,#resultWorld,#miniWorldLink').forEach(a=>a.href=worldURL(world)+(a.id==='resultWorld'?'&focus='+tile:''));}
function banner(){const show=state.mode==='demo'||!state.worker_online;$('#modeBanner').hidden=!show;$('#modeBanner').textContent=modeNote(state.mode,state.worker_online);}
async function load(){
  try{
    state=await api('state'+(world?'?world='+encodeURIComponent(world):''));world=state.world.id;serverOffset=state.server_time*1000-Date.now();links();
    if(!params.has('tile')||!Number.isInteger(tile)||!state.tiles[tile]){const free=state.tiles.find(t=>t.state==='empty');if(!free){error('当前画卷已没有空白地块，可以查看大家的作品。');return;}location.replace(createURL(world,free.idx));return;}
    const t=state.tiles[tile];$('#plotLabel').textContent='地块 '+t.label;$('#plotCoordinates').textContent=t.label;$('#plotState').textContent=statusText[t.state];
    banner();
    const blocks=await (await fetch('/assets/world-blocks.json')).json(),b=blocks.blocks[tile];
    $('#createMiniMap').style.aspectRatio=blocks.width+'/'+blocks.height;
    if(b)$('#miniMarker').innerHTML=`<svg viewBox="0 0 ${blocks.width} ${blocks.height}" preserveAspectRatio="none" aria-hidden="true"><polygon points="${b.core.map(([x,y])=>(x*blocks.width).toFixed(1)+','+(y*blocks.height).toFixed(1)).join(' ')}"/></svg>`;
    if(t.state==='done'){showResult({image:t.art||t.image,prompt:t.prompt,nickname:t.nickname,mode:t.kind,repairShare:t.repairShare});return;}
    if(t.mine&&t.job){jobId=t.job;await pollJob();return;}
    if(state.world.archived){error('这幅画卷已归档，前往当前画卷继续创作。');return;}
    const result=await api('claim',{world,tile});leaseUntil=result.lease_until||0;claimed=true;view('promptForm');$('#plotState').textContent='等待你的想象';
  }catch(e){error(e.message);}
}
$('#promptForm').onsubmit=async e=>{
  e.preventDefault();if(busy)return;const prompt=$('#prompt').value.trim();if(!prompt){toast('先写下一点想法吧');return;}busy=true;$('#submitButton').disabled=true;$('#submitButton').textContent='正在提交…';
  try{const r=await api('submit',{world,tile,prompt,nickname:$('#nickname').value,request_id:requestId});jobId=r.job;claimed=false;await pollJob();}
  catch(e){toast(e.message);}finally{busy=false;$('#submitButton').disabled=false;$('#submitButton').innerHTML='让想象发生 <span>↗</span>';}
};
const signInfo=()=>({nickname:job.nickname||'一位造梦者',label:state.tiles[tile].label,date:job.finished_at});
function showResult(j){
  job=j;j.finished_at=j.finished_at||(state.tiles[tile].state==='done'?state.tiles[tile].updated:Date.now());view('resultView');const demo=j.mode==='demo',art=j.art||j.image;
  $('#plotState').textContent=demo?'演示图 · 未生成':'已点亮';$('#resultView .section-kicker').textContent=demo?'流程演示 / 尚未生成真实作品':'03 / 你的想象，已加入世界';$('#resultView h2').innerHTML=demo?'这是一张参考裁片，<br>还不是你的创作结果。':'世界因为你，<br>又多了一种可能。';$('#saveWork').textContent=demo?'↓ 保存参考裁片':'↓ 保存我的作品卡';
  const box=$('#plotArt');box.innerHTML=`<img class="result-image" src="${esc(art)}" alt="${esc(demo?'街区参考裁片':j.prompt)}"><span class="zoom-hint">⤢ 点击放大 · 滚轮缩放</span>`;box.classList.add('zoomable');
  box.onclick=()=>{const img=$('.result-image');if(img)openViewer(img.src,j.prompt);};
  $('#resultPrompt').textContent=j.prompt;$('#resultMeta').textContent=`${j.nickname||'一位造梦者'} · ${state.tiles[tile].label}${demo?' · 未执行图生图':''}`;$('#modeBanner').hidden=!demo;$('#modeBanner').textContent=modeNote(j.mode,true);
  const share=$('#resultShare');share.dataset.tile=String(tile);share.innerHTML='';
  if(!demo){renderShare(share,world,tile,j.repairShare);decorate(art);}
}
async function decorate(src){
  if(signed?.src===src)return;
  let canvas;try{canvas=await signArt(src,signInfo());}catch{return;}
  if(job?.art!==src&&job?.image!==src)return;
  const url=URL.createObjectURL(await canvasBlob(canvas));if(signed)URL.revokeObjectURL(signed.url);
  signed={src,url,canvas};const img=$('.result-image');if(img)img.src=url;
}
async function saveWork(){
  const b=$('#saveWork');if(b.disabled)return;const art=job.art||job.image;
  if(job.mode==='demo')return download(art,`云栖世界-${state.tiles[tile].label}.png`);
  b.disabled=true;const label=b.textContent;b.textContent='正在排版…';
  try{
    const canvas=signed?.src===art?signed.canvas:await signArt(art,signInfo());
    const card=await makeCard(canvas,{...signInfo(),prompt:job.prompt,worldTitle:state.world.title});
    saveBlob(await canvasBlob(card),`云栖世界-${state.tiles[tile].label}-${fileSafe(job.nickname)}.png`);
  }finally{b.disabled=false;b.textContent=label;}
}
async function pollJob(){
  if(!jobId)return;
  try{job=await api('job?id='+encodeURIComponent(jobId));$('#plotState').textContent=statusText[job.state];
    if(job.state==='done'){showResult(job);return;}
    if(job.state==='failed'){error(job.error,'这次创作没有完成',true);return;}
    view('jobView');const queued=job.state==='queued';$('#jobTitle').textContent=queued?'创意已收到，等待处理':'你的世界，正在生长';$('#jobStage').textContent=job.stage+(job.queue_position>0?` · 队列第 ${job.queue_position} 位`:'');$('#jobPrompt').textContent=job.prompt;$('#step2').classList.toggle('active',!queued);$('#step2').textContent=queued?'○ 等待生成端接单':'○ 生成你的作品';
    const box=$('#plotArt');box.classList.remove('zoomable');box.onclick=null;box.innerHTML=queued?'<div class="plot-placeholder"><span>✧</span><h3>你的想法已保留</h3><p>现场生成端接单后开始创作</p></div>':'<div class="plot-placeholder generating"><span>✳</span><h3>正在创作你的作品</h3><p>完成后将在这里展示结果</p></div>';
  }catch(e){toast(e.message);}
}
async function another(){
  try{if(claimed)await api('release',{world,tile});const next=await api('state');const empty=next.tiles.filter(t=>t.state==='empty');if(!empty.length){toast('暂时没有空白地块，可以先欣赏全景');return;}const chosen=empty[Math.floor(Math.random()*empty.length)];location.href=createURL(next.world.id,chosen.idx);}catch(e){toast(e.message);}
}
$('#createAgain').onclick=another;$('#chooseAnother').onclick=another;
$('#retryJob').onclick=async()=>{requestId=uid();$('#prompt').value=job?.prompt||$('#prompt').value;$('#nickname').value=job?.nickname||'';count();view('promptForm');};
$('#saveWork').onclick=()=>saveWork().catch(e=>toast(e.message));
setInterval(async()=>{if(claimed&&!$('#promptForm').hidden){try{const r=await api('claim',{world,tile});leaseUntil=r.lease_until||0;}catch(e){claimed=false;error(e.message);}}},30000);
setInterval(()=>{if(jobId&&!['done','failed'].includes(job?.state))pollJob();},2000);
setInterval(()=>{if(claimed&&leaseUntil){const secs=Math.max(0,Math.ceil(leaseUntil-(Date.now()+serverOffset)/1000));$('#leaseHint').textContent='地块已为你保留 · 本页停留期间自动续期';if(!secs)$('#leaseHint').textContent='正在续期，请保持页面连接';}},1000);
await load();
