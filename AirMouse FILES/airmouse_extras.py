#!/usr/bin/env python3
"""AirMouse survivor photos and A* routes. Run with the project's .venv/bin/python.
   airmouse_extras.py apply          patch camera_node.py (photos) and corridor.py (A*)
   airmouse_extras.py undo           restore both files
   airmouse_extras.py report [run]   photos + coordinates + A* routes in one web page
"""
import base64, csv, heapq, itertools, json, math, shutil, sys
from pathlib import Path

ROOT = Path.home()/'airmouse_humble/AirMouse-Pi5-Sim'
APP = ROOT/'fuel/scripts/annex5'
CAMERA, CORRIDOR = APP/'gazebo/camera_node.py', APP/'corridor.py'
D = [(1,0),(0,1),(-1,0),(0,-1)]

ASTAR = '''def astar(graph,start,goal):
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
class Corridor:'''

PHOTO = """cv2.imwrite(str(out/(sid+'-first.jpg')),img)
        # survivor-photo: picture with its world coordinates, saved at the moment of detection
        t=det.tags[sid];wx,wy=t['x']-7.5,t['y']-7.5
        big=cv2.resize(img,None,fx=2,fy=2)
        big=cv2.copyMakeBorder(big,0,48,0,0,cv2.BORDER_CONSTANT)
        cv2.putText(big,f'{sid}  x={wx:.2f} m  y={wy:.2f} m',(12,big.shape[0]-15),cv2.FONT_HERSHEY_SIMPLEX,.8,(255,255,255),2,cv2.LINE_AA)
        cv2.imwrite(str(out/(sid+'-photo.jpg')),big)"""

PATCHES = {
 CAMERA: ('# survivor-photo', [("cv2.imwrite(str(out/(sid+'-first.jpg')),img)", PHOTO)]),
 CORRIDOR: ('def astar', [
    ("import math\n", "import math,heapq\n"),
    ("class Corridor:", ASTAR),
    ("    while prev[goal]!=a:goal=prev[goal]\n", "    goal=astar(self.graph,a,goal)[1]  # next cell on the A* path\n"),
 ]),
}

def apply():
    new = {}
    for path, (mark, edits) in PATCHES.items():
        text = path.read_text()
        if mark in text:
            print(path.name, 'already patched'); continue
        for old, rep in edits:
            if text.count(old) != 1:
                sys.exit(f'{path.name} differs from the version I checked; nothing changed.')
            text = text.replace(old, rep)
        compile(text, str(path), 'exec')
        new[path] = text
    for path, text in new.items():
        shutil.copy2(path, path.with_name(path.name+'.orig'))
        path.write_text(text)
        print('Patched', path.name)

def undo():
    for path in PATCHES:
        backup = path.with_name(path.name+'.orig')
        if backup.exists():
            shutil.copy2(backup, path); print('Restored', path.name)

def maze_graph():
    """15 x 15 cells; two neighbours connect unless a wall lies on their shared edge."""
    walls = json.loads((APP/'walls.json').read_text())
    def blocked(x, y, dx, dy):
        if dx:  # vertical edge at gx, spanning y..y+1
            gx = x+(dx > 0)
            return any(a == gx == c and min(b,d) <= y+.5 <= max(b,d) for a,b,c,d in walls)
        gy = y+(dy > 0)
        return any(b == gy == d and min(a,c) <= x+.5 <= max(a,c) for a,b,c,d in walls)
    g = {(x,y): [(x+dx,y+dy) for dx,dy in D if 0 <= x+dx < 15 and 0 <= y+dy < 15 and not blocked(x,y,dx,dy)]
         for x in range(15) for y in range(15)}
    g[(0,-1)] = [(0,0)]; g[(0,0)].append((0,-1))  # start/exit doorway
    return g

