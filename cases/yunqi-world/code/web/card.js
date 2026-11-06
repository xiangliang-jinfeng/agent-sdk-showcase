const PAPER='#f6f5ef',INK='#263b32',MUTED='#7b8379',LINE='#d9ddd0',ACCENT='#b9c9ad',SEAL='#c1573a',SIGN='#3d5a48';
const SERIF='Georgia,"Songti SC","STSong",serif',SANS='-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';
export const DEFAULT_NAME='一位造梦者';
function loadImage(src){return new Promise((res,rej)=>{const img=new Image();img.onload=()=>res(img);img.onerror=()=>rej(new Error('作品图未加载完成，请稍后再试'));img.src=src;});}
export function canvasBlob(c){return new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('图片导出失败，请重试')),'image/png'));}
export function fmtDate(ms){const d=new Date(ms||Date.now());return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('.');}
export function fileSafe(s){return String(s||'').replace(/[\\/:*?"<>|\u0000-\u001f]+/g,'').trim()||DEFAULT_NAME;}
function spacing(ctx,px){if('letterSpacing' in ctx)ctx.letterSpacing=px+'px';}
function rrect(ctx,x,y,w,h,r){ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x,y,w,h,r);else ctx.rect(x,y,w,h);}
function fitFont(ctx,text,weight,size,min,family,maxWidth){for(;size>min;size-=1){ctx.font=`${weight} ${size}px ${family}`;if(ctx.measureText(text).width<=maxWidth)break;}ctx.font=`${weight} ${size}px ${family}`;return size;}
function wrap(ctx,text,maxWidth,maxLines){
  const chars=[...String(text||'').replace(/\s+/g,' ').trim()],lines=[];let line='';
  for(const ch of chars){
    if(ctx.measureText(line+ch).width<=maxWidth||!line){line+=ch;continue;}
    lines.push(line);line=ch;
    if(lines.length===maxLines)break;
  }
  if(lines.length<maxLines){if(line)lines.push(line);return lines;}
  let last=lines[maxLines-1];while(last&&ctx.measureText(last+'…').width>maxWidth)last=last.slice(0,-1);
  lines[maxLines-1]=last+'…';return lines;
}
// Signature burned into the artwork itself: soft dusk gradient, the creator's name in serif and a small red seal, like a painting.
export async function signArt(src,{nickname,label,date}){
  const img=await loadImage(src),W=img.naturalWidth,H=img.naturalHeight,u=W/1024,c=document.createElement('canvas');c.width=W;c.height=H;
  const ctx=c.getContext('2d');ctx.drawImage(img,0,0,W,H);
  const g=ctx.createLinearGradient(0,H*.6,0,H);g.addColorStop(0,'rgba(18,32,26,0)');g.addColorStop(1,'rgba(18,32,26,.72)');ctx.fillStyle=g;ctx.fillRect(0,H*.6,W,H*.4);
  const right=W-56*u,base=H-96*u,seal=40*u,name=String(nickname||DEFAULT_NAME).trim()||DEFAULT_NAME;
  ctx.fillStyle=SEAL;rrect(ctx,right-seal,base-seal+4*u,seal,seal,5*u);ctx.fill();
  ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=`600 ${15*u}px ${SERIF}`;spacing(ctx,1.5*u);ctx.fillText('云栖',right-seal/2,base-seal/2+4*u);spacing(ctx,0);
  ctx.textAlign='right';ctx.textBaseline='alphabetic';ctx.shadowColor='rgba(0,0,0,.45)';ctx.shadowBlur=10*u;ctx.shadowOffsetY=2*u;
  fitFont(ctx,name,500,46*u,22*u,SERIF,W-56*u-seal-14*u-56*u);ctx.fillStyle='#fff';ctx.fillText(name,right-seal-14*u,base);
  ctx.font=`400 ${19*u}px ${SANS}`;spacing(ctx,1*u);ctx.fillStyle='rgba(255,255,255,.86)';ctx.fillText(`街区 ${label} · 云栖世界 · ${fmtDate(date)}`,right,base+36*u);spacing(ctx,0);
  ctx.shadowColor='transparent';return c;
}
// Portrait card for saving: paper header, the signed artwork on a white mat, the prompt as a quote, attribution and footer.
export async function makeCard(art,{nickname,label,prompt,date,worldTitle}){
  const W=1200,H=1600,c=document.createElement('canvas');c.width=W;c.height=H;const ctx=c.getContext('2d');
  ctx.fillStyle=PAPER;ctx.fillRect(0,0,W,H);
  ctx.textBaseline='alphabetic';ctx.textAlign='left';ctx.fillStyle=INK;ctx.font=`600 26px ${SANS}`;ctx.fillText(worldTitle||'云栖世界',80,98);
  ctx.textAlign='right';ctx.fillStyle=MUTED;ctx.font=`500 15px ${SANS}`;spacing(ctx,4);ctx.fillText('QODER × 云栖大会',W-80,96);spacing(ctx,0);
  ctx.fillStyle=LINE;ctx.fillRect(80,126,W-160,1.5);
  const ax=80,ay=160,as=W-160;
  ctx.save();ctx.shadowColor='rgba(36,54,43,.22)';ctx.shadowBlur=44;ctx.shadowOffsetY=20;ctx.fillStyle='#fff';rrect(ctx,ax,ay,as,as,18);ctx.fill();ctx.restore();
  ctx.save();rrect(ctx,ax,ay,as,as,18);ctx.clip();ctx.drawImage(art,ax,ay,as,as);ctx.restore();
  const rowY=ay+as+54;
  ctx.textAlign='left';ctx.font=`500 16px ${SANS}`;spacing(ctx,1);const tag=`街区 ${label}`,tw=ctx.measureText(tag).width+36;
  ctx.strokeStyle='#cfd5c9';ctx.lineWidth=1.5;rrect(ctx,ax,rowY-19,tw,38,19);ctx.stroke();ctx.fillStyle='#5a7150';ctx.fillText(tag,ax+18,rowY+6);spacing(ctx,0);
  ctx.textAlign='right';ctx.fillStyle=MUTED;ctx.font=`400 17px ${SANS}`;ctx.fillText(fmtDate(date),W-80,rowY+6);
  ctx.textAlign='left';ctx.fillStyle=INK;ctx.font=`400 30px ${SERIF}`;const lines=wrap(ctx,prompt,as-28,3),lh=48,first=rowY+58;
  lines.forEach((l,i)=>ctx.fillText(l,ax+28,first+i*lh));
  ctx.fillStyle=ACCENT;ctx.fillRect(ax,first-30,3,Math.max(0,lines.length-1)*lh+38);
  const last=first+(lines.length-1)*lh;
  ctx.textAlign='right';ctx.fillStyle=SIGN;fitFont(ctx,`—— ${nickname||DEFAULT_NAME}`,500,26,18,SERIF,as);ctx.fillText(`—— ${nickname||DEFAULT_NAME}`,W-80,last+50);
  ctx.fillStyle=LINE;ctx.fillRect(80,H-110,W-160,1.5);
  ctx.textAlign='left';ctx.fillStyle=MUTED;ctx.font=`400 16px ${SANS}`;ctx.fillText('由 Qoder Agent SDK 现场创作',80,H-62);
  ctx.textAlign='right';ctx.font=`500 13px ${SANS}`;spacing(ctx,4);ctx.fillText('HANGZHOU · A SHARED FUTURE',W-80,H-62);spacing(ctx,0);
  return c;
}
