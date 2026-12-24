#!/usr/bin/env bash
# Opens RViz on the running AirMouse mission (map, scan, drone path, FUEL output).
# Start "bash run.sh" first. This script changes nothing in the project.
source /opt/ros/humble/setup.bash

# mission.py picks a random ROS_DOMAIN_ID every run, so read it from the running FUEL node.
echo "Looking for the running FUEL node..."
pid=""
for _ in $(seq 60); do
    pid=$(pgrep -n -f 'lib/exploration_manager/exploration_node') && break
    sleep 1
done
[ -n "$pid" ] || { echo "FUEL is not running. Start 'bash run.sh' first."; exit 1; }
domain=$(tr '\0' '\n' < "/proc/$pid/environ" | sed -n 's/^ROS_DOMAIN_ID=//p')
[ -n "$domain" ] || { echo "Could not read the mission's ROS_DOMAIN_ID."; exit 1; }
export ROS_DOMAIN_ID=$domain ROS_LOCALHOST_ONLY=1
echo "Mission is on ROS_DOMAIN_ID=$domain"

# FUEL and the drone use "world"; SLAM uses "map". mission.py shifts between them by the
# launch point plus a drift correction that changes in flight, so track that shift live:
#   shift = (drone position in world) - (drone position in map)
aligner=$(mktemp)
cat > "$aligner" <<'ALIGN'
import rclpy
from rclpy.time import Time
from nav_msgs.msg import Odometry
from geometry_msgs.msg import TransformStamped
from tf2_ros import Buffer, TransformListener, TransformBroadcaster, TransformException
rclpy.init()
node = rclpy.create_node('world_map_aligner')
buf = Buffer()
listener = TransformListener(buf, node)
out = TransformBroadcaster(node)
def odom(msg):
    try:
        m = buf.lookup_transform('map', 'base_footprint', Time()).transform.translation
    except TransformException:
        return
    t = TransformStamped()
    t.header.stamp = msg.header.stamp
    t.header.frame_id = 'world'
    t.child_frame_id = 'map'
    t.transform.translation.x = msg.pose.pose.position.x - m.x
    t.transform.translation.y = msg.pose.pose.position.y - m.y
    t.transform.rotation.w = 1.0
    out.sendTransform(t)
node.create_subscription(Odometry, '/sitl/odom', odom, 10)
try:
    rclpy.spin(node)
except KeyboardInterrupt:
    pass
ALIGN
/usr/bin/python3 "$aligner" &
alignpid=$!
trap 'kill $alignpid 2>/dev/null; rm -f "$aligner"' EXIT

/usr/bin/python3 - <<'PY' || exit 1
import json, os, time, rclpy
KINDS = {'nav_msgs/msg/OccupancyGrid':'Map', 'sensor_msgs/msg/LaserScan':'LaserScan',
 'sensor_msgs/msg/PointCloud2':'PointCloud2', 'visualization_msgs/msg/Marker':'Marker',
 'visualization_msgs/msg/MarkerArray':'MarkerArray', 'nav_msgs/msg/Path':'Path',
 'nav_msgs/msg/Odometry':'Odometry'}
rclpy.init()
node = rclpy.create_node('rviz_setup')
def spin(seconds):
    end = time.time() + seconds
    while time.time() < end:
        rclpy.spin_once(node, timeout_sec=0.1)
for _ in range(30):
    spin(2)
    if node.get_publishers_info_by_topic('/sitl/grid'):
        break
spin(3)
def show(kind, name, enabled=True, **extra):
    return dict({'Class':'rviz_default_plugins/'+kind, 'Name':name, 'Enabled':enabled, 'Value':enabled}, **extra)
displays = [show('Grid','Grid'), show('TF','TF', False)]
for topic, types in sorted(node.get_topic_names_and_types()):
    kind = KINDS.get(types[0])
    pubs = node.get_publishers_info_by_topic(topic)
    if not kind or not pubs:
        continue
    print('  adding', topic)
    q = pubs[0].qos_profile
    qos = {'Value':topic, 'Depth':10,
     'Reliability Policy':'Reliable' if q.reliability.name=='RELIABLE' else 'Best Effort',
     'Durability Policy':'Transient Local' if q.durability.name=='TRANSIENT_LOCAL' else 'Volatile'}
    # Hidden by default: SLAM's drifting map and pose graph, and bulky FUEL layers.
    hidden = topic == '/map' or any(w in topic for w in
        ('slam_toolbox','waypoint_generator','inflate','unknown','esdf','update_range'))
    d = show(kind, topic, not hidden, Topic=qos)
    if kind == 'Map':
        d.update({'Update Topic':{'Value':topic+'_updates'}, 'Draw Behind':True, 'Alpha':0.7})
    if kind == 'LaserScan':
        d.update({'Size (m)':0.06, 'Style':'Flat Squares', 'Color Transformer':'FlatColor', 'Color':'255; 0; 0'})
    if kind == 'PointCloud2':
        d.update({'Size (m)':0.1, 'Style':'Boxes'})
    if kind == 'Odometry':
        d.update({'Keep':3000, 'Position Tolerance':0.15, 'Covariance':{'Value':False},
                  'Shape':{'Value':'Arrow', 'Color':'0; 255; 0', 'Shaft Length':0.15, 'Shaft Radius':0.04,
                           'Head Length':0.1, 'Head Radius':0.08}})
    displays.append(d)
config = {'Panels':[{'Class':'rviz_common/Displays','Name':'Displays'}],
 'Visualization Manager':{'Displays':displays, 'Global Options':{'Fixed Frame':'world'},
 'Tools':[{'Class':'rviz_default_plugins/MoveCamera'}],
 'Views':{'Current':{'Class':'rviz_default_plugins/TopDownOrtho','Name':'Current View','Scale':45}}}}
with open(os.path.expanduser('~/airmouse_map.rviz'),'w') as f:
    json.dump(config, f, indent=2)
node.destroy_node()
rclpy.shutdown()
PY

rviz2 -d ~/airmouse_map.rviz
