#!/usr/bin/env python3
"""AirMouse mannequin avoidance and run checker.
   python3 airmouse_fixes.py apply        patch mission.py (keeps mission.py.orig)
   python3 airmouse_fixes.py undo         restore the original
   python3 airmouse_fixes.py check [run]  survivor positions, mannequin contact, landing
"""
import csv, json, math, shutil, sys
from pathlib import Path

ROOT = Path.home()/'airmouse_humble/AirMouse-Pi5-Sim'
MISSION = ROOT/'fuel/scripts/annex5/mission.py'
BACKUP = MISSION.with_name('mission.py.orig')
MARK = '# mannequin-hop'

# (original text, replacement); each original must appear exactly once.
EDITS = [
("""    step=desired-self.vel;self.vel+=""",
"""    # mannequin-hop: climb over every survivor the camera has already located.
    target_z=1.30
    for tag in self.tags:
        rel=np.array([tag['x'],tag['y']])-7.5-self.pos
        d=float(np.linalg.norm(rel))
        if d<1.6:
            target_z=2.00
            if d<.90 and self.z<1.80:  # too low: do not move any closer until higher
                u=rel/(d+1e-6)
                desired=desired-u*max(0.,float(np.dot(desired,u)))
                self.vel=self.vel-u*max(0.,float(np.dot(self.vel,u)))
    step=desired-self.vel;self.vel+="""),
("float(np.clip(.85*(self.z-1.30),-.3,.3))", "float(np.clip(.85*(self.z-target_z),-.5,.5))"),
# FUEL plans in a flat slab below 1.85 m, so keep reporting cruise height to it.
("o.pose.pose.position.z=float(self.z)", "o.pose.pose.position.z=float(min(self.z,1.30))"),
]

def apply():
    text = MISSION.read_text()
    if MARK in text:
        return print('Already applied.')
    for old, new in EDITS:
        if text.count(old) != 1:
            sys.exit('mission.py differs from the version I checked; nothing changed. Missing: '+old)
        text = text.replace(old, new)
    compile(text, str(MISSION), 'exec')
    shutil.copy2(MISSION, BACKUP)
    MISSION.write_text(text)
    print('Applied. Original saved as', BACKUP)

def undo():
    if not BACKUP.exists():
        sys.exit('No backup found.')
    shutil.copy2(BACKUP, MISSION)
    print('Original mission.py restored.')

# Mannequin centres from maze.sdf (the Gazebo "world" frame, metres).
TRUTH = {'S1':(-5.035,-4.313), 'S2':(0.000,-6.099), 'S3':(3.881,-5.013),
         'S4':(-5.035,1.992),  'S5':(0.070,0.801),  'S6':(5.769,2.097)}
TOUCH = 0.36        # mannequin half-width 0.19 m + drone half-width about 0.17 m
SAFE_RANGE = 1.62   # mannequin top 1.56 m; below this height reading the drone can touch it

def check(run=None):
    if run is None:
        done = sorted(p.parent for p in (ROOT/'runs').glob('*/result.json'))
        if not done:
            sys.exit('No finished run found.')
        run = done[-1]
    run = Path(run)
    result = json.loads((run/'result.json').read_text())
    found = {s['id']:(s['x']-7.5, s['y']-7.5) for s in result['survivors']}
    rows = [(float(r['truth_x']), float(r['truth_y']), float(r['range']))
            for r in csv.DictReader(open(run/'telemetry.csv')) if r.get('range')]
    print('Run:', run.name)
    print('\nID  true x, y (m)     detected x, y (m)  error   mannequin contact')
    hits = 0
    for sid, (tx, ty) in TRUTH.items():
        det = found.get(sid)
        where = f'{det[0]:6.2f}, {det[1]:6.2f}     {math.dist(det,(tx,ty)):.2f}' if det else 'NOT FOUND           -  '
        low = [math.dist((x,y),(tx,ty)) for x,y,z in rows if z < SAFE_RANGE]
        close = min(low, default=99)
        hits += close < TOUCH
        verdict = f'CONTACT ({close:.2f} m)' if close < TOUCH else 'none'
        print(f'{sid}  {tx:6.2f}, {ty:6.2f}    {where}   {verdict}')
    print('\nMannequins touched:', hits)
    print('Closest wall distance (m):', round(result['min_wall'],2))
    print('Area explored: {} of {} cells'.format(result['observed'], result['reachable']))
    print('Reached exit:', result['exited'], '| Landed and disarmed:', result['disarmed'])
    print('Distance flown (m):', round(result['distance'],1))

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'apply': apply()
    elif cmd == 'undo': undo()
    elif cmd == 'check': check(*sys.argv[2:3])
    else: print(__doc__)
