"""Procedural sensors for FUEL's vertically extruded office. ENU metres."""
import math
import numpy as np
import cv2
from scipy.spatial import cKDTree
from scipy import ndimage as ndi
from ament_index_python.packages import get_package_share_directory
from pathlib import Path

cv2.setNumThreads(1)
W,H=220,340
OFFSET=np.array([11.,17.])
N=720
MAX=6.0
ANGLES=np.linspace(-np.pi,np.pi,N,endpoint=False)
BETA=np.arctan((np.arange(161)-80)/97.)
def rot(a):
    return np.array([[math.cos(a),-math.sin(a)],[math.sin(a),math.cos(a)]])
def uv(points):
    return np.floor((points+OFFSET)*10).astype('i')
def xy(indices):
    return (indices+.5)*.1-OFFSET
def polar(theta):
    return np.stack([np.cos(theta),np.sin(theta)],axis=-1)
def wrap(a):
    return math.remainder(a,math.tau)

class Office:
    def __init__(self):
        import json
        self.walls=np.array(json.loads(Path(__file__).with_name('walls.json').read_text()),float).reshape(-1,2,2)-7.5
        # Close the simulator's exterior at the launch pad, retaining the designated doorway.
        self.walls=np.concatenate([self.walls,np.array([[[-7.5,-7.5],[-7.5,-8.5]],[[-7.5,-8.5],[-6.5,-8.5]],[[-6.5,-8.5],[-6.5,-7.5]]])])
        cols=np.concatenate([np.linspace(a,b,41) for a,b in self.walls]);self.wall=cKDTree(cols)
        self.truth=np.zeros((H*2,W*2),np.uint8)
        for a,b in self.walls:
            cv2.line(self.truth,tuple(np.rint((a+OFFSET)*20).astype(int)),tuple(np.rint((b+OFFSET)*20).astype(int)),1,1)
        yy,xx=np.indices((H,W))
        self.clear=self.wall.query(xy(np.stack((xx,yy),axis=-1)))[0]
        labels,_=ndi.label(self.clear>=.35)
        self.reachable=(labels==labels[95,40]) & (yy>=95) & (yy<245) & (xx>=35) & (xx<185)
        self.seen=np.zeros((H,W),np.uint8)
        self.steps=np.arange(.03,MAX,.035,dtype=np.float32)
        self.rng=np.random.default_rng(22)
    def sense(self,truth,yaw):
        # Only the renderer and independent scorekeeper can see ground truth.
        v=polar(np.r_[ANGLES,BETA]+yaw).astype('f')
        origins=np.tile(truth+OFFSET,(len(v),1))
        origins[N:]+=.074*polar(yaw)
        x,y=(origins*20).T[:,:,None]
        u=(x+20*v[:,0,None]*self.steps).astype('i').clip(0,W*2-1)
        j=(y+20*v[:,1,None]*self.steps).astype('i').clip(0,H*2-1)
        hit=self.truth[j,u]
        distances=np.where(hit.any(1),self.steps[hit.argmax(1)],MAX)
        # Independent line-of-sight score, before adding sensor noise.
        visible=np.cumsum(hit[:N],axis=1)==0
        self.seen[j[:N][visible]//2,u[:N][visible]//2]=1
        measured=np.where(distances<MAX,distances+self.rng.normal(0,.006,len(v)),MAX)
        # Rectified forward depth, constant-column office geometry, no floor returns.
        dep=np.minimum(measured[N:]*np.cos(BETA),4.5)
        return measured[:N],dep
    def coverage(self):
        return float(self.seen[self.reachable].mean())

class Grid:
    def __init__(self):
        self.odds=np.zeros((H,W),'i2')
        self.view=np.full((H,W),-1,np.int8)
    def integrate(self,center,heading,lidar,depth):
        # Planar, levelled laser and forward depth along the horizontal centre row.
        for a,r,valid,weight in ((ANGLES,lidar,lidar<MAX,4),(BETA,depth/np.cos(BETA),depth<4.5,2)):
            origin=center if len(a)==N else center+.074*polar(heading)
            ends=uv(origin+polar(a+heading)*r[:,None])
            outline=ends if len(a)==N else np.vstack((uv(origin),ends))
            free=np.zeros_like(self.odds,dtype='uint8')
            cv2.fillPoly(free,[outline],1)
            self.odds-=free.astype('i2')
            xyhit=ends[valid]
            xyhit=xyhit[(xyhit[:,0]>=0)&(xyhit[:,0]<W)&(xyhit[:,1]>=0)&(xyhit[:,1]<H)]
            self.odds[xyhit[:,1],xyhit[:,0]]+=weight
        np.clip(self.odds,-10,24,out=self.odds)
        self.view=np.where(self.odds>0,100,np.where(self.odds<0,0,-1)).astype('i1')
        # Fill isolated pinholes within observed free space.
        blank=self.view<0
        self.view[blank & (cv2.boxFilter((self.view==0).astype('uint8'),-1,(3,3),normalize=False)>=7)]=0
