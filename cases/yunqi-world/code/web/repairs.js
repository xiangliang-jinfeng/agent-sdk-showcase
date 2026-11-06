export function applyRepairs(data, repairs) {
  const replace=(item,world,idx)=>{
    const repair=repairs.find(r=>r.world===world&&r.tile===idx&&r.original===item.image&&(!item.id||r.job===item.id));
    return item.state==='done'&&repair?{...item,image:repair.image,art:repair.art,repairShare:repair.share||null}:item;
  };
  if(data.world?.id&&Array.isArray(data.tiles))return {...data,tiles:data.tiles.map(t=>replace(t,data.world.id,t.idx))};
  if(Array.isArray(data.jobs))return {...data,jobs:data.jobs.map(j=>replace(j,j.world,j.tile))};
  if(data.id&&typeof data.world==='string')return replace(data,data.world,data.tile);
  return data;
}

export function shareAt(share,serverTime) {
  if(!share)return {available:false,server_time:serverTime};
  const expires=Math.floor(share.expires_at/1000);
  return expires>serverTime?{available:true,url:share.url,expires_at:expires,server_time:serverTime}:{available:false,expired:true,server_time:serverTime};
}