def report(run=None):
    import cv2, numpy as np
    if run is None:
        done = sorted(p.parent for p in (ROOT/'runs').glob('*/result.json'))
        if not done:
            sys.exit('No finished run found.')
        run = done[-1]
    run = Path(run)
    found = {s['id']:(s['x'],s['y']) for s in json.loads((run/'result.json').read_text())['survivors']}
    if not found:
        sys.exit('This run found no survivors.')
    scope = {'heapq': heapq}
    exec(ASTAR.rsplit('class Corridor:',1)[0], scope)
    graph, home = maze_graph(), (0,-1)
    cell = {s:(min(14,max(0,int(x))), min(14,max(0,int(y)))) for s,(x,y) in found.items()}
    points = dict(cell, H=home)
    paths = {(a,b): scope['astar'](graph, points[a], points[b]) for a in points for b in points if a != b}
    length = lambda order: sum(len(paths[a,b])-1 for a,b in zip(order, order[1:]))
    tour = min((('H',)+p+('H',) for p in itertools.permutations(sorted(cell))), key=length)

    S, H = 52, 17*52
    def px(x, y):  # maze grid units (world + 7.5) to image pixels
        return (int((x+1)*S), int(H-(y+1.5)*S))
    img = np.full((H, 17*S, 3), 255, np.uint8)
    for a,b,c,d in json.loads((APP/'walls.json').read_text()):
        cv2.line(img, px(a,b), px(c,d), (40,40,40), 3)
    route = [c for a,b in zip(tour, tour[1:]) for c in paths[a,b]]
    for a,b in zip(route, route[1:]):
        cv2.line(img, px(a[0]+.5,a[1]+.5), px(b[0]+.5,b[1]+.5), (0,160,0), 4, cv2.LINE_AA)
    for s,(x,y) in found.items():
        cv2.circle(img, px(x,y), 11, (0,0,220), -1, cv2.LINE_AA)
        cv2.putText(img, s, (px(x,y)[0]+10, px(x,y)[1]-8), 0, .8, (160,0,0), 2, cv2.LINE_AA)
    cv2.putText(img, 'START / EXIT', px(.9,-.8), 0, .7, (0,0,0), 2, cv2.LINE_AA)
    cv2.imwrite(str(run/'astar_route.png'), img)

    uri = lambda p, kind: f'data:image/{kind};base64,'+base64.b64encode(p.read_bytes()).decode()
    cards, rows = '', [('survivor','x_m','y_m','astar_from_start_m','photo')]
    for s in sorted(found):
        x, y = found[s][0]-7.5, found[s][1]-7.5
        dist = len(paths['H',s])-1
        photo = run/(s+'-photo.jpg')
        if not photo.exists():
            photo = run/(s+'-first.jpg')
        pic = f'<img src="{uri(photo,"jpeg")}">' if photo.exists() else '<p>No photo saved.</p>'
        cards += f'<figure>{pic}<figcaption><b>{s}</b> &nbsp; x = {x:.2f} m, y = {y:.2f} m &nbsp; (A* from start: {dist} m)</figcaption></figure>'
        rows.append((s, f'{x:.2f}', f'{y:.2f}', dist, photo.name if photo.exists() else ''))
    with open(run/'survivors.csv','w',newline='') as f:
        csv.writer(f).writerows(rows)
    order = ' &rarr; '.join('Start' if t == 'H' and i == 0 else 'Exit' if t == 'H' else t for i,t in enumerate(tour))
    (run/'survivor_report.html').write_text(f'''<!doctype html><meta charset="utf-8"><title>AirMouse survivors</title>
<style>body{{font-family:sans-serif;max-width:900px;margin:auto;padding:16px}}img{{width:100%}}figure{{margin:0 0 24px}}</style>
<h1>AirMouse survivor report</h1><p>Run {run.name}. Coordinates are in the Gazebo/RViz world frame.</p>{cards}
<h2>Shortest route (A*)</h2><p>{order}: {length(tour)} m. Planned on the known maze map after the flight; this is not the path the drone flew.</p>
<img src="{uri(run/"astar_route.png","png")}">''')
    print('Survivors:', len(found))
    for s in sorted(found):
        print(f'  {s}  x={found[s][0]-7.5:6.2f}  y={found[s][1]-7.5:6.2f}  A* from start {len(paths["H",s])-1} m')
    print('Shortest tour:', ' -> '.join(tour), '=', length(tour), 'm')
    print('Report:', run/'survivor_report.html')

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'apply': apply()
    elif cmd == 'undo': undo()
    elif cmd == 'report': report(*sys.argv[2:3])
    else: print(__doc__)
