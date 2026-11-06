import {$,esc,api,uid,toast,statusText,modeNote,worldURL,bindDialogs,download,saveBlob,ideaSets,renderShare,openViewer} from './common.js';
import {signArt,makeCard,canvasBlob,fileSafe} from './card.js';
const params=new URLSearchParams(location.search);const followCurrent=!params.has('world');let world=params.get('world'),state,selected=null,reference=false,initialized=false,lastDone=new Set(),polling=false,focused=false,layoutWarned=false;
let claimed=false,claimedTile=null,jobId=null,job=null,requestId=uid(),busy=false,createSeq=0,ideaIndex=0,signed=null;
let blocks,master={width:0,height:0};const SVG='http://www.w3.org/2000/svg';
bindDialogs();
function loadImage(src){return new Promise(res=>{const img=new Image();img.onload=()=>res(img);img.onerror=()=>res(null);img.src=src;});}
async function loadBlocks(){
  const r=await fetch('/assets/world-blocks.json');if(!r.ok)throw new Error('街区版式加载失败，请刷新');
  blocks=await r.json();const img=await loadImage(blocks.image);
  master=img?{width:img.naturalWidth,height:img.naturalHeight}:{width:blocks.width,height:blocks.height};
}
const pts=(poly,w=blocks.width,h=blocks.height)=>poly.map(([x,y])=>(x*w).toFixed(1)+','+(y*h).toFixed(1)).join(' ');
// Same integer bbox of the grown polygon that the worker paints into; the cutout PNG is exactly this size.
function frameOf(b,W=master.width,H=master.height){const xs=b.poly.map(p=>p[0]*W),ys=b.poly.map(p=>p[1]*H);const left=Math.max(0,Math.floor(Math.min(...xs))),top=Math.max(0,Math.floor(Math.min(...ys)));return{left,top,width:Math.min(W,Math.ceil(Math.max(...xs)))-left,height:Math.min(H,Math.ceil(Math.max(...ys)))-top};}
function framePercent(b){const f=frameOf(b),{width:W,height:H}=master;return`left:${f.left/W*100}%;top:${f.top/H*100}%;width:${f.width/W*100}%;height:${f.height/H*100}%`;}
function svgEl(tag,attrs){const el=document.createElementNS(SVG,tag);for(const k in attrs)el.setAttribute(k,attrs[k]);return el;}
function buildBoard(board){
  board.style.aspectRatio=blocks.width+'/'+blocks.height;
  const tiles=document.createElement('div');tiles.className='tile-layer';
  const svg=svgEl('svg',{class:'block-layer',viewBox:`0 0 ${blocks.width} ${blocks.height}`,preserveAspectRatio:'none'});
  blocks.blocks.forEach((b,idx)=>{
    const g=svgEl('g',{class:'block empty','data-idx':idx,tabindex:'0',role:'button'});
    g.append(svgEl('polygon',{class:'hot',points:pts(b.poly)}),svgEl('polygon',{class:'core',points:pts(b.core)}));
    const [cx,cy]=b.center,glyph=svgEl('text',{class:'glyph',x:(cx*blocks.width).toFixed(1),y:(cy*blocks.height).toFixed(1)}),label=svgEl('text',{class:'label',x:(cx*blocks.width).toFixed(1),y:(cy*blocks.height+18).toFixed(1)});
    glyph.textContent='+';label.textContent=b.label;g.append(glyph,label);svg.append(g);
  });
  svg.addEventListener('click',e=>{const g=e.target.closest('g.block');if(g)showTile(Number(g.dataset.idx));});
  svg.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const g=e.target.closest('g.block');if(g){e.preventDefault();showTile(Number(g.dataset.idx));}});
  board.replaceChildren(tiles,svg);
}
function render(data){
  if(state&&state.world.id!==data.world.id){lastDone=new Set();initialized=false;selected=null;$('#tileDialog').close();}
  state=data;world=data.world.id;
  $('#worldTitle').textContent=data.world.title;
  $('#doneCount').textContent=data.done;$('#totalCount').textContent=data.total;$('#peopleCount').textContent=data.participants;$('#activeCount').textContent=data.active;$('#progressBar').style.width=100*data.done/data.total+'%';
  $('#volumeLabel').textContent='VOL. '+String(data.archives.length-data.archives.findIndex(w=>w.id===world)).padStart(2,'0')+(data.world.archived?' · 已归档':'');
  $('#modePill').textContent=data.mode==='demo'?'演示模式':'AI 共创';$('#modePill').title=modeNote(data.mode,data.worker_online);
  $('#workerPill').textContent=data.worker_online?'生成端在线':'生成端离线 · 提交先排队';$('#workerPill').title=modeNote(data.mode,data.worker_online);
  const board=$('#worldBoard');
  if(data.world.layout!==blocks.layout||data.total!==blocks.blocks.length){board.replaceChildren();if(!layoutWarned){layoutWarned=true;toast(`这幅画卷的版式（${data.world.layout}）与当前街区图不一致，请重新开一幅画卷`);}return;}
  if(!board.querySelector('.block-layer'))buildBoard(board);
  const tileLayer=board.querySelector('.tile-layer'),groups=board.querySelectorAll('g.block');
  data.tiles.forEach((t,i)=>{
    const g=groups[i],sig=[t.state,t.image,t.mine].join('|');
    if(g.dataset.sig!==sig){
      g.dataset.sig=sig;g.setAttribute('class','block '+t.state+(t.mine?' mine':''));g.setAttribute('aria-label',`街区 ${t.label} · ${statusText[t.state]}`);
      g.querySelector('.glyph').textContent=['running','queued','awaiting'].includes(t.state)?'✳':t.state==='reserved'?'·':'+';
      let img=tileLayer.querySelector(`img[data-idx="${i}"]`);
      if(t.image){if(!img){img=document.createElement('img');img.className='tile-art';img.dataset.idx=i;img.style.cssText=framePercent(blocks.blocks[i]);tileLayer.append(img);}if(img.getAttribute('src')!==t.image){img.src=t.image;img.alt=t.prompt||t.label;}}
      else if(img)img.remove();
    }
    if(initialized&&t.state==='done'&&!lastDone.has(t.idx)){const img=tileLayer.querySelector(`img[data-idx="${i}"]`);for(const el of [g,img])if(el){el.classList.add('just-arrived');setTimeout(()=>el.classList.remove('just-arrived'),7000);}toast(`${t.label} 已点亮，一份新想象加入了世界`);}
  });
  lastDone=new Set(data.tiles.filter(t=>t.state==='done').map(t=>t.idx));initialized=true;
  $('#emptyIntro').hidden=data.done>0||data.active>0||reference;
  $('#randomTile').disabled=!!data.world.archived||!data.tiles.some(t=>t.state==='empty');
  $('#randomTile').firstChild.textContent=data.done===data.total?'世界已完整 ':data.world.archived?'已归档 ':'选一块，开始共创 ';
  const latest=data.tiles.filter(t=>t.state==='done').sort((a,b)=>b.updated-a.updated)[0];
  if(data.done===data.total){$('#activity').innerHTML='<span class="activity-star">✳</span><span>所有想象已相遇。这幅云栖世界，由你们共同完成。</span>';}
  else if(latest){$('#activity').innerHTML=`<span class="activity-star">✧</span><span><b>${esc(latest.nickname)}</b> 点亮了 ${latest.label} <span class="muted">· ${esc((latest.prompt||'').slice(0,32))}</span></span>`;}
  if(selected!==null&&$('#tileDialog').open){const t=data.tiles[selected];const el=$('#liveTileState');if(el)el.textContent=tileStatus(t);banner();if(t.state==='done'&&!$('#tileContent .finished-work'))arrive(selected);}
  $('#connection').textContent='共创现场 · LIVE';$('#connection').classList.remove('offline');
  if(!focused&&params.has('focus')){focused=true;const idx=Number(params.get('focus'));if(data.tiles[idx])showTile(idx);}
}
async function refresh(){if(polling)return;polling=true;try{render(await api('state'+(!followCurrent&&world?'?world='+encodeURIComponent(world):'')));}catch(e){$('#connection').textContent='连接中断 · 正在重连';$('#connection').classList.add('offline');if(!state)toast(e.message);}finally{polling=false;}}
function tileStatus(t){return t.mine&&t.state==='reserved'?'已为你保留':statusText[t.state];}
function abandon(){
  if(claimed&&claimedTile!==null)api('release',{world,tile:claimedTile}).catch(()=>{});
  claimed=false;claimedTile=null;jobId=null;job=null;busy=false;createSeq++;stopTicker();
}
function miniMap(idx){const b=blocks.blocks[idx];return`<div class="mini-map" style="aspect-ratio:${blocks.width}/${blocks.height}"><img src="${esc(blocks.image)}" alt="街区在全城的位置"><svg viewBox="0 0 ${blocks.width} ${blocks.height}" preserveAspectRatio="none" aria-hidden="true"><polygon points="${pts(b.core)}"/></svg></div>`;}
const signInfo=t=>({nickname:t.nickname,label:t.label,date:t.updated});
async function decorate(idx,t){
  const src=t.art||t.image;if(signed?.idx===idx&&signed.src===src)return;
  let canvas;try{canvas=await signArt(src,signInfo(t));}catch{return;}
  if(selected!==idx||!$('#tileArt'))return;
  const url=URL.createObjectURL(await canvasBlob(canvas));if(signed)URL.revokeObjectURL(signed.url);
  signed={idx,src,url,canvas};const img=$('#tileArt');if(img)img.src=url;
}
async function saveTile(t){
  const b=$('#saveTile');if(!b||b.disabled)return;const art=t.art||t.image;
  if(t.kind==='demo')return download(art,`云栖世界-${t.label}.png`);
  b.disabled=true;const label=b.textContent;b.textContent='正在排版…';
  try{
    const canvas=signed?.idx===t.idx&&signed.src===art?signed.canvas:await signArt(art,signInfo(t));
    const card=await makeCard(canvas,{...signInfo(t),prompt:t.prompt,worldTitle:state.world.title});
    saveBlob(await canvasBlob(card),`云栖世界-${t.label}-${fileSafe(t.nickname)}.png`);
  }finally{const now=$('#saveTile');if(now){now.disabled=false;now.textContent=label;}}
}
function showTile(idx,open=true){
  if(!state||!blocks.blocks[idx])return;if(selected!==idx)abandon();selected=idx;const t=state.tiles[idx],content=$('#tileContent'),mini=miniMap(idx);
  if(t.state==='done'){
    jobId=null;job=null;const art=t.art||t.image,demo=t.kind==='demo',shown=!demo&&signed?.idx===idx&&signed.src===art?signed.url:art;
    content.innerHTML=`<div class="finished-work"><div class="work-image" id="workImage" role="button" tabindex="0" aria-label="放大查看作品"><img id="tileArt" src="${esc(shown)}" alt="${esc(t.prompt)}"><span class="zoom-hint">⤢ 点击放大 · 滚轮缩放</span></div><div class="dialog-details"><div class="eyebrow">A LITTLE WORLD · ${t.label}</div><h2>一个想法，<br>在这里成为风景。</h2><blockquote title="${esc(t.prompt)}">${esc(t.prompt)}</blockquote><p class="muted">由 ${esc(t.nickname)} 创作${demo?' · 演示参考图':''}</p><div class="work-meta">${mini}<div class="share-box" id="tileShare" data-tile="${idx}"></div></div><div class="dialog-actions"><button class="button primary" id="saveTile">${demo?'↓ 保存参考裁片':'↓ 保存作品卡'}</button><button class="button secondary" id="anotherTile">我也来创造一块 ↗</button></div></div></div>`;
    const wrap=$('#workImage');wrap.onclick=()=>openViewer($('#tileArt').src,t.prompt);wrap.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();wrap.click();}};
    $('#saveTile').onclick=()=>saveTile(t).catch(e=>toast(e.message));$('#anotherTile').onclick=randomTile;
    if(!demo){renderShare($('#tileShare'),world,idx,t.repairShare);decorate(idx,t);}
  }else{
    content.innerHTML=`<div class="join-layout"><div class="join-story"><div class="eyebrow">YOUR SPACE IN OUR WORLD</div><h2>这一块世界，<br>交给你的想象。</h2><p class="muted">街区 ${t.label} <span class="tag" id="liveTileState">${tileStatus(t)}</span></p>${mini}<div class="join-steps"><span><b>01</b>写下一句话，自由想象</span><span><b>02</b>Qoder Agent SDK 现场作画</span><span><b>03</b>看它成为世界的一部分</span></div></div><div class="create-panel"><div class="mode-banner" id="tileModeBanner" hidden></div><div id="panelBody" class="loading-view">正在为你保留这个街区…</div></div></div>`;
    banner();openCreate(idx,t);
  }
  if(open&&!$('#tileDialog').open)$('#tileDialog').showModal();
}
function banner(){const el=$('#tileModeBanner');if(!el)return;const show=state.mode==='demo'||!state.worker_online;el.hidden=!show;el.textContent=modeNote(state.mode,state.worker_online);}
async function openCreate(idx,t){
  const seq=++createSeq;
  if(state.world.archived)return showError('这幅画卷已归档，请刷新后参与当前画卷。');
  if(!t.mine&&t.state!=='empty')return showError(t.state==='failed'?'这个街区的上一次创作没有完成，稍后会重新开放。':'这个街区正在被另一位共创者点亮，完成后会自动出现在画卷上。','这个街区已有人参与');
  if(t.mine&&t.job){jobId=t.job;job=null;return pollJob();}
  try{
    const r=await api('claim',{world,tile:idx});if(seq!==createSeq)return;
    if(r.lease_until){claimed=true;claimedTile=idx;requestId=uid();showForm();}
    else if(r.job){jobId=r.job;job=null;await pollJob();}
    else showError('这个街区正在处理中，请稍后再试。');
  }catch(e){if(seq===createSeq)showError(e.message);}
}
function ideas(){const box=$('#ideas');if(!box)return;box.innerHTML=ideaSets[ideaIndex].map(s=>`<button type="button" class="idea-chip">${esc(s)}</button>`).join('');box.querySelectorAll('button').forEach(b=>b.onclick=()=>{$('#tilePrompt').value=b.textContent;count();$('#tilePrompt').focus();});}
function count(){$('#tileCount').textContent=$('#tilePrompt').value.length+' / 1000';}
function showForm(prefill){
  const body=$('#panelBody');body.className='';
  body.innerHTML=`<form id="tileForm"><div class="section-kicker">01 / 写下你的想象</div><label class="prompt-label" for="tilePrompt">你想让这里出现什么？</label><div class="prompt-field"><textarea id="tilePrompt" maxlength="1000" required placeholder="比如：一座把梦变成电影的水上影院…"></textarea><span id="tileCount">0 / 1000</span></div><div class="inspiration-label">没有头绪？试试这些灵感 <button type="button" id="shuffleIdeas" class="text-button">换一组 ↻</button></div><div id="ideas" class="idea-chips"></div><label class="nickname-label" for="tileNickname">留下你的名字 <span>选填</span></label><input id="tileNickname" maxlength="24" placeholder="一位造梦者" autocomplete="off"><button class="button primary generate-button" id="tileSubmit" type="submit">让想象发生 <span>↗</span></button><p class="lease-hint">街区已为你保留 · 窗口打开期间自动续期，关闭即释放</p></form>`;
  if(prefill){$('#tilePrompt').value=prefill.prompt||'';$('#tileNickname').value=prefill.nickname||'';}
  ideas();count();
  $('#tilePrompt').oninput=count;$('#tilePrompt').onkeydown=e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter')$('#tileForm').requestSubmit();};
  $('#shuffleIdeas').onclick=()=>{ideaIndex=(ideaIndex+1)%ideaSets.length;ideas();};
  $('#tileForm').onsubmit=submitTile;
  $('#tilePrompt').focus();
}
async function submitTile(e){
  e.preventDefault();if(busy)return;const prompt=$('#tilePrompt').value.trim();if(!prompt){toast('先写下一点想法吧');return;}
  busy=true;const b=$('#tileSubmit');b.disabled=true;b.textContent='正在提交…';
  try{const r=await api('submit',{world,tile:selected,prompt,nickname:$('#tileNickname').value,request_id:requestId});jobId=r.job;job=null;claimed=false;claimedTile=null;await pollJob();refresh();}
  catch(err){toast(err.message);const s=$('#tileSubmit');if(s){s.disabled=false;s.innerHTML='让想象发生 <span>↗</span>';}}
  finally{busy=false;}
}
async function pollJob(){
  if(!jobId)return;const id=jobId;
  try{const j=await api('job?id='+encodeURIComponent(id));if(id!==jobId)return;job=j;
    if(j.state==='done'){Object.assign(state.tiles[selected],{state:'done',image:j.image,art:j.art,repairShare:j.repairShare,prompt:j.prompt,nickname:j.nickname,kind:j.mode,updated:Date.now()});arrive(selected);refresh();return;}
    if(j.state==='failed'){showError(j.error||'请再试一次。','这次创作没有完成',true);return;}
    showJob(j);
  }catch(err){toast(err.message);}
}
const STEPS=['读取白模','设计改造','渲染出图','拼回画卷'],STEP_FLOOR=[.03,.12,.3,.95];
const STAGE_TEXT={'读取白模':'读取这个街区的白模，看清组团的形制、高低与屋顶','设计改造':'Qoder Agent SDK 正在按你的创意做设计改造','渲染出图':'渲染出图中 · 这一步最久，请稍候','拼回画卷':'抠出组团贴回画卷，马上点亮'};
let clockOffset=0,ticker=null,finishing=false;
function fmtClock(secs){const s=Math.floor(secs);return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');}
function progressAt(secs,expected,stepIdx){
  const x=Math.min(1,secs/expected),eased=1-Math.pow(1-x,3);
  let p=secs<=expected?.9*eased:.9+.09*(1-Math.exp(-(secs-expected)/expected));
  if(stepIdx>=0)p=Math.max(p,STEP_FLOOR[stepIdx]);
  return Math.min(.99,p);
}
function tickJob(){
  const el=$('#jobElapsed');if(!el||!job){stopTicker();return;}
  const queued=job.state==='queued',from=queued?job.created_at:(job.claimed_at||job.created_at);
  const secs=Math.max(0,(Date.now()+clockOffset-from)/1000);
  el.firstChild.textContent=fmtClock(secs);el.lastChild.textContent='.'+(Math.floor(secs*10)%10);
  const expected=job.expected_seconds||45;
  if(!queued)$('#jobRing').style.strokeDashoffset=String(100-100*progressAt(secs,expected,STEPS.indexOf(job.stage)));
  $('#jobEta').textContent=queued?'排队等待中':secs<expected?`预计约 ${expected} 秒`:'比平时久一些 · 别急';
}
function startTicker(){stopTicker();ticker=setInterval(tickJob,100);tickJob();}
function stopTicker(){clearInterval(ticker);ticker=null;}
// The same square context window the worker hands to the model: the block's box with a 60% margin on every side.
function stageView(idx){
  const b=blocks.blocks[idx],{width:W,height:H}=blocks,[bx,by,bw,bh]=b.box,side=Math.max(bw*W,bh*H)*2.2,left=(bx+bw/2)*W-side/2,top=(by+bh/2)*H-side/2;
  const px=W===side?50:left/(W-side)*100,py=H===side?50:top/(H-side)*100;
  return{style:`background-size:${W/side*100}% ${H/side*100}%;background-position:${px}% ${py}%`,viewBox:`${left} ${top} ${side} ${side}`,points:pts(b.core)};
}
function showJob(j){
  const body=$('#panelBody'),queued=j.state==='queued';clockOffset=(j.now||Date.now())-Date.now();
  if(!body.querySelector('.create-job')){
    const v=stageView(selected);
    body.className='';
    body.innerHTML=`<div class="create-job" id="createJob"><div class="section-kicker">02 / 想象正在成为风景</div><div class="gen-stage"><div class="gen-tile" style="${v.style}"></div><svg class="gen-outline" viewBox="${v.viewBox}" preserveAspectRatio="none" aria-hidden="true"><polygon points="${v.points}"/></svg><div class="gen-beam"></div><svg class="gen-ring" viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="54"/><circle class="bar" id="jobRing" cx="60" cy="60" r="54" pathLength="100"/></svg><div class="gen-timer"><strong id="jobElapsed"><span>00:00</span><small>.0</small></strong><span id="jobEta"></span></div><div class="gen-meta"><span>${state.tiles[selected].label} · ${esc(j.nickname||'一位造梦者')}</span><span id="jobPhaseLabel"></span></div></div><h3 id="jobTitle"></h3><p id="jobStage" class="muted"></p><ol class="gen-steps" id="jobSteps">${STEPS.map(s=>`<li>${s}</li>`).join('')}</ol><blockquote id="jobPrompt"></blockquote><p class="muted small">可以关闭窗口继续浏览，完成后这个街区会自动点亮。</p></div>`;
    startTicker();
  }
  $('#createJob').dataset.phase=queued?'queued':'running';
  $('#jobTitle').textContent=queued?'创意已收到，排队等待':'你的世界，正在生长';
  const active=queued?-1:Math.max(0,STEPS.indexOf(j.stage));
  const ahead=Math.max(0,(j.queue_position||1)-1);
  $('#jobStage').textContent=queued?(!state.worker_online?'生成端暂未连接，恢复后会继续创作':ahead>0?`前面还有 ${ahead} 个想象在生成 · 轮到你就开始`:'等待生成端接单，马上开始'):(STAGE_TEXT[j.stage]||'Qoder Agent SDK 已接单，正在准备');
  [...$('#jobSteps').children].forEach((li,i)=>{li.className=i<active?'done':i===active?'active':'';});
  $('#jobPhaseLabel').textContent=queued?'QUEUED':'RENDERING';
  $('#jobPrompt').textContent=j.prompt;
  if(!ticker)startTicker();
}
function arrive(idx){
  if(finishing)return;
  if(!$('#createJob')){showTile(idx,false);return;}
  finishing=true;stopTicker();
  $('#createJob').dataset.phase='done';$('#jobRing').style.strokeDashoffset='0';$('#jobTitle').textContent='作品已上墙';$('#jobStage').textContent='正在为你揭开这个街区…';$('#jobEta').textContent='完成';$('#jobPhaseLabel').textContent='DONE';
  [...$('#jobSteps').children].forEach(li=>li.className='done');
  setTimeout(()=>{finishing=false;if(selected===idx&&$('#tileDialog').open)showTile(idx,false);},1200);
}
function showError(message,title='这个街区暂时无法创作',retry=false){
  stopTicker();const body=$('#panelBody');if(!body)return;body.className='';
  body.innerHTML=`<div class="create-error"><div class="section-kicker">稍等一下</div><h3>${esc(title)}</h3><p class="muted">${esc(message)}</p>${retry?'<button id="retryJob" class="button primary">保留想法，重新创作</button>':''}<button id="chooseAnother" class="button secondary">换一个空白街区 ↗</button></div>`;
  if(retry)$('#retryJob').onclick=()=>{requestId=uid();showForm({prompt:job?.prompt,nickname:job?.nickname});};
  $('#chooseAnother').onclick=randomTile;
}
$('#tileDialog').addEventListener('close',()=>{abandon();selected=null;});
setInterval(async()=>{if(!claimed||!$('#tileDialog').open)return;const tile=claimedTile;try{await api('claim',{world,tile});}catch(e){if(claimedTile===tile){claimed=false;showError(e.message);}}},30000);
setInterval(()=>{if(jobId&&$('#tileDialog').open&&!['done','failed'].includes(job?.state))pollJob();},2000);
function randomTile(){if(!state)return;const free=state.tiles.filter(t=>t.state==='empty');if(!free.length){toast('这一卷暂时没有空白街区了');return;}showTile(free[Math.floor(Math.random()*free.length)].idx);}
$('#randomTile').onclick=randomTile;
$('#referenceToggle').onclick=()=>{reference=!reference;$('#worldBoard').classList.toggle('show-reference',reference);$('#referenceCaption').hidden=!reference;$('#referenceToggle').textContent=reference?'回到共创画卷':'看看白模底图';$('#emptyIntro').hidden=reference||state?.done>0||state?.active>0;};
$('#linesToggle').onclick=()=>{const hide=$('#worldBoard').classList.toggle('no-lines');$('#linesToggle').textContent=hide?'显示街区线':'隐藏街区线';};
$('#fullScreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('.canvas-section').requestFullscreen();}catch{toast('当前浏览器不支持全屏');}};
async function exportWorld(){
  const base=await loadImage(blocks.image);if(!base)throw new Error('底图未加载，请重试');
  const W=base.naturalWidth,H=base.naturalHeight,c=document.createElement('canvas');c.width=W;c.height=H;const ctx=c.getContext('2d');
  ctx.drawImage(base,0,0,W,H);
  const done=state.tiles.filter(t=>t.state==='done'&&t.image);
  const images=await Promise.all(done.map(t=>loadImage(t.image)));
  done.forEach((t,i)=>{if(!images[i])return;const f=frameOf(blocks.blocks[t.idx],W,H);ctx.drawImage(images[i],f.left,f.top,f.width,f.height);});
  if(!$('#worldBoard').classList.contains('no-lines')){ctx.strokeStyle='#8c9a8673';ctx.lineWidth=2;ctx.setLineDash([10,10]);for(const b of blocks.blocks){ctx.beginPath();b.poly.forEach(([x,y],k)=>k?ctx.lineTo(x*W,y*H):ctx.moveTo(x*W,y*H));ctx.closePath();ctx.stroke();}}
  const blob=await new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('拼接未完成，请重试')),'image/png'));
  saveBlob(blob,`云栖世界-${world}.png`);
}
$('#exportWorld').onclick=async()=>{if(!state?.done){toast('还没有作品，先点亮一块世界吧');return;}const b=$('#exportWorld');b.disabled=true;b.textContent='正在拼接…';try{await exportWorld();}catch(e){toast(e.message);}finally{b.disabled=false;b.textContent='↓ 保存画卷';}};
$('#myWorks').onclick=async()=>{try{const {jobs}=await api('my-jobs');$('#worksList').innerHTML=jobs.length?jobs.map(j=>{const pic=j.art||j.image;return`<a class="my-work-row" href="${worldURL(j.world)}&focus=${j.tile}" data-world="${esc(j.world)}" data-tile="${j.tile}">${pic?`<img src="${esc(pic)}" alt="作品">`:'<span class="work-placeholder">✧</span>'}<div><strong>${esc(j.prompt)}</strong><small>${statusText[j.state]||j.state}${j.mode==='demo'?' · 演示作品':''}</small></div><span>↗</span></a>`;}).join(''):'<div class="empty-list">还没有作品。选一个空白街区，留下你的第一份想象。</div>';$('#worksList').querySelectorAll('a').forEach(a=>a.onclick=e=>{if(a.dataset.world!==world)return;e.preventDefault();$('#worksDialog').close();showTile(Number(a.dataset.tile));});$('#worksDialog').showModal();}catch(e){toast(e.message);}};
try{await loadBlocks();}catch(e){toast(e.message);throw e;}
await refresh();setInterval(refresh,2000);
