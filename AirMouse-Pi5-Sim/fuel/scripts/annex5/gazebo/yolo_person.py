"""YOLOv8 person detection with registered RGB/depth and a camera-to-map transform."""
import cv2
import numpy as np
from pathlib import Path
from collections import deque

class PersonDetector:
    def __init__(self, weights):
        from ultralytics import YOLO
        if not Path(weights).is_file():
            raise FileNotFoundError('Supply a local YOLOv8 detection checkpoint')
        self.model = YOLO(weights, task='detect')
        if self.model.names.get(0) != 'person':
            raise ValueError('Expected a COCO detection checkpoint with person at class 0')
        self.tracks = []
        self.tags = {}

    def process(self, image, depth_m, intrinsics, camera_to_map):
        if image.shape[:2] != depth_m.shape:
            raise ValueError('Depth must be registered to the RGB optical frame')
        fx, fy, cx, cy = intrinsics
        boxes = self.model.predict(image, classes=[0], conf=.55, verbose=False)[0].boxes.xyxy.cpu().numpy()
        assigned = set()
        for a,b,c,d in boxes:
            x,y = (a+c)/2, (b+d)/2
            rw,rh = max(1,int((c-a)*.12)),max(1,int((d-b)*.12))
            crop = depth_m[max(0,int(y)-rh):int(y)+rh+1,max(0,int(x)-rw):int(x)+rw+1]
            valid = crop[np.isfinite(crop) & (crop>.2) & (crop<5)]
            if valid.size<8 or valid.size<crop.size*.35: continue
            z = np.median(valid)
            if np.median(np.abs(valid-z))>.30: continue
            xy = (camera_to_map @ [(x-cx)*z/fx,(y-cy)*z/fy,z,1])[:2]
            near = [(np.linalg.norm(np.median(t,axis=0)-xy),i) for i,t in enumerate(self.tracks) if i not in assigned]
            dist,i = min(near, default=(float('inf'),-1))
            if dist>.6:
                i=len(self.tracks); self.tracks.append(deque(maxlen=30))
            assigned.add(i); track=self.tracks[i];track.append(xy)
            if len(track)>=3:
                p=np.median(track,axis=0); sid='P'+str(i+1)
                self.tags[sid]=dict(id=sid,x=float(p[0]),y=float(p[1]))
            cv2.rectangle(image,(int(a),int(b)),(int(c),int(d)),(0,220,110),2)
        return list(self.tags.values())
