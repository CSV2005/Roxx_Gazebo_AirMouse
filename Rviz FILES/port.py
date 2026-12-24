import re
from pathlib import Path
def edit(f,old,new):
    p=Path(f);s=p.read_text();assert old in s,(f,old);p.write_text(s.replace(old,new))
for p in Path('fuel').rglob('*'):
    if p.suffix in ('.h','.hpp','.cpp') and p.is_file():
        s=p.read_text(errors='surrogateescape')
        n=re.sub(r'(#include\s*<(?:message_filters/[\w/]+|cv_bridge/cv_bridge|tf2_ros/transform_broadcaster))\.hpp>',r'\1.h>',s)
        if n!=s:p.write_text(n,errors='surrogateescape');print('headers',p)
for f in ['setup.sh','run.sh','fuel/scripts/build_jazzy.sh','fuel/scripts/jazzy-deps.txt']:
    edit(f,'/opt/ros/jazzy' if f.endswith('.sh') else 'ros-jazzy','/opt/ros/humble' if f.endswith('.sh') else 'ros-humble')
p=Path('setup.sh');p.write_text(p.read_text().replace('ros-jazzy','ros-humble').replace('ROS 2 Jazzy on Ubuntu 24.04','ROS 2 Humble on Ubuntu 22.04'))
edit('setup.sh','ros-humble-ros-gz-sim ros-humble-ros-gz-bridge','ros-humble-ros-gzharmonic python3-gz-transport13 python3-gz-msgs10')
edit('run.sh'," '/world/airmouse/set_pose@ros_gz_interfaces/srv/SetEntityPose'","")
edit('run.sh','ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST','ROS_LOCALHOST_ONLY=1')
edit('fuel/scripts/annex5/mission.py',"ROS_AUTOMATIC_DISCOVERY_RANGE='LOCALHOST'","ROS_LOCALHOST_ONLY='1'")
c='fuel/scripts/annex5/gazebo/camera_node.py'
edit(c,'from ros_gz_interfaces.srv import SetEntityPose','from gz.transport13 import Node as GzNode\nfrom gz.msgs10.pose_pb2 import Pose\nfrom gz.msgs10.boolean_pb2 import Boolean')
edit(c,"client=node.create_client(SetEntityPose,'/world/airmouse/set_pose')","gz_node=GzNode()")
edit(c,"if not client.wait_for_service(timeout_sec=25):raise RuntimeError('Missing Gazebo pose service')\n","")
s=Path(c).read_text()
a=s.index('    stamp=p[\'seq\']; req=');b=s.index('    # Hold the Gazebo rig')
s=s[:a]+"""    stamp=p['seq']; req=Pose();req.name='airmouse'
    req.position.x,req.position.y,req.position.z=p['world']
    q=req.orientation;q.x,q.y,q.z,q.w=Rotation.from_euler('xyz',p['truth_rpy']).as_quat()
    ok,reply=gz_node.request('/world/airmouse/set_pose',req,Pose,Boolean,3000)
    if not ok or not reply.data:raise RuntimeError('Gazebo camera mount did not move')
"""+s[b:]
Path(c).write_text(s)
st='fuel/scripts/annex5/start.py'
s=Path(st).read_text()
a=s.index('    for _ in range(12):');b=s.index('def stop(processes):')
s=s[:a]+"""    # Humble's slam_toolbox is not a lifecycle node, so wait for the node itself.
    for _ in range(30):
        nodes=subprocess.run(['ros2','node','list'],capture_output=True,text=True,timeout=12).stdout.split()
        if '/slam_toolbox' in nodes: return processes
        time.sleep(.5)
    stop(processes)
    raise RuntimeError('SLAM Toolbox did not start')
"""+s[b:]
Path(st).write_text(s)
print('CONVERSION DONE')
