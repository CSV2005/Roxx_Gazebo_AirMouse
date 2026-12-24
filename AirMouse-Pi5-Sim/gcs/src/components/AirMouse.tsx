import { useEffect, useRef, useState } from 'react';

type Point = { x: number; y: number };
type Tag = Point & { id: string };
type Status = { missionState: string; missionSec: number; progressPct: number; survivors: Tag[] };
type Grid = { image: HTMLCanvasElement; resolution: number; origin: Point; yaw: number };
const topics = {
  status: '/airmouse/gcs_telemetry', grid: '/map', pose: '/airmouse/map_pose',
  camera: '/oak/rgb/image_raw/compressed', command: '/airmouse/gcs_command',
};
const terminal = new Set(['DONE', 'ABORTED', 'TERMINATED']);
const phase = new Set(['IDLE','ARM_TAKEOFF','ENTER_MAZE','EXPLORE','ASTAR_RTL','EXIT','LAND', ...terminal]);
const point = (p: Point) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
function statusPacket(value: Status) {
  return value && phase.has(value.missionState) && Number.isFinite(value.missionSec) && value.missionSec >= 0
    && Number.isFinite(value.progressPct) && value.progressPct >= 0 && value.progressPct <= 100
    && Array.isArray(value.survivors) && value.survivors.every(s => point(s) && typeof s.id === 'string' && s.id.length > 0)
    && new Set(value.survivors.map(s => s.id)).size === value.survivors.length;
}
function cell(p: Point) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  return x >= 0 && y >= 0 && x < 15 && y < 15 ? String.fromCharCode(65+x)+(y+1) : 'Outside grid';
}
type Occupancy = {header:{frame_id:string}; info:{width:number;height:number;resolution:number;origin:{position:Point;orientation:{x:number;y:number;z:number;w:number}}};data:number[]};
function decodeMap(msg: Occupancy): Grid | null {
  const {width:w,height:h,resolution,origin} = msg.info;
  if (msg.header.frame_id !== 'map' || !Number.isInteger(w) || !Number.isInteger(h) || w<1 || h<1 || w*h>4000000
      || !Number.isFinite(resolution) || resolution<=0 || !point(origin.position) || !Array.isArray(msg.data) || msg.data.length!==w*h) return null;
  const q=origin.orientation;
  if (![q.x,q.y,q.z,q.w].every(Number.isFinite)) return null;
  const image=document.createElement('canvas'); image.width=w; image.height=h;
  const ctx=image.getContext('2d')!; const pixels=ctx.createImageData(w,h);
  for(let i=0;i<msg.data.length;i++) {
    const v=msg.data[i]; if(!Number.isInteger(v)||v < -1||v > 100) return null;
    const gray=v<0?42:Math.round(211-v*1.95);
    pixels.data.set([gray,gray,gray,255],4*i);
  }
  ctx.putImageData(pixels,0,0);
  return {image,resolution,origin:origin.position,yaw:Math.atan2(2*(q.w*q.z+q.x*q.y),1-2*(q.y*q.y+q.z*q.z))};
}
function MissionMap({grid,pose,tags}:{grid:Grid|null;pose:Point|null;tags:Tag[]}) {
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const c=ref.current!.getContext('2d')!, u=38, left=32, bottom=581;
    c.fillStyle='#212a2c';c.fillRect(0,0,620,620);c.save();
    c.translate(left,bottom);c.scale(u,-u);c.beginPath();c.rect(0,0,15,15);c.clip();
    if(grid){c.save();c.translate(grid.origin.x,grid.origin.y);c.rotate(grid.yaw);c.scale(grid.resolution,grid.resolution);c.imageSmoothingEnabled=false;c.drawImage(grid.image,0,0);c.restore();}
    c.restore();c.font='13px system-ui';c.textAlign='center';
    for(let i=0;i<=15;i++){
      const xx=left+i*u, yy=bottom-i*u;
      c.strokeStyle='#81949577';c.beginPath();c.moveTo(xx,bottom);c.lineTo(xx,bottom-15*u);c.moveTo(left,yy);c.lineTo(left+15*u,yy);c.stroke();
      if(i<15){c.fillStyle='#d4dfdf';c.fillText(String.fromCharCode(65+i),xx+u/2,bottom+20);c.fillText(String(i+1),16,yy-u/2+5);}
    }
    for(const p of [...tags,...(pose?[pose]:[])]){
      if(cell(p)==='Outside grid') continue;
      const xx=left+p.x*u, yy=bottom-p.y*u;
      c.fillStyle=p===pose?'#02c9e5':'#ff9a45';c.beginPath();c.arc(xx,yy,7,0,2*Math.PI);c.fill();c.strokeStyle='#101719';c.stroke();
      if('id' in p){c.lineWidth=3;c.strokeText(String(p.id),xx,yy-10);c.fillStyle='white';c.fillText(String(p.id),xx,yy-10);c.lineWidth=1;}
    }
  },[grid,pose,tags]);
  return <canvas ref={ref} width={620} height={620} className="block mx-auto w-full max-w-[620px]" aria-label="Generated occupancy map with estimated pose and survivor grid references"/>;
}
const emptyTags:Tag[]=[];
const button='rounded border border-slate-600 px-3 py-2 disabled:opacity-40';
function localEndpoint(raw:string){
  const u=new URL(raw);
  const h=u.hostname;
  if(!['ws:','wss:'].includes(u.protocol)||u.username||u.password||
    !(h==='localhost'||h==='[::1]'||/^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(h)&&/^\d+\.\d+\.\d+\.\d+$/.test(h))) throw Error('Use a team LAN IPv4 address or localhost.');
  return u.href;
}
export default function AirMouse(){
  const [url,setUrl]=useState('ws://192.168.0.10:9090'),[endpoint,setEndpoint]=useState('');
  const [link,setLink]=useState('Disconnected'),[notice,setNotice]=useState('');
  const [status,setStatus]=useState<Status|null>(null),[grid,setGrid]=useState<Grid|null>(null),[pose,setPose]=useState<Point|null>(null),[photo,setPhoto]=useState('');
  const [now,setNow]=useState(Date.now),[pending,setPending]=useState('');
  const last=useRef<Record<string,number>>({}), sock=useRef<WebSocket|null>(null), frozen=useRef(false);
  const fresh=(key:string)=>now-(last.current[key]??0)<3500;
  useEffect(()=>{const id=setInterval(()=>setNow(Date.now()),500);return ()=>clearInterval(id);},[]);
  useEffect(()=>{
    if(!endpoint)return;
    let stopped=false,retry:ReturnType<typeof setTimeout>;
    function connect(){
      if(stopped||frozen.current)return;
      setLink('Connecting');const ws=new WebSocket(endpoint);sock.current=ws;
      ws.onopen=()=>{
        setLink('Connected');
        for(const topic of [topics.status,topics.grid,topics.pose,topics.camera]) ws.send(JSON.stringify({op:'subscribe',topic,queue_length:1,throttle_rate:topic===topics.grid?300:80}));
        ws.send(JSON.stringify({op:'advertise',topic:topics.command,type:'std_msgs/msg/String'}));
      };
      ws.onmessage=e=>{
        if(frozen.current||stopped)return;
        try{
          const packet=JSON.parse(e.data), m=packet.msg;
          if(packet.op!=='publish'||!m)return;
          switch(packet.topic){
            case topics.status:{
              const s=typeof m.data==='string'?JSON.parse(m.data):m;
              if(!statusPacket(s))return;
              setStatus(s);if(terminal.has(s.missionState)){frozen.current=true;setPending('');}
              break;
            }
            case topics.grid:{const g=decodeMap(m);if(!g)return;setGrid(g);break;}
            case topics.pose:{if(m.header?.frame_id!=='map'||!point(m.pose?.position))return;setPose(m.pose.position);break;}
            case topics.camera:{
              const kind=String(m.format).toLowerCase();
              if(typeof m.data!=='string'||!m.data.length||!(/jpeg|jpg|png/.test(kind)))return;
              setPhoto('data:image/'+(kind.includes('png')?'png':'jpeg')+';base64,'+m.data);break;
            }
            default:return;
          }
          last.current[packet.topic]=Date.now();
        }catch{/* Ignore incomplete packets; freshness expires independently. */}
      };
      ws.onerror=()=>ws.close();
      ws.onclose=()=>{if(stopped)return;setLink('Disconnected');if(!frozen.current)retry=setTimeout(connect,1500);};
    }
    connect();return ()=>{stopped=true;clearTimeout(retry);sock.current?.close();};
  },[endpoint]);
  function send(cmd:string){
    if(sock.current?.readyState!==WebSocket.OPEN||frozen.current)return;
    sock.current.send(JSON.stringify({op:'publish',topic:topics.command,msg:{data:JSON.stringify({command:cmd,params:{},ts:Date.now()})}}));
    setNotice(cmd+' requested · awaiting onboard status');setPending('');
  }
  const tags=status?.survivors??emptyTags;
  const label=(topic:string)=>frozen.current?'Final snapshot':!last.current[topic]?'Awaiting data':fresh(topic)&&link==='Connected'?'Live':'Stale';
  return <main className="min-h-screen bg-[#101819] text-slate-100 p-5 space-y-4">
    <header className="flex flex-wrap justify-between items-center gap-3"><div><h1 className="text-2xl font-semibold">ROXX · AirMouse</h1><p className="text-slate-400">NIDAR indoor rescue mission</p></div>
    <form className="flex items-center gap-2" onSubmit={e=>{e.preventDefault();try{setEndpoint(localEndpoint(url));setNotice('');}catch(err){setNotice(String(err));}}}>
    <label>Local rosbridge <input className="border border-slate-600 rounded p-2" value={url} disabled={!!endpoint} onChange={e=>setUrl(e.target.value)}/></label>
    <button className={button} disabled={!!endpoint}>Connect</button><span role="status">{link}</span></form></header>
    <section className="flex flex-wrap items-center gap-4 border-y border-slate-700 py-3">
    <strong>{status?.missionState??'Awaiting mission'} · {label(topics.status)}</strong>
    <span>Flight {status?Math.floor(status.missionSec/60)+':'+String(Math.floor(status.missionSec%60)).padStart(2,'0'):'—'} / 30:00</span>
    <span>Progress {status?status.progressPct+'%':'—'}</span><span>Survivors {status?tags.length:'—'} / 6</span>
    <button className={button} disabled={link!=='Connected'||status?.missionState!=='IDLE'||!fresh(topics.status)} onClick={()=>send('START_MISSION')}>Start mission</button>
    {['ABORT','EMERGENCY_STOP'].map(c=><button key={c} className={button+' text-orange-300'} disabled={link!=='Connected'||frozen.current} onClick={()=>setPending(c)}>{c==='ABORT'?'Safety abort':'Emergency stop'}</button>)}
    {pending&&<span role="alert">Confirm {pending}? <button className={button} onClick={()=>send(pending)}>Confirm</button> <button className={button} onClick={()=>setPending('')}>Cancel</button></span>}
    </section>{notice&&<p role="status">{notice}</p>}
    <div className="grid gap-4 md:grid-cols-2"><section className="rounded bg-[#1a2426] p-4"><h2 className="font-semibold">Generated map · {label(topics.grid)}</h2>
    <MissionMap grid={grid} pose={pose} tags={tags}/><p>1 m grid · Cyan = drone · Orange = survivor</p><p>Estimated position · {pose?pose.x.toFixed(2)+', '+pose.y.toFixed(2)+' m · '+cell(pose):'—'} · {label(topics.pose)}</p></section>
    <section className="rounded bg-[#1a2426] p-4 space-y-3"><h2 className="font-semibold">OAK-D Lite · {label(topics.camera)}</h2>
    {photo?<img className="w-full max-h-80 object-contain bg-black" src={photo} alt="Onboard camera" onError={()=>{delete last.current[topics.camera];setPhoto('');}}/>:<div className="grid aspect-video place-items-center bg-black text-slate-400">Waiting for onboard camera</div>}
    <h2 className="font-semibold">Autonomous survivor tags</h2>
    {tags.length?<ul>{tags.map(s=><li key={s.id}>{s.id} · {cell(s)} · ({s.x.toFixed(2)}, {s.y.toFixed(2)}) m</li>)}</ul>:<p>{status?'No survivors tagged':'Awaiting onboard detections'}</p>}
    </section></div>
  </main>;
}
