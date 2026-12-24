"""Run only against an ArduCopter SITL child on a private loopback port."""
import sys,os,math,time,json,random,csv,signal
from pathlib import Path
from array import array
os.environ.update(ROS_DOMAIN_ID=str(random.randrange(20,95)), ROS_LOCALHOST_ONLY='1',OPENBLAS_NUM_THREADS='1')
os.environ.pop('ROS_STATIC_PEERS',None)
import rclpy
import numpy as np
import cv2
from nav_msgs.msg import Odometry,Path as Route,OccupancyGrid
from sensor_msgs.msg import LaserScan,Image
from geometry_msgs.msg import TransformStamped,PoseStamped
from tf2_msgs.msg import TFMessage
from tf2_ros import TransformBroadcaster,StaticTransformBroadcaster
from bspline.msg import Bspline
from link import Vehicle
from world import W,H,MAX,ANGLES,Office,Grid,rot,wrap
from pilot import Tracker
from corridor import Corridor
from feed import emit,camera
GZ_CAMERA=os.environ.get('AIRMOUSE_GAZEBO')=='1'
BASE=np.array([-7.,-8.])
from start import start,stop

def yawq(q,a):
    q.z=math.sin(a/2);q.w=math.cos(a/2)

class Mission:
 def __init__(self,node,v,out):
    self.n=node;self.v=v;self.out=out;self.office=Office();self.grid=Grid();self.tr=Tracker()
    self.people={};self.tags=[];self.search_again=GZ_CAMERA;self.reverse_view=False;self.route=Corridor();self.snap=np.zeros(2);self.airtime=None
    self.tf=TransformBroadcaster(node);self.st=StaticTransformBroadcaster(node)
    t=TransformStamped();t.header.frame_id='base_footprint';t.child_frame_id='laser';t.transform.rotation.w=1.
    t.transform.translation.z=.128
    camera=TransformStamped();camera.header.frame_id='base_footprint';camera.child_frame_id='depth_optical'
    camera.transform.translation.x=.074;camera.transform.translation.z=.069
    q=camera.transform.rotation;q.x,q.y,q.z,q.w=-.5,.5,-.5,.5
    flow=TransformStamped();flow.header.frame_id='base_footprint';flow.child_frame_id='hflow_down'
    flow.transform.translation.z=-.075;flow.transform.rotation.x=1.
    self.st.sendTransform([t,camera,flow])
    node.create_subscription(TFMessage,'/tf',self.correction,50)
    node.create_subscription(OccupancyGrid,'/map',self.mapcb,3)
    node.create_subscription(Bspline,'/planning/bspline',self.tr.spline,10)
    self.scanpub=node.create_publisher(LaserScan,'/scan',5)
    self.gridpub=node.create_publisher(OccupancyGrid,'/sitl/grid',1)
    self.depthpub=node.create_publisher(Image,'/camera/depth',1)
    self.odom=node.create_publisher(Odometry,'/sitl/odom',5)
    self.goal=node.create_publisher(Route,'/waypoint_generator/waypoints',2)
    self.off=np.zeros(2);self.dyaw=0.;self.tfcount=0;self.maps=0
    self.rawmap=np.full((H,W),-1,np.int8)
    self.vel=np.zeros(2);self.dir=0.;self.pathlen=0.;self.lastpos=None
    self.minwall=999;self.sent=0;self.scans=0;self.frames=0;self.finish=False
    self.log=open(out/'telemetry.csv','w',buffering=1)
    self.rec=csv.writer(self.log)
    self.rec.writerow('time,truth_x,truth_y,truth_yaw,slam_x,slam_y,yaw,flow_x,flow_y,range,quality,coverage,clearance,dist,plans,used,ctrl,goal_x,goal_y,scans,maps,corrections,sent,mask,roll,pitch,state'.split(','))
    self.cache=[];self.chunk=0
 def correction(self,msg):
    for t in msg.transforms:
        if t.header.frame_id=='map' and t.child_frame_id=='odom':
            tr=t.transform
            self.off=np.array([tr.translation.x,tr.translation.y])
            self.dyaw=2*math.atan2(tr.rotation.z,tr.rotation.w)
            self.tfcount+=1
 def mapcb(self,msg):
    a=msg.info
    raw=np.array(msg.data,dtype='i1').reshape(a.height,a.width)
    x=((np.arange(W)*.1+.05-11-BASE[0]-a.origin.position.x)/a.resolution).astype(int)
    y=((np.arange(H)*.1+.05-17-BASE[1]-a.origin.position.y)/a.resolution).astype(int)
    mapped=raw[np.clip(y,0,a.height-1)[:,None],np.clip(x,0,a.width-1)]
    mapped[:,(x<0)|(x>=a.width)]=-1;mapped[(y<0)|(y>=a.height),:]=-1
    self.rawmap=mapped;self.maps+=1
    emit(self.out,'grid',dict(header=dict(frame_id='map'),info=dict(width=a.width,height=a.height,resolution=a.resolution,origin=dict(position=dict(x=a.origin.position.x+.5,y=a.origin.position.y-.5),orientation=dict(x=0,y=0,z=0,w=1))),data=raw.ravel().tolist()))
 def capture(self,data):
    self.cache.append(data)
    if len(self.cache)>=100:self.flush()
 def flush(self):
    if self.cache:
        np.savez_compressed(self.out/f'frames{self.chunk:03d}.npz',**{k:np.stack(a) for k,a in zip(['grid','slam','laser','depth','plan'],zip(*self.cache))})
        self.chunk+=1;self.cache=[]
 def observe(self,now):
    d=self.v.data; p=d['LOCAL_POSITION_NED'];a=d['ATTITUDE'];s=d['SIMSTATE']
    self.z=d['DISTANCE_SENSOR'].current_distance*.01*math.cos(a.roll)*math.cos(a.pitch)
    self.quality=d['OPTICAL_FLOW'].quality
    self.ekf=np.array([p.y,p.x])
    h=wrap(math.pi/2-a.yaw)
    self.pos=rot(self.dyaw)@self.ekf+self.off+BASE+self.snap; self.yaw=wrap(h+self.dyaw)
    self.truth=np.array([(s.lng-1491652300)*.01113195*math.cos(math.radians(-35.363261)),(s.lat+353632610)*.01113195])
    self.truth+=BASE
    self.th=wrap(math.pi/2-s.yaw)
    stamp=self.n.get_clock().now().to_msg()
    t=TransformStamped();t.header.frame_id='odom';t.header.stamp=stamp;t.child_frame_id='base_footprint'
    t.transform.translation.x,t.transform.translation.y=map(float,self.ekf)
    yawq(t.transform.rotation,h);self.tf.sendTransform(t)
    o=Odometry();o.header.frame_id='world';o.header.stamp=stamp;o.child_frame_id='base_link'
    o.pose.pose.position.x,o.pose.pose.position.y=map(float,self.pos)
    o.pose.pose.position.z=float(min(self.z,1.30))
    yawq(o.pose.pose.orientation,self.yaw)
    o.twist.twist.linear.x,o.twist.twist.linear.y=map(float,rot(self.dyaw)@np.array([p.vy,p.vx]))
    self.odom.publish(o)
    self.stamp=stamp
 def scan(self):
    self.laser,self.depth=self.office.sense(self.truth,self.th)
    # Modular grid alignment from near-axis lidar hits, independent of maze layout.
    for k in range(2):
        residual=[]
        for sign in [-1,1]:
            angle=(k*math.pi/2+(math.pi if sign<0 else 0))-self.yaw
            arc=np.abs(np.angle(np.exp(1j*(ANGLES-angle))))<.04
            r=float(np.median(self.laser[arc]))
            if r<3.5:
                hit=self.pos[k]+sign*r
                error=round(hit-.5)+.5-hit
                if abs(error)<.32:residual.append(error)
        if residual:self.snap[k]+=np.clip(np.median(residual)*.25,-.035,.035)
    msg=LaserScan();msg.header.stamp=self.stamp;msg.header.frame_id='laser'
    msg.angle_min=-math.pi;msg.angle_increment=2*math.pi/len(ANGLES)
    msg.angle_max=math.pi-msg.angle_increment;msg.range_min=.08;msg.range_max=MAX
    msg.ranges=np.where(self.laser>=MAX,np.inf,self.laser).astype('f').tolist()
    self.scanpub.publish(msg)
    image=Image();image.header.stamp=self.stamp;image.header.frame_id='depth_optical'
    image.encoding='32FC1';image.width=len(self.depth);image.height=1;image.step=4*image.width
    image.data=self.depth.astype('f').tobytes();self.depthpub.publish(image)
    self.grid.integrate(self.pos,self.yaw,self.laser,self.depth);self.scans+=1
    if self.scans%3==0:
        g=OccupancyGrid();g.header.frame_id='world';g.header.stamp=self.stamp
        g.info.resolution=.1;g.info.width=W;g.info.height=H
        g.info.origin.position.x=-11.;g.info.origin.position.y=-17.;g.info.origin.orientation.w=1.
        g.data=array('b',self.grid.view.tobytes());self.gridpub.publish(g)
 def seen_people(self):
    # Simulated range sensor: a person within 2 m with no wall in between. Once seen, remembered.
    for i,p in enumerate([(-5.035,-4.313),(0.,-6.099),(3.881,-5.013),(-5.035,1.992),(.070,.801),(5.769,2.097)]):
        rel=np.array(p)-self.truth
        if i in self.people or np.linalg.norm(rel)>2.:continue
        if self.office.wall.query(self.truth+rel*np.linspace(0,1,80)[:,None])[0].min()>.03:
            self.people[i]=self.pos+rel+7.5
    return [dict(x=float(v[0]),y=float(v[1])) for v in self.people.values()]
 def setpoint(self,now,active):
    delta=np.zeros(2)
    if active and self.tr.goal is not None:
        delta=self.tr.goal-self.pos
    velocity=self.v.data['LOCAL_POSITION_NED']
    measured=rot(self.dyaw)@np.array([velocity.vy,velocity.vx])
    desired=delta*min(1.65,.68/(np.linalg.norm(delta)+1e-5))-.52*measured
    nearest=int(np.argmin(self.laser))
    near=self.laser[nearest]
    if near<.39:
        toward=np.array([math.cos(ANGLES[nearest]+self.yaw),math.sin(ANGLES[nearest]+self.yaw)])
        desired-=toward*(max(0.,np.dot(desired,toward))+2.5*(.39-near))
    # Slow near observed obstacles in the velocity direction.
    if np.linalg.norm(desired)>.01:
        beam=ANGLES+self.yaw-math.atan2(desired[1],desired[0])
        ahead=self.laser*np.cos(beam);side=np.abs(self.laser*np.sin(beam))
        room=np.min(ahead[(ahead>0)&(side<.31)],initial=MAX)
        desired*=min(1.,max(0.,room-.38)*1.35/(np.linalg.norm(desired)+1.e-5))
    # mannequin-hop: climb over every survivor the camera has already located.
    target_z=1.30
    for tag in self.tags+self.seen_people():
        rel=np.array([tag['x'],tag['y']])-7.5-self.pos
        d=float(np.linalg.norm(rel))
        if d<1.6:
            target_z=2.00
            if d<1.00 and self.z<1.80:  # too low: do not move any closer until higher
                u=rel/(d+1e-6)
                desired=desired-u*max(0.,float(np.dot(desired,u)))
                self.vel=self.vel-u*max(0.,float(np.dot(self.vel,u)))
    step=desired-self.vel;self.vel+=step*min(1.,.071/(np.linalg.norm(step)+1e-6))
    if np.linalg.norm(self.vel)>.22:
        yaw=math.atan2(self.vel[1],self.vel[0])+(math.pi if self.reverse_view else 0.)
        self.dir=wrap(self.dir+np.clip(wrap(yaw-self.dir),-.05,.05))
    e,n=rot(-self.dyaw)@self.vel
    if self.v.verified and self.v.armed and self.v.mode==4:
        self.v.m.set_position_target_local_ned_send(self.v.data['ATTITUDE'].time_boot_ms,1,1,1,2503,
                0.,0.,0.,n,e,float(np.clip(.85*(self.z-target_z),-.5,.5)),0.,0.,0.,wrap(math.pi/2-self.dir+self.dyaw),0.)
        self.sent+=1
 def record(self,elapsed):
    if self.lastpos is not None:self.pathlen+=np.linalg.norm(self.truth-self.lastpos)
    self.lastpos=self.truth
    clear=float(self.office.wall.query(self.truth)[0]);self.minwall=min(self.minwall,clear)
    goal=self.pos if self.tr.goal is None else self.tr.goal
    path=self.tr.path if self.tr.path is not None else np.tile(self.pos,(90,1))
    # The live GCS is recorded directly.
    self.rec.writerow([round(elapsed,3),*self.truth,self.th,*self.pos,self.yaw,*self.ekf,self.z,self.quality,
        round(self.office.coverage(),7),clear,self.pathlen,len(self.tr.ids),len(self.tr.used),self.tr.mode,*goal,
        self.scans,self.maps,self.tfcount,self.sent,2503,self.v.data['SIMSTATE'].roll,self.v.data['SIMSTATE'].pitch,'FINISH' if self.finish else 'RUN'])
    self.frames+=1
    if self.frames%2==0:
        self.publish_camera()
        emit(self.out,'pose',dict(header=dict(frame_id='map'),pose=dict(position=dict(x=self.pos[0]+7.5,y=self.pos[1]+7.5))))
        self.status('EXIT' if self.route.returning else 'EXPLORE')
 def publish_camera(self):
    if not GZ_CAMERA:
        emit(self.out,'camera',camera(self));return
    a=self.v.data['ATTITUDE'];s=self.v.data['SIMSTATE']
    emit(self.out,'rig',dict(seq=time.monotonic(),world=[*self.truth,self.z+.075],
        truth_rpy=[s.roll,-s.pitch,self.th],map=[*(self.pos+7.5),self.z+.075],est_rpy=[a.roll,-a.pitch,self.yaw]))
    try:
        self.tags=json.loads((self.out/'tags.json').read_text())['tags']
    except (FileNotFoundError,json.JSONDecodeError):
        pass  # Keep the last confirmed list while the shared volume replaces a snapshot.
 def status(self,phase):
    emit(self.out,'status',dict(data=json.dumps(dict(missionState=phase,missionSec=round(time.monotonic()-self.airtime,1) if self.airtime else 0,progressPct=round(self.office.coverage()*100,3),survivors=self.tags))))
 def fly(self,procs):
    last={};air=trigger=done=None
    tail=open(self.out/'fuel.log',errors='replace')
    while True:
        now=time.monotonic();age=now-self.v.t0
        def due(k,period):
            if now-last.get(k,0)<period:return False
            last[k]=now;return True
        self.v.poll()
        for _ in range(6):rclpy.spin_once(self.n,timeout_sec=0)
        if any(p.poll() is not None for p in procs):raise RuntimeError('ROS process stopped')
        if due('log',.4):
            buf=tail.read()
            if 'process has died' in buf:raise RuntimeError('FUEL stopped')
            if 'No coverable frontier' in buf:self.finish=True
        if air is None:
            if GZ_CAMERA and due('camera_takeoff',.20):
                h=self.v.data.get('DISTANCE_SENSOR')
                altitude=max(.08,h.current_distance*.01+.075) if h else .08
                emit(self.out,'rig',dict(seq=now,world=[*BASE,altitude],map=[*(BASE+7.5),altitude],truth_rpy=[0,0,0],est_rpy=[0,0,0]))
            if not (self.out/'START_MISSION').exists():
                self.status('IDLE');self.v.t0=now;time.sleep(.1);continue
            if self.airtime is None:self.status('ARM_TAKEOFF')
            if age>78:raise RuntimeError('Takeoff timeout')
            if age>9 and due('takeoff',1.5):
                if not self.v.armed or self.v.data['DISTANCE_SENSOR'].current_distance<20:self.v.takeoff(1.3)
            if self.v.armed and self.airtime is None:self.airtime=now
            if self.v.armed and self.v.data['DISTANCE_SENSOR'].current_distance>117:air=now
            time.sleep(.004);continue
        if not self.v.armed or self.v.mode!=4:raise RuntimeError('Unexpected mode or disarm')
        if due('sense',.027):self.observe(now)
        if due('scan',.1):self.scan()
        if not trigger and now-air>4 and self.goal.get_subscription_count() and self.maps and self.tfcount:
            trigger=now;self.tr.latest=now
            msg=Route();p=PoseStamped();p.pose.position.z=1.3;msg.poses=[p];self.goal.publish(msg)
            print('FUEL trigger',flush=True)
        if not trigger and now-air>23:raise RuntimeError('Missing scan, map or planner')
        elapsed=now-trigger if trigger else now-air-4
        if trigger and not done and due('control',.10):self.route.update(self)
        fresh=all(now-self.v.got.get(k,0)<.35 for k in ('DISTANCE_SENSOR','OPTICAL_FLOW','ATTITUDE','LOCAL_POSITION_NED','SIMSTATE'))
        if due('send',.046):self.setpoint(now,trigger and not done and fresh and self.quality>0)
        if due('rec',.098):self.record(elapsed)
        if due('print',2):
            print(round(elapsed,1),'truth',self.truth.round(2),'est',self.pos.round(2),'flow',self.ekf.round(2),
                  'z',round(self.z,2),'map',self.maps,'tf',self.tfcount,'plans',len(self.tr.ids),'used',len(self.tr.used),
                  'min',round(self.minwall,2),'seen',round(self.office.coverage()*100,3),self.tr.mode,'finish',self.finish,flush=True)
        if self.minwall<.245:raise RuntimeError('Wall clearance below simulated envelope')
        if trigger and self.office.coverage()==1. and (not GZ_CAMERA or len(self.tags)==6):self.route.returning=True
        if self.route.exited and done is None:done=now
        if (self.out/'ABORT').exists() or (self.out/'EMERGENCY_STOP').exists():break
        if (done and now-done>3) or elapsed>1750:break
        time.sleep(.002)
    self.v.m.set_mode_send(1,1,9)
    for landing_step in range(350):
        self.v.poll()
        if not self.v.armed:break
        if landing_step%5==0:
            self.observe(time.monotonic());self.scan()
            for _ in range(4):rclpy.spin_once(self.n,timeout_sec=0)
            self.publish_camera();emit(self.out,'pose',dict(header=dict(frame_id='map'),pose=dict(position=dict(x=self.pos[0]+7.5,y=self.pos[1]+7.5))))
            self.status('LAND')
        time.sleep(.04)
    self.status('DONE' if self.route.exited and self.office.coverage()==1. and not self.v.armed else 'TERMINATED')
    print('landed',not self.v.armed)
 def save(self):
    self.flush();self.log.close()
    np.savez_compressed(self.out/'score.npz',truth=self.office.truth,seen=self.office.seen,reachable=self.office.reachable)
    result=dict(survivors=self.tags,exited=self.route.exited,visited=len(self.route.visited),scans=self.scans,frames=self.frames,slam_maps=self.maps,tf=self.tfcount,
        plans=len(self.tr.ids),used=len(self.tr.used),sent=self.sent,reachable=int(self.office.reachable.sum()),
        observed=int((self.office.seen*self.office.reachable).sum()),finish=self.finish,min_wall=self.minwall,
        distance=self.pathlen,packets=self.v.n,disarmed=not self.v.armed)
    (self.out/'result.json').write_text(json.dumps(result,indent=2));print(result)

if __name__=='__main__':
 out=Path(sys.argv[3]).resolve();out.mkdir(parents=True,exist_ok=False)
 rclpy.init(args=[]);node=rclpy.create_node('office_sitl')
 time.sleep(.6)
 if set(node.get_node_names())-{node.get_name()}:raise RuntimeError('Domain occupied')
 procs=start(out)
 if GZ_CAMERA:
    import subprocess
    env=dict(os.environ,ROS_DOMAIN_ID='118',GZ_PARTITION='airmouse_rescue')
    vis=subprocess.Popen([sys.executable,str(Path(__file__).parent/'gazebo/camera_node.py'),str(out)],env=env,stdout=open(out/'vision.log','w'),stderr=subprocess.STDOUT,start_new_session=True)
    procs.append(vis)
 v=Vehicle(sys.argv[1],sys.argv[2],out)
 mission=Mission(node,v,out)
 try:mission.fly(procs)
 finally:
    mission.save();v.close();stop(procs);node.destroy_node();rclpy.try_shutdown()
