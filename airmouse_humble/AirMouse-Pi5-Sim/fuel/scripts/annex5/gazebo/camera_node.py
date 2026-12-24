import base64,json,sys,time,os
from pathlib import Path
from collections import OrderedDict
import cv2,numpy as np,rclpy
from scipy.spatial.transform import Rotation
from sensor_msgs.msg import Image
from gz.transport13 import Node as GzNode
from gz.msgs10.pose_pb2 import Pose
from gz.msgs10.boolean_pb2 import Boolean
from rclpy.qos import qos_profile_sensor_data
from vision import Detector
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from feed import emit
out=Path(sys.argv[1]);rclpy.init();node=rclpy.create_node('gz_rgbd_receiver')
gz_node=GzNode()
frames=OrderedDict();det=Detector()
def receive(msg,k):
    stamp=msg.header.stamp;key=(stamp.sec,stamp.nanosec)
    frames.setdefault(key,{})[k]=msg
    while len(frames)>8:frames.popitem(last=False)
subscriptions=[node.create_subscription(Image,topic,lambda m,k=k:receive(m,k),qos_profile_sensor_data) for k,topic in [('rgb','/oak/image'),('depth','/oak/depth_image')]]
def spin():rclpy.spin_once(node,timeout_sec=.07)
yolo=None
if os.environ.get('YOLO_WEIGHTS'):
    from yolo_person import PersonDetector
    yolo=PersonDetector(os.environ['YOLO_WEIGHTS'])
stamp=None;count=0;taglog=open(out/'detections.ndjson','w',buffering=1)
while not (out/'result.json').exists():
    try:p=json.loads((out/'rig.json').read_text())
    except FileNotFoundError:spin();continue
    if p['seq']==stamp:spin();continue
    stamp=p['seq']; req=Pose();req.name='airmouse'
    req.position.x,req.position.y,req.position.z=p['world']
    q=req.orientation;q.x,q.y,q.z,q.w=Rotation.from_euler('xyz',p['truth_rpy']).as_quat()
    ok,reply=gz_node.request('/world/airmouse/set_pose',req,Pose,Boolean,3000)
    if not ok or not reply.data:raise RuntimeError('Gazebo camera mount did not move')
    # Hold the Gazebo rig at this sample during exposure. Drop queued and first post-move pairs.
    frames.clear();start=time.monotonic();pairs=0;pair=None
    while time.monotonic()-start<3 and pairs<2:
        spin()
        for k in list(frames):
            if len(frames[k])==2:
                pair=frames.pop(k);pairs+=1
    if pairs<2:raise RuntimeError('Missing synchronized Gazebo RGB and depth frames')
    rgb=pair['rgb']; d=pair['depth']
    if rgb.encoding.lower() not in ('rgb8','bgr8') or d.encoding!='32FC1':raise RuntimeError((rgb.encoding,d.encoding))
    img=np.frombuffer(rgb.data,'u1').reshape(rgb.height,rgb.step)[:,:rgb.width*3].reshape(rgb.height,rgb.width,3).copy()
    if rgb.encoding=='rgb8':img=cv2.cvtColor(img,cv2.COLOR_RGB2BGR)
    depth=np.frombuffer(d.data,'<f4').reshape(d.height,d.step//4)[:,:d.width]
    prev=set(det.tags)
    if yolo:
        body=Rotation.from_euler('xyz',p['est_rpy']).as_matrix()
        transform=np.eye(4)
        transform[:3,:3]=body@np.array([[0,0,1],[-1,0,0],[0,-1,0]])
        transform[:3,3]=p['map']+body@np.array([.074,0,.069])
        from vision import F
        yolo.process(img,depth,(F,F,191.5,107.5),transform)
        det.tags=yolo.tags
    else:
        det.detect(img,depth,p['map'],p['est_rpy'])
    count+=1
    for sid in set(det.tags)-prev:
        taglog.write(json.dumps({'seq':stamp,'id':sid,'estimate':det.tags[sid],'frame':count})+'\n')
        cv2.imwrite(str(out/(sid+'-first.jpg')),img)
        # survivor-photo: picture with its world coordinates, saved at the moment of detection
        t=det.tags[sid];wx,wy=t['x']-7.5,t['y']-7.5
        big=cv2.resize(img,None,fx=2,fy=2)
        big=cv2.copyMakeBorder(big,0,48,0,0,cv2.BORDER_CONSTANT)
        cv2.putText(big,f'{sid}  x={wx:.2f} m  y={wy:.2f} m',(12,big.shape[0]-15),cv2.FONT_HERSHEY_SIMPLEX,.8,(255,255,255),2,cv2.LINE_AA)
        cv2.imwrite(str(out/(sid+'-photo.jpg')),big)
    emit(out,'tags',dict(tags=list(sorted(det.tags.values(),key=lambda s:s['id'])),frames=count,seq=stamp))
    emit(out,'camera',{'format':'jpeg','data':base64.b64encode(cv2.imencode('.jpg',img)[1]).decode()})
