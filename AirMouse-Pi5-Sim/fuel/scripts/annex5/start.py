from pathlib import Path
import yaml,os,subprocess,signal
from ament_index_python.packages import get_package_share_directory

def start(out):
    p=Path(get_package_share_directory('slam_toolbox'))/'config/mapper_params_online_async.yaml'
    cfg=yaml.safe_load(p.read_text())
    cfg['slam_toolbox']['ros__parameters'].update(
        resolution=.05,minimum_travel_distance=.16,minimum_travel_heading=.16,
        minimum_time_interval=.10,map_update_interval=.65,base_frame='base_footprint',
        max_laser_range=6.,min_laser_range=.08,transform_timeout=.3,do_loop_closing=False,
        use_map_saver=False,enable_interactive_mode=False,occupancy_threshold=.30)
    par=out/'slam.yaml';par.write_text(yaml.safe_dump(cfg))
    def spawn(name,args):
        return subprocess.Popen(['ros2','launch',*args],stdout=open(out/(name+'.log'),'w'),
            stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL,start_new_session=True)
    processes = [spawn('slam',['slam_toolbox','online_async_launch.py','use_sim_time:=false',f'slam_params_file:={par}']),
        spawn('fuel',[str(Path(__file__).with_name('maze.launch.py')),*('''office_grid:=true
        map_size_x_:=22.0 map_size_y_:=34.0 map_size_z_:=4.0 box_min_x:=-9.0 box_min_y:=-16.0 box_min_z:=0.65
        box_max_x:=9.0 box_max_y:=16.0 box_max_z:=1.85 odometry_topic:=/sitl/odom
        sensor_pose_topic:=/camera/pose depth_topic:=/camera/depth cloud_topic:=/sitl/cloud
        cx:=80.0 cy:=60.0 fx:=97.0 fy:=97.0 max_vel:=1.1 max_acc:=1.2'''.split())])]
    # Wait for the lifecycle node before the GCS offers mission start.
    import time
    for _ in range(12):
        state=subprocess.run(['ros2','lifecycle','get','/slam_toolbox'],capture_output=True,text=True,timeout=12).stdout.strip()
        if state.startswith('active'): return processes
        if state.startswith('inactive'):
            subprocess.run(['ros2','lifecycle','set','/slam_toolbox','activate'],capture_output=True,timeout=12)
        time.sleep(.5)
    stop(processes)
    raise RuntimeError('SLAM lifecycle failed to activate')
def stop(processes):
    for p in processes:
        if p.poll() is None:p.send_signal(signal.SIGINT)
    for p in processes:
        try:p.wait(timeout=8)
        except subprocess.TimeoutExpired:os.killpg(p.pid,signal.SIGKILL);p.wait()
