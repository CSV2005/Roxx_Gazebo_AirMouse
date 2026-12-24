import json, os, time, rclpy
KINDS = {'nav_msgs/msg/OccupancyGrid':'Map', 'sensor_msgs/msg/LaserScan':'LaserScan',
 'sensor_msgs/msg/PointCloud2':'PointCloud2', 'visualization_msgs/msg/Marker':'Marker',
 'visualization_msgs/msg/MarkerArray':'MarkerArray', 'nav_msgs/msg/Path':'Path',
 'nav_msgs/msg/Odometry':'Odometry', 'geometry_msgs/msg/PoseStamped':'Pose',
 'sensor_msgs/msg/Image':'Image'}
rclpy.init()
node = rclpy.create_node('rviz_setup')
end = time.time() + 5
while time.time() < end:
    rclpy.spin_once(node, timeout_sec=0.1)
def show(kind, name, **extra):
    return dict({'Class':'rviz_default_plugins/'+kind, 'Name':name, 'Enabled':True}, **extra)
displays = [show('Grid','Grid'), show('TF','TF')]
for topic, types in sorted(node.get_topic_names_and_types()):
    print(topic, types[0])
    kind = KINDS.get(types[0])
    pubs = node.get_publishers_info_by_topic(topic)
    if not kind or not pubs:
        continue
    q = pubs[0].qos_profile
    qos = {'Depth':10,
     'Reliability Policy':'Reliable' if q.reliability.name=='RELIABLE' else 'Best Effort',
     'Durability Policy':'Transient Local' if q.durability.name=='TRANSIENT_LOCAL' else 'Volatile'}
    d = show(kind, topic, Topic=dict(qos, Value=topic))
    if kind == 'Map':
        d['Update Topic'] = {'Value':topic+'_updates'}
    if kind == 'LaserScan':
        d.update({'Size (m)':0.05, 'Style':'Flat Squares'})
    if 'depth' in topic and kind == 'Image':
        d.update({'Normalize Range':False, 'Min Value':0, 'Max Value':5})
    displays.append(d)
config = {'Panels':[{'Class':'rviz_common/Displays','Name':'Displays'}],
 'Visualization Manager':{'Displays':displays, 'Global Options':{'Fixed Frame':'map'},
 'Tools':[{'Class':'rviz_default_plugins/MoveCamera'}],
 'Views':{'Current':{'Class':'rviz_default_plugins/TopDownOrtho','Name':'Current View','Scale':40}}}}
with open(os.path.expanduser('~/airmouse.rviz'),'w') as f:
    json.dump(config, f, indent=2)
node.destroy_node()
rclpy.shutdown()
