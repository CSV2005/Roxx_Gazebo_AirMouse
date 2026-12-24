"""Office-only planar tracker for FUEL splines with an observed-space route guard."""
import numpy as np
from scipy.interpolate import BSpline
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
import cv2, math, time
from world import uv,xy,W,H,wrap

def field(grid,center,margin=.46):
    obs=(grid==100).astype('uint8')
    dist=cv2.distanceTransform(1-obs,cv2.DIST_L2,5)*.1
    open_cell=(grid==0)&(dist>margin)
    x,y=uv(center)
    open_cell[max(0,y-1):y+2,max(0,x-1):x+2]=True
    count,regions=cv2.connectedComponents(open_cell.astype('uint8'),8)
    return regions==regions[y,x],dist

def routes(mask,dist,center):
    idx=np.arange(W*H).reshape(H,W)
    a=[];b=[];c=[]
    for dy,dx in [(1,0),(0,1),(1,1),(1,-1)]:
        s=mask & np.roll(mask,(-dy,-dx),(0,1))
        u=idx[s];v=u+dy*W+dx
        a.append(u);b.append(v);c.append((1.+np.maximum(0,.8-dist[s])*4)*math.hypot(dx,dy))
    graph=coo_matrix((np.concatenate(c),(np.concatenate(a),np.concatenate(b))),shape=(H*W,H*W)).tocsr()
    x,y=uv(center)
    return dijkstra(graph,directed=False,indices=y*W+x,return_predecessors=True)

def line_ok(start,end,mask):
    pts=uv(np.linspace(start,end,int(np.linalg.norm(end-start)*25)+3))
    if np.any(pts<0) or np.any(pts[:,0]>=W) or np.any(pts[:,1]>=H):return False
    return bool(mask[pts[:,1],pts[:,0]].all())

class Tracker:
 def __init__(self):
    self.ids=set();self.path=None;self.latest=0;self.mode='Hold';self.goal=None
    self.stuck_since=0;self.mark=None;self.recover=None;self.expire=0;self.used=set()
 def spline(self,m):
    pts=np.array([[p.x,p.y] for p in m.pos_pts])
    if not np.isfinite(pts).all() or len(pts)<=m.order:return
    f=BSpline(m.knots,pts,m.order)
    path=f(np.linspace(m.knots[m.order],m.knots[len(pts)],90))
    if not np.isfinite(path).all():return
    self.path=path;self.latest=time.monotonic();self.ids.add(m.traj_id)
    self.ident=m.traj_id
 def control(self,center,grid,now):
    mask,dist=field(grid,center)
    if self.mark is None or np.linalg.norm(self.mark-center)>.55:
        self.mark=center.copy();self.stuck_since=now
    if self.recover is not None and (now>self.expire or np.linalg.norm(center-self.recover)<.5):
        self.recover=None;self.stuck_since=now
    if self.recover is None and self.path is not None and now-self.latest<4 and now-self.stuck_since<4:
        ds=np.linalg.norm(self.path-center,axis=1)
        for i in range(len(ds)-1,-1,-1):
            if .08<ds[i]<1.2 and line_ok(center,self.path[i],mask):
                self.goal=self.path[i];self.mode='FUEL spline';self.used.add(self.ident)
                return self.goal
    costs,pred=routes(mask,dist,center)
    options=np.flatnonzero(np.isfinite(costs))
    points=xy(np.column_stack((options%W,options//W)))
    def nearest(goal):
        return options[np.argmin(np.linalg.norm(points-goal,axis=1))]
    if self.recover is None and (now-self.stuck_since>4 or now-self.latest>4):
        # Search only the observed occupancy grid. Aim toward a remaining open boundary.
        unknown=(grid<0).astype('uint8')
        front=(cv2.dilate(unknown,np.ones((5,5),np.uint8))>0)&mask
        if np.any(front):
            gain=cv2.boxFilter(unknown.astype('f'),-1,(21,21))
            merit=gain.ravel()[options]/(1+costs[options]*.016)
            merit[~front.ravel()[options]]=-1
            merit[costs[options]<7]=-1
            if merit.max()>.025:
                self.recover=points[merit.argmax()];self.expire=now+35
    if self.recover is not None:
        dest=nearest(self.recover);self.mode='Frontier recovery'
    elif self.path is not None and now-self.latest<5:
        dest=nearest(self.path[-1]);self.mode='FUEL detour';self.used.add(self.ident)
    else:
        self.mode='Hold';self.goal=center;return center
    while pred[dest]>=0:
        pt=xy(np.array([dest%W,dest//W]))
        if np.linalg.norm(pt-center)<1.25 and line_ok(center,pt,mask):
            self.goal=pt;return pt
        dest=pred[dest]
    self.goal=center;return center
