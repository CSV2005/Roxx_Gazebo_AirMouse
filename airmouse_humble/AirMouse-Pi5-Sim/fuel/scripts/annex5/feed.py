import cv2,numpy as np,base64,json,time,math
from pathlib import Path
def emit(out,name,msg):
    p=out/(name+'.tmp');p.write_text(json.dumps(msg,separators=(',',':')));p.replace(out/(name+'.json'))
def camera(m):
    # Render full-height wall segments, floor and ceiling through a pinhole camera.
    w,h=384,216; f=232.;col=(np.arange(w)-w/2)/f
    yaw=m.th; p=m.truth+.074*np.array([np.cos(yaw),np.sin(yaw)])
    dx=np.cos(yaw)+col*np.sin(yaw);dy=np.sin(yaw)-col*np.cos(yaw)
    nearest=np.full(w,100.);wallside=np.zeros(w,bool)
    for a,b in m.office.walls:
        vert=a[0]==b[0];ax=0 if vert else 1
        ray=dx if vert else dy
        d=(a[ax]-p[ax])/np.where(abs(ray)<1e-7,1e-7,ray)
        cross=p[1-ax]+d*(dy if vert else dx)
        use=(d>.015)&(d<nearest)&(cross>=min(a[1-ax],b[1-ax]))&(cross<=max(a[1-ax],b[1-ax]))
        nearest[use]=d[use];wallside[use]=vert
    att=m.v.data['ATTITUDE'];row=(np.arange(h)[:,None]-h/2)/f+math.tan(att.pitch)+col*math.tan(att.roll)
    z=m.z+.144;level=z-row*nearest
    inside=(level>=0)&(level<=2.44)
    dplane=np.where(row>0,z,z-2.44)/np.where(abs(row)<1e-5,1e-5,row)
    dist=np.where(inside,nearest,dplane);wx=p[0]+dist*dx;wy=p[1]+dist*dy
    seam=(np.minimum((wx+7.5)%1,(wy+7.5)%1)<.022)
    seamwall=(np.where(wallside,(wy+7.5)%1,(wx+7.5)%1)<.018)|(level%1.22<.014)
    shade=np.where(inside,(184+20*wallside-32*seamwall),np.where(row>0,124-28*seam,167-35*seam))
    shade*=1 if shade.dtype.kind=='f' else 1
    val=shade*np.clip(1.03-dist*.042,.48,1)
    img=np.clip(np.stack([val*1.01,val,val*.93],axis=-1),0,255).astype('uint8')
    return {'format':'jpeg','data':base64.b64encode(cv2.imencode('.jpg',img)[1]).decode()}
