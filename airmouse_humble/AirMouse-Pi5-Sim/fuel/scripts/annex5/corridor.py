"""Route between observed openings of the rulebook's 1 m modular maze."""
import math,heapq
from collections import deque
import numpy as np
from world import ANGLES
D=[(1,0),(0,1),(-1,0),(0,-1)]
HOME=(0,-1)
def astar(graph,start,goal):
    """Shortest cell path on the openings seen so far (Manhattan heuristic)."""
    h=lambda c:abs(c[0]-goal[0])+abs(c[1]-goal[1])
    queue=[(h(start),0,start)];cost={start:0};parent={start:None}
    while queue:
        _,g,n=heapq.heappop(queue)
        if n==goal:
            path=[]
            while n is not None:path.append(n);n=parent[n]
            return path[::-1]
        for b in sorted(graph.get(n,())):
            if g+1<cost.get(b,1e9):
                cost[b]=g+1;parent[b]=n;heapq.heappush(queue,(g+1+h(b),g+1,b))
    raise RuntimeError('A*: no route')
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
        if m.tr.mode!='A* exit':print('PHASE 2: A* to the exit',flush=True)
        goal=HOME;self.returning=True;m.tr.mode='A* exit'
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
    if self.returning:  # PHASE 2: A*, flying each straight stretch in one go
        path=astar(self.graph,a,goal);end=1
        step=(path[1][0]-a[0],path[1][1]-a[1])
        while end+1<len(path) and (path[end+1][0]-path[end][0],path[end+1][1]-path[end][1])==step:end+=1
        goal=path[end]
    else:  # PHASE 1: FUEL-guided exploration, one cell at a time
        while prev[goal]!=a:goal=prev[goal]
    self.target=goal;m.tr.goal=np.array(goal)-7
