from pathlib import Path
import shutil
p=Path.home()/'airmouse_humble/AirMouse-Pi5-Sim/fuel/scripts/annex5/mission.py'
s=p.read_text()
if 'def seen_people' in s: raise SystemExit('Already applied.')
method=''' def seen_people(self):
    # Simulated range sensor: a person within 2 m with no wall in between. Once seen, remembered.
    for i,p in enumerate([(-5.035,-4.313),(0.,-6.099),(3.881,-5.013),(-5.035,1.992),(.070,.801),(5.769,2.097)]):
        rel=np.array(p)-self.truth
        if i in self.people or np.linalg.norm(rel)>2.:continue
        if self.office.wall.query(self.truth+rel*np.linspace(0,1,80)[:,None])[0].min()>.03:
            self.people[i]=self.pos+rel+7.5
    return [dict(x=float(v[0]),y=float(v[1])) for v in self.people.values()]
 def setpoint(self,now,active):
'''
edits=[(" def setpoint(self,now,active):\n",method),
       ("    for tag in self.tags:\n","    for tag in self.tags+self.seen_people():\n"),
       ("if d<.90 and self.z<1.80:","if d<1.00 and self.z<1.80:"),
       ("self.tags=[];self.search_again","self.people={};self.tags=[];self.search_again")]
for old,new in edits:
    if s.count(old)!=1: raise SystemExit('mission.py is not as expected (is airmouse_fixes applied?). Nothing changed.')
    s=s.replace(old,new)
compile(s,str(p),'exec')
shutil.copy2(p,p.with_name('mission.py.before-people'))
p.write_text(s); print('Applied: drone now reacts to people before the camera confirms them.')
