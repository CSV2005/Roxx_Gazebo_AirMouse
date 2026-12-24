"""ROS 2 adapter for rectified OAK centre RGB, registered depth and SLAM TF."""
import json,os
import rclpy,numpy as np
from scipy.spatial.transform import Rotation
from cv_bridge import CvBridge
from rclpy.node import Node
from rclpy.time import Time
from rclpy.qos import qos_profile_sensor_data
from tf2_ros import Buffer,TransformListener,TransformException
from sensor_msgs.msg import Image,CameraInfo,CompressedImage
from std_msgs.msg import String
from message_filters import Subscriber,ApproximateTimeSynchronizer
from yolo_person import PersonDetector

class Vision(Node):
    def __init__(self):
        super().__init__('airmouse_oak_person')
        self.det=PersonDetector(os.environ['YOLO_WEIGHTS'])
        self.buf=Buffer();self.listener=TransformListener(self.buf,self)
        self.cv=CvBridge();self.info=None
        self.create_subscription(CameraInfo,'rgb/camera_info',self.calibrate,qos_profile_sensor_data)
        self.subs=[Subscriber(self,Image,k,qos_profile=qos_profile_sensor_data) for k in ('rgb/image_rect','depth/aligned')]
        self.sync=ApproximateTimeSynchronizer(self.subs,8,.035);self.sync.registerCallback(self.detect)
        self.tags=self.create_publisher(String,'/airmouse/survivors',1)
        self.camera=self.create_publisher(CompressedImage,'/oak/rgb/image_raw/compressed',1)
    def calibrate(self,msg): self.info=msg
    def detect(self,rgb,dep):
        i=self.info
        if not i or i.header.frame_id!=rgb.header.frame_id or dep.header.frame_id!=rgb.header.frame_id:return
        if (rgb.width,rgb.height)!=(dep.width,dep.height) or (rgb.width,rgb.height)!=(i.width,i.height):return
        if min(i.p[0],i.p[5])<=0 or dep.encoding not in ('16UC1','32FC1'):return
        try:t=self.buf.lookup_transform('map',rgb.header.frame_id,Time.from_msg(rgb.header.stamp)).transform
        except TransformException:return
        q=t.rotation;p=t.translation;mat=np.eye(4);mat[:3,:3]=Rotation.from_quat([q.x,q.y,q.z,q.w]).as_matrix();mat[:3,3]=[p.x,p.y,p.z]
        img=self.cv.imgmsg_to_cv2(rgb,'bgr8').copy();z=self.cv.imgmsg_to_cv2(dep).astype('float32')
        if dep.encoding=='16UC1':z*=.001
        tags=self.det.process(img,z,(i.p[0],i.p[5],i.p[2],i.p[6]),mat)
        self.tags.publish(String(data=json.dumps(tags)))
        frame=self.cv.cv2_to_compressed_imgmsg(img);frame.header=rgb.header;self.camera.publish(frame)
if __name__=='__main__':
    rclpy.init();node=Vision()
    try:rclpy.spin(node)
    finally:node.destroy_node();rclpy.shutdown()
