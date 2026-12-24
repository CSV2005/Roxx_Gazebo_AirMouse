import rclpy
from rclpy.node import Node
from std_msgs.msg import String


class MyPublisher(Node):
    def __init__(self):
        super().__init__('my_node')
        self.publisher = self.create_publisher(String, 'chatter', 10)
        self.timer = self.create_timer(1.0, self.send_message)
        self.count = 0

    def send_message(self):
        msg = String()
        self.count += 1
        msg.data = f'Hello from DSU lab: {self.count}'
        self.publisher.publish(msg)
        self.get_logger().info(f'Publishing: {msg.data}')


def main():
    rclpy.init()
    try:
        rclpy.spin(MyPublisher())
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
