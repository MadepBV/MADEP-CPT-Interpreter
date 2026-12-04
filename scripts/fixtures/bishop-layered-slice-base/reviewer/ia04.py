import math, json
from le import *
base='/Volumes/KINGSTON/Projects/madep-kering-wt/stab-engine/tests/reference/R8-stability/cases/'
def load(name):
    c=json.load(open(base+name+'.json'))
    m=c['input']['model']
    terrain=[(p['x'],p['y']) for p in m['terrain']]
    mats=[]; bands=[]
    for i,b in enumerate(m['bands']):
        mm=b['material']; mats.append((mm['cEff'],mm['phiEffDeg'],mm['gamma'],mm['gammaSat']))
        bands.append((b['topY'],b['botY'],i))
    return c,terrain,mats,bands,m
class M2(Model):
    """with phreatic line: gamma_sat below the line"""
    def colweight(self,x,yb):
        g=self.ground(x); w=0.0
        wl=interp(self.water[1],x) if self.water else -1e9
        for i,(top,bot,m) in enumerate(self.bands(x)):
            t=g if i==0 else min(top,g); b=max(bot,yb)
            if t>b:
                wet=max(0.0,min(t,wl)-b)
                w+=(t-b-wet)*self.mats[m][2]+wet*self.mats[m][3]
        return w
def madep_rule_slices(model,surf,x0,x1,n,probe=0.05):
    """madep-cp's rule: n equal slices plus terrain vertices and crossings as cuts (unprotected: merged if short is ignored here),
    material read 0,05 m above the base at the slice middle"""
    sl=slices(model,surf,x0,x1,n,base='tangent')
    for s in sl:
        xm=0.5*(s['xl']+s['xr'])
        m=model.mat_at(xm,surf.y(xm)+probe)
        s['c']=model.mats[m][0]; s['t']=math.tan(math.radians(model.mats[m][1]))
    return sl
for name in ('t3_two_layer','layered_water_load_spencer'):
    c,terrain,mats,bands,m=load(name)
    water=('line',[(p['x'],p['y']) for p in m['phreatic']],9.81) if m.get('phreatic') else None
    loads=[(l['xStart'],l['xEnd'],l['q']) for l in m['surfaceLoads'] if l.get('active',True)]
    print(name,'mats',mats,'bands',bands,'water',water,'loads',loads, 'gw', m.get('gammaW'))
    model=M2(terrain,[(-1e9,1e9,bands)],mats,water=water,loads=loads)
    for k,a in enumerate(c['js']['all'][:12]):
        C=(a['center']['x'],a['center']['y']); R=a['radius']
        surf=Circle(C[0],C[1],R)
        x0,x1=a['entry']['x'],a['exit']['x']
        res=[]
        for n in (30,2000):
            sl=slices(model,surf,x0,x1,n,base='tangent')
            fb,_=bishop(sl,C)
            res.append(fb)
        sl=madep_rule_slices(model,surf,x0,x1,2000)
        fprobe,_=bishop(sl,C)
        sl=slices(model,surf,x0,x1,2000,base='chord'); fsp,_,_=gle(sl,C,False,F0=res[1])
        print('  #%2d madep-cp bishop %.5f (%s %.5f) | own exact-base n=30 %.5f n=2000 %.5f | own 0.05-probe n=2000 %.5f | own spencer %.5f'%(k,a['F_bishop'],a['method'],a['FS'],res[0],res[1],fprobe,fsp))
