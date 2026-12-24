"""Build the Annexure 5 scene; positions are digitised independently of the detector."""
import colorsys,json,sys
from pathlib import Path
from xml.etree import ElementTree as E
def sub(parent,tag,value=None,**attrs):
    e=E.SubElement(parent,tag,attrs)
    if value is not None:e.text=str(value)
    return e
root=E.Element('sdf',version='1.9');world=sub(root,'world',name='airmouse')
for name,cls in [('physics','Physics'),('user-commands','UserCommands'),('sensors','Sensors')]:
    p=sub(world,'plugin',filename='gz-sim-'+name+'-system',name='gz::sim::systems::'+cls)
    if cls=='Sensors':sub(p,'render_engine','ogre2')
sub(world,'plugin',filename='gz-sim-scene-broadcaster-system',name='gz::sim::systems::SceneBroadcaster')
ph=sub(world,'physics',name='default',type='ignored');sub(ph,'max_step_size','.01');sub(ph,'real_time_factor','1')
scene=sub(world,'scene');sub(scene,'ambient','.75 .75 .75 1');sub(scene,'background','.5 .55 .6 1')
light=sub(world,'light',type='directional',name='sun');sub(light,'direction','0.3 0.1 -1');sub(light,'diffuse','.6 .6 .6 1')
def model(name,pose,static=True):
    m=sub(world,'model',name=name);sub(m,'static',str(static).lower());sub(m,'pose',pose);return sub(m,'link',name='body')
def shape(link,name,pose,kind,dims,color):
    vis=sub(link,'visual',name=name);sub(vis,'pose',pose);geo=sub(sub(vis,'geometry'),kind)
    if kind=='box':sub(geo,'size',dims)
    elif kind=='sphere':sub(geo,'radius',dims)
    else:r,h=dims.split();sub(geo,'radius',r);sub(geo,'length',h)
    mat=sub(vis,'material');sub(mat,'ambient',color+' 1');sub(mat,'diffuse',color+' 1')
    sub(mat,'specular','0 0 0 1')
room=model('maze','0 0 0 0 0 0')
shape(room,'floor','0 0 -.05 0 0 0','box','20 20 .1','.34 .34 .34')
walls=json.loads(Path(__file__).resolve().parents[1].joinpath('walls.json').read_text())+[[0,0,0,-1],[0,-1,1,-1],[1,-1,1,0]]
for i,(x,y,X,Y) in enumerate(walls):
    shape(room,'wall'+str(i),f'{(x+X)/2-7.5} {(y+Y)/2-7.5} 1.22 0 0 0','box',f'{abs(X-x)+.018} {abs(Y-y)+.018} 2.44','.66 .69 .70')
# Grid locations taken from the centre of each red dot in Figure 2.
for i,(u,v) in enumerate([(196,434),(340,485),(451,454),(196,254),(342,288),(505,251)]):
    x=(u-125.5)/28.6-7.5;y=(525-v)/28.55-7.5
    body=model('mannequin'+str(i+1),f'{x} {y} 0 0 0 0')
    color=' '.join(str(n) for n in colorsys.hsv_to_rgb(i/6,1,.95))
    shape(body,'jacket','0 0 1.09 0 0 0','cylinder','.115 .47',color)
    shape(body,'head','0 0 1.46 0 0 0','sphere','.10','.52 .43 .36')
    for n,sign in enumerate((-1,1)):
        shape(body,'leg'+str(n),f'0 {sign*.068} .45 0 0 0','cylinder','.058 .89','.20 .21 .23')
        shape(body,'arm'+str(n),f'0 {sign*.15} 1.08 0 0 0','cylinder','.041 .39','.46 .45 .44')
cam=model('airmouse','-7 -8 .2 0 0 0',False);sub(cam,'gravity','false')
visual=sub(cam,'visual',name='step_airframe')
mesh=sub(sub(visual,'geometry'),'mesh');sub(mesh,'uri','airmouse.stl')
inert=sub(cam,'inertial');sub(inert,'mass','1.5')
sensor=sub(cam,'sensor',name='oak',type='rgbd_camera');sub(sensor,'pose','.074 0 .069 0 0 0');sub(sensor,'topic','/oak');sub(sensor,'always_on','true');sub(sensor,'update_rate','10')
c=sub(sensor,'camera');sub(c,'horizontal_fov','1.382');im=sub(c,'image');sub(im,'width','384');sub(im,'height','216');sub(im,'format','R8G8B8')
clip=sub(c,'clip');sub(clip,'near','.05');sub(clip,'far','12')
E.ElementTree(root).write(sys.argv[1])
