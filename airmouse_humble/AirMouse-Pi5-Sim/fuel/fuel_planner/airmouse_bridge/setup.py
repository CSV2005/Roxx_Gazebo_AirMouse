from setuptools import setup

name = "airmouse_bridge"
setup(
    name=name,
    version="0.1.0",
    packages=[name],
    data_files=[
        ("share/ament_index/resource_index/packages", ["resource/" + name]),
        ("share/" + name, ["package.xml"]),
        ("share/" + name + "/launch", ["launch/airmouse.launch.py"]),
    ],
    install_requires=["setuptools", "numpy", "pymavlink==2.4.49"],
    entry_points={
        "console_scripts": [
            "telemetry = airmouse_bridge.bridge:main",
            "office_sensors = airmouse_bridge.office:main",
        ]
    },
)
