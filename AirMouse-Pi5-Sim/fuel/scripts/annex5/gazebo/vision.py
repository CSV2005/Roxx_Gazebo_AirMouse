"""Camera-only recognition of simulation mannequins wearing six colour-coded jackets."""
import cv2,math,numpy as np
from collections import defaultdict,deque
from scipy.spatial.transform import Rotation
F=192/math.tan(1.382/2)
class Detector:
 def __init__(self):
    self.history=defaultdict(lambda:deque(maxlen=40));self.tags={}
 def detect(self,bgr,depth,position,rpy):
    h,s,v=cv2.split(cv2.cvtColor(bgr,cv2.COLOR_BGR2HSV))
    view=Rotation.from_euler('xyz',rpy)
    for i in range(6):
        diff=np.abs(h.astype('int16')-i*30)
        mask=((np.minimum(diff,180-diff)<10)&(s>135)&(v>40)).astype('uint8')
        n,labels,stats,_=cv2.connectedComponentsWithStats(mask)
        if n<2:continue
        idx=1+np.argmax(stats[1:,4]);x,y,w,height,area=stats[idx]
        if area<15 or height<5 or w<3 or x==0 or x+w>=bgr.shape[1]:continue
        vv,uu=np.where(labels==idx);z=depth[vv,uu];good=np.isfinite(z)&(z>.14)&(z<4.5)
        if good.sum()<12:continue
        z=z[good]; yy=-(uu[good]-191.5)*z/F;zz=-(vv[good]-107.5)*z/F
        front=np.array([np.median(z),np.median(yy),np.median(zz)])
        xy=(np.array(position)+view.apply(front+[.074,0,.069]))[:2]
        radial=view.apply(front)[:2];xy+=.095*radial/max(.01,np.linalg.norm(radial))
        sid='S'+str(i+1); hist=self.history[sid];hist.append(xy.tolist())
        estimates=np.array(hist);median=np.median(estimates,axis=0);inside=np.linalg.norm(estimates-median,axis=1)<.22
        if inside.sum()>=3:
            mid=np.median(estimates[inside],axis=0);self.tags[sid]=dict(id=sid,x=round(float(mid[0]),3),y=round(float(mid[1]),3))
        cv2.rectangle(bgr,(x,y),(x+w,y+height),(245,245,245),1);cv2.putText(bgr,sid,(x,max(12,y-3)),cv2.FONT_HERSHEY_SIMPLEX,.45,(255,255,255),1,cv2.LINE_AA)
