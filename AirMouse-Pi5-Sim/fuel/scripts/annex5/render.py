"""Render synchronized recorded mission measurements. No interpolation of map observations."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import numpy as np
import math,csv,sys,os,subprocess
from functools import lru_cache
root=Path(sys.argv[1])
rows=list(csv.DictReader(open(root/'telemetry.csv')))
frames=sorted(root.glob('frames*.npz'))
@lru_cache(maxsize=2)
def chunk(n):
 with np.load(frames[n]) as f:return dict(f)
@lru_cache(None)
def font(size,w):
 f='/System/Library/Fonts/Avenir Next.ttc'
 if not os.path.isfile(f):
    return ImageFont.truetype('DejaVuSans-Bold.ttf' if w in (0,2) else 'DejaVuSans.ttf',size)
 return ImageFont.truetype(f,size,index=w)
white='#f3f7f7';muted='#a0b6c1';teal='#57e5cc';orange='#ffba65';slate='#213440'
bg='#07131d';panel='#0f202d';line='#263c4a'
def txt(x,y,s,size=18,c=white,w=5,a='lt'):
 d.text((x,y),s,fill=c,font=font(size,w),anchor=a)
def box(rect,c,r=16):
 d.rounded_rectangle(rect,r,c)
def stroke(a,b,c=line,w=1):d.line([tuple(a),tuple(b)],fill=c,width=w)
def path(pts,c,w):
 if len(pts)>1:d.line([tuple(i) for i in pts],fill=c,width=w,joint='curve')
def disk(x,y,r,c):d.ellipse((x-r,y-r,x+r,y+r),fill=c)
def arr(key):return np.array([float(r[key]) for r in rows])
times=arr('time')
track=np.stack((arr('slam_x'),arr('slam_y')),1)
truth=np.stack((arr('truth_x'),arr('truth_y')),1)
flow=np.stack((arr('flow_x'),arr('flow_y')),1)
alt=arr('range')
cov=arr('coverage')
base=Image.new('RGB',(1600,1000),bg)
d=ImageDraw.Draw(base)
txt(40,28,'AirMouse',38,white,0)
txt(245,40,'OFFICE EXPLORATION     /     ARDUCOPTER SITL   +   ROS 2 JAZZY',19,muted,2)
for x,label,sub in [(32,'2D LiDAR SLAM','SLAM Toolbox   /   map frame'),(602,'FUEL exploration','Observed space   /   flight path')]:
 box((x,100,x+552,957),panel)
 txt(x+26,125,label,25,white,2)
 txt(x+26,162,sub,16,muted)
 stroke((x+25,195),(x+527,195))
 for j in range(-10,11,2):stroke((x+276+20*j,218),(x+276+20*j,898),'#192d39')
 for j in range(-16,17,2):stroke((x+56,558+20*j),(x+496,558+20*j),'#192d39')
 txt(x+503,219,'N',14,muted,0)
 stroke((x+509,241),(x+509,262),muted,2)
 d.polygon([(x+504,246),(x+514,246),(x+509,237)],fill=muted)
 stroke((x+27,875),(x+127,875),muted,2)
 for a in [27,127]:stroke((x+a,870),(x+a,880),muted,2)
 txt(x+65,848,'5 m',14,muted,2)
for x,label,c in [(57,'Corrected pose',teal),(270,'Laser returns',orange),(628,'SITL path',teal),(811,'B-spline',orange),(975,'Walls',white)]:
 stroke((x,923),(x+24,923),c,4);txt(x+34,914,label,16,muted)
box((1172,100,1568,396),panel)
box((1172,412,1568,722),panel)
box((1172,738,1568,957),panel)
txt(1198,129,'REACHABLE AREA SEEN',16,muted,0)
txt(1198,263,'Line of sight   /   10 cm grid',16,muted)
txt(1198,307,'Path length',16,muted)
txt(1395,307,'FUEL plans',16,muted)
txt(1198,439,'SENSOR FUSION',16,muted,0)
txt(1198,478,'H-Flow proxy',19,white,2)
txt(1198,514,'Downward range',17,muted)
txt(1198,546,'Flow quality',17,muted)
txt(1198,589,'Horizontal error against SITL',17,white,2)
txt(1198,625,'Flow EKF only',16,muted)
txt(1198,664,'SLAM corrected',16,teal)
txt(1198,766,'MAVLINK   /   GUIDED',16,muted,0)
txt(1198,850,'Setpoints sent',17,muted)
txt(1198,887,'LiDAR scans',17,muted)
txt(36,970,'OFFICE.PCD    /    Levelled scan model    •    Simulated optical flow and range    •    GPS disabled',15,muted)
def display(i,speed):
 global d
 canvas=base.copy();d=ImageDraw.Draw(canvas)
 data=chunk(i//100);k=i%100;row=rows[i];t=times[i]
 q=float(row['yaw'])
 for j,key in enumerate(['slam','grid']):
    origin=np.array([308+570*j,558])
    grid=data[key][k]
    zz=np.repeat(np.repeat(grid[::-1],2,axis=0),2,axis=1)
    colors=np.zeros((*zz.shape,4),'uint8')
    colors[zz==0]=[39,70,84,255]
    colors[zz>0]=[213,231,234,255]
    layer=Image.fromarray(colors)
    canvas.paste(layer,(int(origin[0])-220,218),layer)
    def world(p):return origin+p*np.array([20,-20])
    pos=world(track[i] if j==0 else truth[i])
    if j==0:
        r=data['laser'][k]
        theta=np.linspace(-math.pi,math.pi,len(r),endpoint=False)+q
        hits=world(track[i]+np.stack([r*np.cos(theta),r*np.sin(theta)],1))
        for a in range(0,len(r),18):stroke(pos,hits[a],'#387a84',1)
        for a in range(0,len(r),3):
            if r[a]<6:disk(*hits[a],1,orange)
        path(world(track[max(0,i-65):i+1]),teal,3)
    else:
        path(world(truth[:i+1]),teal,3)
        if row['ctrl'].startswith('FUEL'):
            path(world(data['plan'][k]),orange,4)
        if row['ctrl']!='Hold':disk(*world(np.array([float(row['goal_x']),float(row['goal_y'])])),4,orange)
        q=float(row['truth_yaw'])
    x,y=pos
    disk(x,y,10,bg);disk(x,y,7,teal);disk(x,y,3,bg)
    tip=[(x+rad*math.cos(q+off),y-rad*math.sin(q+off)) for rad,off in [(20,0),(10,.43),(10,-.43)]]
    d.polygon(tip,fill=teal)
 txt(1558,36,f"{'INITIALIZING' if t<0 else '%02d:%02d'%(t//60,t%60)}    /    {speed:g}× REPLAY",21,teal,2,'rt')
 percent=cov[i]*100
 txt(1195,168,'100%' if percent>=100 else f'{math.floor(percent*10)/10:.1f}%',52,teal,0)
 box((1198,237,1540,244),slate,3);box((1198,237,1198+342*cov[i],244),teal,3)
 txt(1198,339,f"{float(row['dist']):.1f} m",26,white,2);txt(1395,339,row['plans'],26,white,2)
 txt(1540,477,'EKF3',18,teal,2,'rt')
 txt(1540,514,f'{alt[i]:.2f} m',17,white,2,'rt');txt(1540,546,row['quality']+' / 255',17,white,2,'rt')
 for y,c,p in [(625,muted,flow),(664,teal,track)]:
    err=np.linalg.norm(p[i]-truth[i])
    txt(1540,y,f'{err:.2f} m',17,c,2,'rt')
    box((1198,y+22,1540,y+26),slate,1)
    box((1198,y+22,1199+341*min(1,err),y+26),c,1)
 txt(1198,802,'Exploration complete' if row['state']=='FINISH' and percent>=100 else row['ctrl'],23,orange,2)
 txt(1540,850,row['sent'],17,white,2,'rt');txt(1540,887,row['scans'],17,white,2,'rt')
 return canvas
if __name__=='__main__':
 out=sys.argv[2];speed=float(sys.argv[3])
 if out.endswith('png'):
    display(int(sys.argv[4]),speed).save(out);sys.exit()
 fps=10 if speed==1 else 24
 p=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1600x1000','-r',str(fps),'-i','-','-an','-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',out],stdin=subprocess.PIPE)
 for ts in np.arange(times[0],times[-1]+speed*2,speed/fps):
    i=max(0,np.searchsorted(times,ts,side='right')-1)
    p.stdin.write(display(i,speed).tobytes())
 p.stdin.close();sys.exit(p.wait())
