import os, subprocess, socket, time, math
from pathlib import Path
os.environ['MAVLINK20']='1'
from pymavlink import mavutil
M=mavutil.mavlink
ROOT=Path(__file__).resolve().parent
class Vehicle:
 def __init__(self,exe,defaults,out):
    self.out=Path(out).resolve()
    self.out.mkdir(exist_ok=True,parents=True)
    sock=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1];sock.close()
    self.link=mavutil.mavlink_connection(f'udpin:127.0.0.1:{port}', source_system=251)
    self.m=self.link.mav
    (self.out/'frame.json').write_bytes((ROOT/'frame.json').read_bytes())
    self.sim=subprocess.Popen([str(Path(exe).resolve()),'-S','-w','-M','quad:frame.json','-O','-35.363261,149.165230,584,90','--serial0',f'udpclient:127.0.0.1:{port}','--serial1','none','--serial2','none','--defaults',str(Path(defaults).resolve())+','+str(ROOT/'indoor.parm')],cwd=self.out,stdout=open(self.out/'sitl.log','w'),stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL,start_new_session=True)
    self.t0=time.monotonic();self.beat=self.req=self.origin=0
    self.data={};self.got={};self.n={};self.mode=-1;self.armed=False
    self.verified=False
 def close(self):
    self.link.close()
    if self.sim.poll() is None:
        self.sim.terminate()
        try:self.sim.wait(timeout=3)
        except subprocess.TimeoutExpired:self.sim.kill();self.sim.wait()
 def poll(self):
    if self.sim.poll() is not None:raise RuntimeError('SITL exited, see sitl.log')
    now=time.monotonic()
    for _ in range(400):
        msg=self.link.recv_match(blocking=False)
        if msg is None:break
        k=msg.get_type()
        if msg.get_srcSystem()!=1 or msg.get_srcComponent()!=1:continue
        if k=='STATUSTEXT':print(round(now-self.t0,1),msg.text,flush=True)
        if k=='HEARTBEAT':
            self.mode=msg.custom_mode;self.armed=bool(msg.base_mode & 128)
        self.n[k]=self.n.get(k,0)+1;self.got[k]=now;self.data[k]=msg
    if self.link.clients and now-self.beat>0.45:
        self.m.heartbeat_send(M.MAV_TYPE_GCS,M.MAV_AUTOPILOT_INVALID,0,0,0)
        self.beat=now
    if self.mode>=0 and now-self.req>3 and not self.verified:
        for key,rate in [(164,30),(32,40),(30,40),(100,20),(132,20),(173,20),(193,5),(33,10),(85,10)]:
            self.m.command_long_send(1,1,511,0,key,1e6/rate,0,0,0,0,0)
        self.req=now
    if 'SIMSTATE' in self.data and self.mode>=0:
        self.verified=True
        if 'LOCAL_POSITION_NED' not in self.data and now-self.origin>1:
            self.m.set_gps_global_origin_send(1,-353632610,1491652300,584000)
            self.origin=now
 def takeoff(self,h):
    if not self.verified:return
    if not self.armed:self.m.command_int_send(1,1,0,179,0,0,0,0,0,0,-353632610,1491652300,584.)
    if self.mode!=4:self.m.set_mode_send(1,1,4)
    elif not self.armed:self.m.command_long_send(1,1,400,0,1,0,0,0,0,0,0)
    else:self.m.command_long_send(1,1,22,0,0,0,0,0,0,0,h)
if __name__=='__main__':
 import sys
 v=Vehicle(*sys.argv[1:])
 try:
    step=0
    while time.monotonic()-v.t0<42:
        v.poll();now=time.monotonic()-v.t0
        if now>step:
            step+=1
            if now>18 and now<36:v.takeoff(1.3)
            print('T',step,v.mode,v.armed,' '.join(str(v.data.get(k)) for k in ['SIMSTATE','LOCAL_POSITION_NED','DISTANCE_SENSOR','OPTICAL_FLOW','RANGEFINDER','EKF_STATUS_REPORT']),flush=True)
        time.sleep(.006)
 finally:
    print(v.n);v.close()
