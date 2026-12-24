"""Default is a passive bench listener. Office fixtures require explicit opt-in."""

from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument, IncludeLaunchDescription, OpaqueFunction
from launch.conditions import IfCondition
from launch.launch_description_sources import PythonLaunchDescriptionSource
from launch.substitutions import LaunchConfiguration, PathJoinSubstitution
from launch_ros.actions import Node
from launch_ros.substitutions import FindPackageShare


def check_mode(context):
    if IfCondition(LaunchConfiguration("office")).evaluate(context):
        if LaunchConfiguration("serial_device").perform(context) != "disabled":
            raise RuntimeError("Office mode must use the local telemetry fixture only")


def generate_launch_description():
    sim = LaunchConfiguration("office")
    port = LaunchConfiguration("udp_port")
    sensor = Node(
        package="airmouse_bridge",
        executable="office_sensors",
        condition=IfCondition(sim),
        parameters=[{"udp_port": port}],
        output="screen",
    )
    bridge = Node(
        package="airmouse_bridge",
        executable="telemetry",
        output="screen",
        parameters=[
            {
                "udp_port": port,
                "serial_device": LaunchConfiguration("serial_device"),
                "serial_baud": LaunchConfiguration("serial_baud"),
                "system_id": LaunchConfiguration("system_id"),
                "component_id": LaunchConfiguration("component_id"),
                "scan_frame": LaunchConfiguration("scan_frame"),
                "lidar_xyz_rpy": LaunchConfiguration("lidar_xyz_rpy"),
                "flow_id": LaunchConfiguration("flow_id"),
                "range_id": LaunchConfiguration("range_id"),
            }
        ],
        remappings=[("/scan", LaunchConfiguration("scan_topic"))],
    )
    fuel = IncludeLaunchDescription(
        PythonLaunchDescriptionSource(
            PathJoinSubstitution(
                [FindPackageShare("exploration_manager"), "launch", "exploration.launch.py"]
            )
        ),
        condition=IfCondition(LaunchConfiguration("planner")),
        launch_arguments={
            "odom_topic": "/airmouse/fuel_odom",
            "with_simulator": sim,
            "mapping_cloud": "/airmouse/lidar_cloud",
            "mapping_cloud_pose": "/airmouse/lidar_pose",
            "mass_kg": "1.5",
        }.items(),
    )
    return LaunchDescription(
        [
            DeclareLaunchArgument("office", default_value="false"),
            DeclareLaunchArgument("planner", default_value=sim),
            DeclareLaunchArgument("udp_port", default_value="14660"),
            DeclareLaunchArgument("serial_device", default_value="disabled"),
            DeclareLaunchArgument("serial_baud", default_value="115200"),
            DeclareLaunchArgument("system_id", default_value="1"),
            DeclareLaunchArgument("component_id", default_value="1"),
            DeclareLaunchArgument("scan_topic", default_value="/scan"),
            DeclareLaunchArgument("scan_frame", default_value="laser"),
            DeclareLaunchArgument("lidar_xyz_rpy", default_value="[0.0,0.0,0.0,0.0,0.0,0.0]"),
            DeclareLaunchArgument("flow_id", default_value="0"),
            DeclareLaunchArgument("range_id", default_value="0"),
            OpaqueFunction(function=check_mode),
            bridge,
            sensor,
            fuel,
        ]
    )
