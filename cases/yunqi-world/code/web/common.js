import {applyRepairs,shareAt} from './repairs.js';
let repairsPromise;
function loadRepairs(){
  if(!repairsPromise)repairsPromise=fetch('/assets/world-repairs.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw new Error('修复素材清单加载失败，请刷新');return r.json();}).catch(e=>{repairsPromise=null;throw e;});
  return repairsPromise;
}
export const API='/functions/v1/app';
export const $ = (s, root=document) => root.querySelector(s);
export const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function uid() { return [...crypto.getRandomValues(new Uint8Array(24))].map(x=>x.toString(16).padStart(2,'0')).join(''); }
let visitor = localStorage.getItem('yunqi-visitor');
if (!visitor || visitor.length < 20) { visitor=uid(); localStorage.setItem('yunqi-visitor',visitor); }
export async function api(path, data, headers={}) {
  const r=await fetch(API+'/'+path,{method:data===undefined?'GET':'POST',headers:{'X-Visitor':visitor,...(data===undefined?{}:{'Content-Type':'application/json'}),...headers},body:data===undefined?undefined:JSON.stringify(data)});
  let result={};
  try{result=await r.json();}catch{}
  if(!r.ok) throw new Error(result.error || '连接暂时中断，请稍后重试');
  if(data===undefined&&['state','job','my-jobs'].includes(path.split('?')[0]))return applyRepairs(result,await loadRepairs());
  return result;
}
let toastTimer;
export function toast(message) {
  let el=$('#toast'); if(!el){el=document.createElement('div');el.id='toast';el.setAttribute('role','status');document.body.append(el);}
  el.textContent=message; el.classList.add('visible'); clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),4000);
}
export const statusText={empty:'等待想象',reserved:'有人正在构思',queued:'排队中',running:'正在创作',awaiting:'等待作品回传',done:'已点亮',failed:'等待重试'};
export function modeNote(mode, workerOnline=true) {
  if(mode==='demo') return '演示模式 · 不会按输入生成新图，仅展示原画裁片';
  return workerOnline?'现场生成端在线 · 作品由 Qoder Agent SDK 实时创作':'现场生成端暂未连接 · 提交会先排队，恢复后继续创作';
}
export function worldURL(world){return '/?world='+encodeURIComponent(world);}
export function createURL(world,tile){return '/create.html?world='+encodeURIComponent(world)+'&tile='+tile;}
export const ideaSets=[['一座把梦变成电影的水上影院','猫咪和机器人一起经营的茶馆','在屋顶种一片会唱歌的森林'],['一艘停在街角的星际飞船','把快乐做成云朵送给路人的小店','一所任何年龄都可以入学的魔法学校'],['给未来的自己写信的邮局','人和 AI 一起发明玩具的工坊','一座收集全宇宙日落的博物馆']];
export function bindDialogs(){
  document.querySelectorAll('dialog').forEach(d=>{d.addEventListener('click',e=>{if(e.target===d){const b=d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)d.close();}});});
  document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>b.closest('dialog').close()));
}
export async function download(url,name){
  const r=await fetch(url); if(!r.ok)throw new Error('下载未完成，请重试');
  saveBlob(await r.blob(),name);
}
export function saveBlob(blob,name){
  const u=URL.createObjectURL(blob), a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000);
}
let viewer=null;
// Full-screen artwork viewer: wheel zooms around the cursor, drag pans, double-click toggles, Esc / empty-area click closes.
export function openViewer(src,alt=''){
  if(!viewer){
    const d=document.createElement('dialog');d.className='viewer-dialog';
    d.innerHTML='<div class="viewer-stage"><img alt=""></div><div class="viewer-bar"><button type="button" data-zoom="-1" aria-label="缩小">−</button><button type="button" class="viewer-scale" title="恢复原始大小">100%</button><button type="button" data-zoom="1" aria-label="放大">＋</button><span class="viewer-tip">滚轮缩放 · 拖动平移 · 双击切换</span></div><button type="button" class="viewer-close" aria-label="关闭">×</button>';
    document.body.append(d);
    const stage=$('.viewer-stage',d),img=$('img',d),scaleBtn=$('.viewer-scale',d);
    let s=1,x=0,y=0,drag=null,moved=false;
    const clamp=()=>{const b=stage.getBoundingClientRect(),mx=Math.max(0,(img.clientWidth*s-b.width)/2+40),my=Math.max(0,(img.clientHeight*s-b.height)/2+40);x=Math.min(mx,Math.max(-mx,x));y=Math.min(my,Math.max(-my,y));};
    const apply=()=>{img.style.transform=`translate(calc(-50% + ${x}px),calc(-50% + ${y}px)) scale(${s})`;stage.classList.toggle('zoomed',s>1.001);scaleBtn.textContent=Math.round(s*100)+'%';};
    const zoomAt=(ns,mx,my)=>{
      ns=Math.min(6,Math.max(1,ns));const b=stage.getBoundingClientRect();
      if(mx===undefined){mx=b.width/2;my=b.height/2;}else{mx-=b.left;my-=b.top;}
      const cx=b.width/2,cy=b.height/2,px=(mx-cx-x)/s,py=(my-cy-y)/s;s=ns;
      if(s<=1.001){s=1;x=0;y=0;}else{x=mx-cx-s*px;y=my-cy-s*py;clamp();}
      apply();
    };
    viewer={d,img,reset:()=>{s=1;x=0;y=0;apply();}};
    stage.addEventListener('wheel',e=>{e.preventDefault();zoomAt(s*Math.exp(-e.deltaY*0.0015),e.clientX,e.clientY);},{passive:false});
    stage.addEventListener('dblclick',e=>{e.preventDefault();zoomAt(s>1.001?1:2.5,e.clientX,e.clientY);});
    stage.addEventListener('pointerdown',e=>{if(e.button!==0)return;moved=false;drag={x:e.clientX,y:e.clientY,ox:x,oy:y};if(s>1)stage.setPointerCapture(e.pointerId);});
    stage.addEventListener('pointermove',e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;if(s>1){x=drag.ox+dx;y=drag.oy+dy;clamp();apply();}});
    stage.addEventListener('pointerup',()=>{drag=null;});stage.addEventListener('pointercancel',()=>{drag=null;});
    stage.addEventListener('click',e=>{if(moved){moved=false;return;}if(e.target===stage)d.close();});
    d.querySelectorAll('[data-zoom]').forEach(b=>b.onclick=()=>zoomAt(s*Math.pow(1.35,Number(b.dataset.zoom))));
    scaleBtn.onclick=()=>zoomAt(1);$('.viewer-close',d).onclick=()=>d.close();
    d.addEventListener('keydown',e=>{if(e.key==='+'||e.key==='=')zoomAt(s*1.35);else if(e.key==='-'||e.key==='_')zoomAt(s/1.35);else if(e.key==='0')zoomAt(1);else return;e.preventDefault();});
    d.addEventListener('close',()=>{viewer.reset();img.removeAttribute('src');});
  }
  viewer.img.src=src;viewer.img.alt=alt;viewer.reset();
  if(!viewer.d.open)viewer.d.showModal();
}
const SHARE_FALLBACK='扫码下载暂不可用，仍可在电脑保存';
let shareTimer=null;
// Phone download QR: the code carries Bailian's own temporary link, so the phone never touches this computer.
export async function renderShare(box,world,tile,repairShare){
  clearTimeout(shareTimer);
  box.innerHTML='<p class="share-note muted">正在准备扫码下载…</p>';
  let r;
  try{r=await api('share?world='+encodeURIComponent(world)+'&tile='+tile);}catch{r={available:false};}
  if(repairShare!==undefined)r=shareAt(repairShare,r.server_time??Math.floor(Date.now()/1000));
  if(!box.isConnected||box.dataset.tile!==String(tile))return;
  if(!r.available||typeof window.qrcode!=='function'){box.innerHTML=`<p class="share-note muted">${r.expired?'下载链接已过 24 小时有效期 · ':''}${SHARE_FALLBACK}</p>`;return;}
  let svg;
  try{const q=window.qrcode(0,'M');q.addData(r.url);q.make();svg=q.createSvgTag({cellSize:4,margin:0,scalable:true});}catch{box.innerHTML=`<p class="share-note muted">${SHARE_FALLBACK}</p>`;return;}
  const until=new Date(r.expires_at*1000),hm=String(until.getHours()).padStart(2,'0')+':'+String(until.getMinutes()).padStart(2,'0');
  box.innerHTML=`<div class="share-qr" role="img" aria-label="作品下载二维码">${svg}</div><div class="share-text"><strong>手机扫码，保存原图</strong><span class="muted">临时链接 24 小时有效 · 至${until.toDateString()===new Date().toDateString()?'今天':'明天'} ${hm}，请尽快保存</span></div>`;
  shareTimer=setTimeout(()=>{if(box.isConnected&&box.dataset.tile===String(tile))box.innerHTML=`<p class="share-note muted">下载链接已过 24 小时有效期 · ${SHARE_FALLBACK}</p>`;},Math.max(0,(r.expires_at-r.server_time)*1000));
}
