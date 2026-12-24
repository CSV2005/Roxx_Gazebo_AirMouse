"""Route between observed openings of the rulebook's 1 m modular maze."""
import math
from collections import deque
import numpy as np
from world import ANGLES
D=[(1,0),(0,1),(-1,0),(0,-1)]
HOME=(0,-1)
class Corridor:
 def __init__(self):
    self.cell=HOME;self.graph={};self.visited=set();self.target=None;self.returning=False;self.exited=False
 def update(self,m):
    pos=m.pos+7
    if self.target is not None:
        if np.linalg.norm(pos-self.target)>.12:
            m.tr.goal=np.array(self.target)-7;return
        self.cell=self.target;self.target=None
    a=self.cell;self.visited.add(a)
    for k,(dx,dy) in enumerate(D):
        b=(a[0]+dx,a[1]+dy)
        if b!=HOME and not (0<=b[0]<15 and 0<=b[1]<15):continue
        if HOME in (a,b) and (0,0) not in (a,b):continue
        angle=k*math.pi/2-m.yaw
        arc=np.abs(np.angle(np.exp(1j*(ANGLES-angle))))<.07
        if np.median(m.laser[arc])>.83:
            self.graph.setdefault(a,set()).add(b);self.graph.setdefault(b,set()).add(a)
    prev={a:None};q=deque([a])
    while q:
        n=q.popleft()
        for b in sorted(self.graph.get(n,())):
            if b not in prev:prev[b]=n;q.append(b)
    candidates=[b for b in prev if b not in self.visited]
    if not candidates and not self.returning and getattr(m,'search_again',False) and len(m.tags)<6:
        self.visited={a}
        candidates=[b for b in prev if b!=a]
        m.reverse_view=True
    if self.returning or not candidates:
        goal=HOME;self.returning=True;m.tr.mode='Autonomous exit'
        if a==HOME:self.exited=True;m.tr.goal=np.array(a)-7;return
    else:
        spline=m.tr.path
        anchor=spline[-1]+7 if spline is not None else pos
        def priority(b):
            n=b;length=0
            while prev[n] is not None:length+=1;n=prev[n]
            return length+.65*np.linalg.norm(np.array(b)-anchor)
        goal=min(candidates,key=priority)
        m.tr.mode='FUEL corridor routing' if spline is not None else 'Frontier recovery'
        if spline is not None:m.tr.used.add(m.tr.ident)
    while prev[goal]!=a:goal=prev[goal]
    self.target=goal;m.tr.goal=np.array(goal)-7
