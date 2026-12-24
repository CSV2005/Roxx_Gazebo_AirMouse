const {chromium}=require('playwright');
const {WebSocketServer:wsServer}=require('ws');
const fs=require('fs'),{spawn}=require('child_process'),{pathToFileURL}=require('url'),path=require('path');
const dir=path.resolve(process.argv[2]),video=dir+'.mp4';
const topic={status:'/airmouse/gcs_telemetry',camera:'/oak/rgb/image_raw/compressed',grid:'/map',pose:'/airmouse/map_pose'};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const server=new wsServer({port:0,host:'127.0.0.1'});await new Promise(r=>server.once('listening',r));
let phase='',end=0;const count={};
server.on('connection',ws=>{
const subscribed=new Set(),seen={};
ws.on('message',raw=>{const m=JSON.parse(raw);if(m.op==='subscribe')subscribed.add(m.topic);
if(m.op==='publish'&&m.topic==='/airmouse/gcs_command'){const {command}=JSON.parse(m.msg.data);if(['START_MISSION','ABORT','EMERGENCY_STOP'].includes(command))fs.writeFileSync(path.join(dir,command),'1');}});
const interval=setInterval(()=>{for(const k of ['grid','pose','camera','status']){
try{const f=path.join(dir,k+'.json'),stamp=fs.statSync(f).mtimeMs;if(stamp===seen[k]||!subscribed.has(topic[k]))continue;
const msg=JSON.parse(fs.readFileSync(f));ws.send(JSON.stringify({op:'publish',topic:topic[k],msg}));seen[k]=stamp;count[k]=(count[k]||0)+1;
if(k==='status'){phase=JSON.parse(msg.data).missionState;if(['DONE','TERMINATED'].includes(phase)&&!end)end=Date.now();}}catch{}
}},80);ws.on('close',()=>clearInterval(interval));});
const b=await chromium.launch({headless:process.env.SHOW_GCS!=='1',executablePath:process.env.CHROME_BIN||undefined});
try{
const page=await b.newPage({viewport:{width:1440,height:960},deviceScaleFactor:1});
await page.goto(pathToFileURL(path.resolve(__dirname,'../gcs/dist/index.html')).href);
await page.getByLabel('Local rosbridge').fill('ws://127.0.0.1:'+server.address().port);
await page.getByRole('button',{name:'Connect',exact:true}).click();await page.getByText('Start mission',{exact:true}).waitFor();
await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Start mission'&&!b.disabled),null,{timeout:120000});
const enc=spawn('ffmpeg',['-loglevel','error','-y','-f','image2pipe','-framerate','6','-i','-','-c:v','libx264','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',video],{stdio:['pipe','inherit','inherit']});
const closed=new Promise(r=>enc.on('close',r));await page.getByText('Start mission',{exact:true}).click();
let n=0;const start=Date.now();while(!end||Date.now()-end<1800){
const pic=await page.screenshot({type:'jpeg',quality:84});const goal=Math.floor((Date.now()-start)*6/1000)+1;
while(n<goal){if(!enc.stdin.write(pic))await new Promise(r=>enc.stdin.once('drain',r));n++;}
if(fs.existsSync(path.join(dir,'result.json'))&&!end)end=Date.now();
await wait(Math.max(1,start+n*1000/6-Date.now()));}
enc.stdin.end();if(await closed!==0) throw Error('Video encoder failed');console.log({n,phase,count,video});
}finally{await b.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
