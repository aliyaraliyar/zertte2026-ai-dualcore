"""Procedural aerial streets and vehicles. Geometry in 1280x720 image pixels.

All surfaces and vehicle silhouettes are generated here using Pillow and NumPy.
A vehicle faces up at zero degrees; positive angles turn clockwise.
"""
from functools import lru_cache
import math
import random

import numpy as np
from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFilter

SIZE = (1280, 720)
SMOOTH = Image.Resampling.LANCZOS


def _field(rng, width, height, cell):
    rows, cols = max(2, height // cell + 2), max(2, width // cell + 2)
    grid = np.clip(rng.normal(127, 38, (rows, cols)), 12, 242).astype("uint8")
    return (np.asarray(Image.fromarray(grid).resize((width, height), Image.Resampling.BICUBIC),
                       dtype=np.float32) - 127) / 38


def _grain(image, seed):
    w, h = image.size
    rng = np.random.default_rng(seed)
    grit = (rng.normal(0, 2.8, (h, w)) + 2.9 * _field(rng, w, h, 64)
            + 1.5 * _field(rng, w, h, 9) + 1.6 * _field(rng, w, h, 173))
    y, x = np.mgrid[0:h, 0:w]
    grit += 2.8 * (1 - x / w) - 2.5 * ((x / w - .5)**2 + (y / h - .5)**2)
    return Image.fromarray(np.clip(np.array(image, dtype=float) + grit[..., None], 0, 255).astype('uint8'))


def _floor(draw, box, seed, base=(172,170,156), brick=(46,25)):
    rng = random.Random(seed); x0,y0,x1,y1 = box; bw,bh = brick
    draw.rectangle(box, fill=(base[0]-20,base[1]-20,base[2]-20))
    for j,y in enumerate(range(y0,y1+1,bh)):
        for x in range(x0-(j%2)*(bw//2),x1+1,bw):
            l=max(x,x0);r=min(x+bw-1,x1);b=min(y+bh-1,y1)
            if r<=l or b<=y: continue
            delta=rng.choice([-5,-3,-1,0,1,2,4,5])
            color=tuple(v+delta for v in base)
            draw.rectangle((l,y,r,b),fill=color)
            draw.line((l,y,r,y),fill=tuple(v+5 for v in color))
            draw.line((l,b,r,b),fill=tuple(v-9 for v in color))


def _shadow(img, mask, offset=(8,12), radius=5, opacity=.36):
    a=mask.filter(ImageFilter.GaussianBlur(radius)).point(lambda v:round(v*opacity))
    off=Image.new("L",img.size); off.paste(a,offset)
    # Multiply preserves texture and the warm-neutral colour of the surface.
    shaded=ImageChops.multiply(img,Image.new('RGB',img.size,(112,122,127)))
    img.paste(shaded,(0,0),off)


def _canopy(img,x,y,r,seed):
    rng=random.Random(seed); radius=math.ceil(r*1.65)
    side=radius*2+1; Y,X=np.mgrid[-radius:radius+1,-radius:radius+1]
    X=X/r; Y=Y/r; length=np.hypot(X,Y); angle=np.arctan2(Y,X)
    nr=np.random.default_rng(seed)
    n1=_field(nr,side,side,max(4,int(r*.20)))
    n2=_field(nr,side,side,max(2,int(r*.057)))
    n3=nr.normal(0,1,(side,side))
    boundary=1+.068*np.cos(angle*7+seed)+.08*np.cos(angle*4-.4*seed)+.048*np.sin(angle*12+seed)+.065*n1+.041*n2
    inside=np.clip((boundary-length)*r*.64+.45,0,1)
    branch=np.zeros_like(length)
    for a in range(6):
        ang=a*math.tau/6+rng.uniform(-.38,.38)
        cx=.52*math.cos(ang);cy=.52*math.sin(ang)
        layer=np.exp(-((X-cx)**2+(Y-cy)**2)/rng.uniform(.055,.15))
        branch+=layer
    light=14*(-.55*X-.72*Y)+9*np.clip(1-length,0,1)+11*branch+6*n1+6.3*n2+2.5*n3
    colors=np.array([72+rng.randint(0,8),83+rng.randint(1,8),60+rng.randint(0,4)])[None,None,:]+light[...,None]
    rgba=np.dstack((colors,inside*255)).clip(0,255).astype('uint8')
    tree=Image.fromarray(rgba)
    # Ground shadow is offset in one direction for every tree in the scene.
    point=(int(x-radius),int(y-radius))
    tile=Image.new('L',img.size);tile.paste(tree.getchannel('A'),point)
    _shadow(img,tile,(int(.4*r),int(.54*r)),6,.73)
    img.paste(tree,point,tree)


def _grass(d,box,seed):
    rng=random.Random(seed); l,t,r,b=box
    d.rectangle(box,fill=(110,118,89),outline=(113,114,94),width=2)
    for _ in range(max(30,(r-l)*(b-t)//24)):
        x=rng.randrange(l+2,r-1);y=rng.randrange(t+2,b-1)
        v=rng.randrange(-15,15)
        d.line((x,y,x+rng.choice([0,1]),y+1),fill=(109+v,119+v,91+v))


def _curb(d,x,side=1):
    # Pavement is on the outside of the carriageway.
    d.rectangle((x-9,0,x+8,719),fill=(143,142,133))
    for y in range(-21,730,37):
        d.line((x-8,y,x+7,y),fill=(110,110,101))
    d.line((x-side*8,0,x-side*8,720),fill=(194,191,173),width=2)
    d.line((x+side*9,0,x+side*9,720),fill=(73,76,73),width=3)


def _roof(img,poly,seed):
    # Flat roof, parapet, zinc seams, mechanical vents and conduit.
    d=ImageDraw.Draw(img);mask=Image.new('L',img.size);ImageDraw.Draw(mask).polygon(poly,fill=255)
    _shadow(img,mask,(18,20),6,.70)
    d.polygon(poly,fill=(154,151,137),outline=(83,85,81))
    l,t=min(x for x,_ in poly),min(y for _,y in poly)
    r,b=max(x for x,_ in poly),max(y for _,y in poly)
    panel=Image.new('RGB',img.size,(158,156,143));pd=ImageDraw.Draw(panel)
    for x in range(l+10,r,28):
        pd.line((x,t,x,b),fill=(135,134,125),width=2)
        pd.line((x+2,t,x+2,b),fill=(174,170,155),width=1)
    pd.line((l,t+60,r,t+60),fill=(133,132,122),width=1)
    for x in range(l+45,r-35,88):
        for y in range(t+42,b-30,126):
            pd.rectangle((x+5,y+7,x+35,y+25),fill=(119,120,110))
            pd.rounded_rectangle((x,y,x+33,y+19),radius=2,fill=(197,193,178),outline=(115,115,105))
            pd.ellipse((x+3,y+3,x+15,y+15),fill=(109,114,109),outline=(141,144,135))
            pd.ellipse((x+6,y+6,x+12,y+12),outline=(167,170,159))
            for j in range(3):pd.line((x+20,y+5+j*3,x+29,y+5+j*3),fill=(128,130,120))
    img.paste(panel,(0,0),mask)
    d.line(poly+[poly[0]],fill=(112,110,101),width=7,joint='curve')
    d.line(poly+[poly[0]],fill=(208,203,181),width=3,joint='curve')


def _asphalt(width,height,seed):
    rng=np.random.default_rng(seed); Y,X=np.mgrid[0:height,0:width]
    surf=2.5*_field(rng,width,height,55)+1.6*_field(rng,width,height,8)+rng.normal(0,2.3,(height,width))
    return Image.fromarray(np.clip(np.array([82,85,85])[None,None,:]+surf[...,None],0,255).astype('uint8'))


def _street_paint(img,shape,seed):
    # Uneven paint opacity leaves the mineral grain of the asphalt visible.
    color=Image.new('RGB',img.size,(203,203,190));seeded=np.random.default_rng(seed)
    patch=np.clip(192+23*_field(seeded,*img.size,9)+seeded.normal(0,20,(img.height,img.width)),20,244).astype('uint8')
    patch[seeded.random(patch.shape)<.045]=45
    alpha=ImageChops.multiply(shape,Image.fromarray(patch))
    img.paste(color,(0,0),alpha)


def _arrow(d,x,y,down=False):
    direction=-1 if down else 1
    tip=[(-4,25),(4,25),(4,-6),(14,-6),(0,-31),(-14,-6),(-4,-6)]
    d.polygon([(x+dx,y+direction*dy) for dx,dy in tip],fill=255)


def _grate(d,x,y):
    d.rounded_rectangle((x-5,y-13,x+5,y+13),radius=2,fill=(92,92,83),outline=(52,57,54))
    for yy in range(y-10,y+12,4):d.line((x-4,yy,x+3,yy),fill=(48,53,52),width=2)


def _bench(img,x,y):
    d=ImageDraw.Draw(img)
    d.rounded_rectangle((x+3,y+5,x+19,y+59),2,fill=(118,116,104))
    d.rectangle((x,y,x+15,y+55),fill=(83,86,77))
    for xx in [2,6,10]:
        d.line((x+xx,y+2,x+xx,y+53),fill=(153,136,109),width=3)
    for yy in [8,45]:d.line((x-1,y+yy,x+17,y+yy),fill=(76,80,73),width=3)


def _circle_cover(d,x,y):
    d.ellipse((x-10,y-10,x+10,y+10),outline=(63,66,64),fill=(88,91,87),width=2)
    d.ellipse((x-7,y-7,x+7,y+7),outline=(111,111,101))
    for j in [-3,0,3]:d.line((x-4,y+j,x+4,y+j),fill=(68,73,70),width=1)


def _queue_background():
    img=_asphalt(*SIZE,400);d=ImageDraw.Draw(img)
    _floor(d,(-5,-25,496,740),107,base=(161,158,146),brick=(42,23))
    _floor(d,(784,-41,1300,740),330,base=(162,161,148),brick=(48,25))
    # A broad pedestrian promenade and garden strip are set back from the carriageway.
    _grass(d,(177,-12,299,732),99);_grass(d,(979,-11,1087,735),874)
    for y in (250,584):
        _floor(d,(164,y,311,y+47),y,base=(170,166,152),brick=(37,24))
    for y in (126,481):
        _floor(d,(969,y,1095,y+47),y,base=(170,166,152),brick=(37,24))
    for y in (63,370,625):_bench(img,315,y)
    for y in (203,542):_bench(img,951,y)
    _roof(img,[(-30,-19),(128,-19),(128,211),(103,211),(103,229),(-30,229)],22)
    _roof(img,[(-21,371),(91,371),(91,393),(132,393),(132,722),(-21,722)],27)
    _roof(img,[(1160,-19),(1300,-19),(1300,353),(1141,353),(1141,313),(1120,313),(1120,38),(1160,38)],29)
    _roof(img,[(1152,508),(1300,508),(1300,739),(1152,739)],31)
    # Slightly darker gutters at each side of the two lanes.
    for x in (502,770):d.rectangle((x,0,x+7,720),fill=(73,77,76))
    _curb(d,499);_curb(d,781,-1)
    for y in (176,510):_grate(d,509,y)
    for y in (69,389,659):_grate(d,772,y)
    mark=Image.new('L',SIZE);md=ImageDraw.Draw(mark)
    for y in range(128,720,63):
        md.rectangle((638,y,642,y+31),fill=240)
    for x in (513,766):md.rectangle((x,0,x+2,720),fill=105)
    for y in (223,580):
        # The left lane is for a left turn, the right lane continues straight.
        md.polygon([(571,y+26),(579,y+26),(579,y-11),(563,y-11),
                    (563,y-20),(542,y-7),(563,y+6),(563,y-2),(571,y-2)],fill=255)
        _arrow(md,705,y)
    md.rectangle((516,107,764,114),fill=245)
    _street_paint(img,mark,844)
    _circle_cover(d,753,481)
    for x,y,r,seed in [(205,-4,64,30),(246,141,67,31),(216,395,69,32),(226,701,78,33),(1034,63,64,35),(1020,311,80,36),(1039,669,74,37)]:
        _canopy(img,x,y,r,seed)
    # Cross street and the open mouth of the approach, beyond the stop line.
    cross=_asphalt(1280,92,842)
    img.paste(cross,(0,0))
    for x0,x1 in [(0,497),(783,1280)]:
        d.rectangle((x0,90,x1,99),fill=(145,145,134))
        d.line((x0,89,x1,89),fill=(190,189,174),width=2)
        for x in range(x0,x1,43):
            d.line((x,91,x,98),fill=(108,110,101))
    return _grain(img,204)


def _parking_background():
    img=_asphalt(*SIZE,594);d=ImageDraw.Draw(img)
    _floor(d,(-5,-10,1290,104),220,base=(163,161,148),brick=(49,29))
    _floor(d,(-5,650,1290,736),29,base=(156,155,144),brick=(49,28))
    _floor(d,(-5,92,125,730),221,base=(158,156,145),brick=(52,25))
    _floor(d,(1210,86,1290,730),42,base=(158,156,145),brick=(50,25))
    # Landscaped end islands and a continuous wheel-stop curb.
    for l,r in [(-19,141),(1170,1297)]:
        d.rounded_rectangle((l,89,r,368),radius=27,fill=(180,177,158),outline=(113,115,102),width=3)
        d.rounded_rectangle((l+7,96,r-7,360),radius=21,fill=(107,115,89))
    for a,b in [(160,525),(740,1070)]:
        _grass(d,(a,0,b,39),a)
    d.rectangle((140,103,1172,116),fill=(157,155,139))
    for x in range(141,1172,41):d.line((x,104,x,115),fill=(120,122,111))
    d.line((140,114,1173,114),fill=(199,196,173),width=2)
    d.line((140,117,1173,117),fill=(61,65,62),width=3)
    d.line((126,648,1211,648),fill=(189,185,163),width=5)
    d.line((125,645,1211,645),fill=(70,73,66),width=2)
    for x in (175,270,410,525,640,755,870,985,1100):
        if x==175 or x==270: continue
        # Wheel-stop position and two bolts for the bay preceding this divider.
        cx=x-57
        d.rounded_rectangle((cx-25,143,cx+26,151),radius=2,fill=(54,59,57))
        d.rounded_rectangle((cx-28,137,cx+25,146),radius=2,fill=(160,158,138),outline=(108,109,96))
        for off in [-18,16]:d.ellipse((cx+off,140,cx+off+2,142),fill=(76,79,69))
    paint=Image.new('L',SIZE);pd=ImageDraw.Draw(paint)
    for x in range(180,1101,115):
        pd.line((x,131,x,344),fill=255,width=4)
        pd.line((x-5,344,x+5,344),fill=236,width=3)
    pd.line((180,131,1100,131), fill=150,width=3)
    # Directional aisle marking, away from the vehicle path and centre line.
    pd.polygon([(194,526),(216,511),(216,521),(248,521),(248,530),(216,530),(216,540)],fill=230)
    _street_paint(img,paint,883)
    for x in (204,1096):_grate(d,x,624)
    _circle_cover(d,998,486)
    for x,y,r,s in [(65,132,74,83),(36,325,60,84),(1238,218,76,85),(330,-5,55,86),(901,-27,68,87),(1087,745,52,89),(87,711,44,91)]:
        _canopy(img,x,y,r,s)
    return _grain(img,703)


def _weave_background():
    img=_asphalt(*SIZE, 721); d=ImageDraw.Draw(img)
    _floor(d,(-5,-20,1286,214),472,base=(158,157,144),brick=(51,26))
    _floor(d,(-5,505,1286,734),482,base=(166,162,146),brick=(46,24))
    for y in (210,508):
        d.rectangle((0,y-4,1280,y+4),fill=(167,165,149))
        for x in range(0,1280,48):
            d.line((x,y-4,x,y+4),fill=(111,113,104))
    for x0,x1 in [(68,300),(394,685),(798,1080)]:
        _grass(d,(x0,34,x1,132),x0+5)
    _roof(img,[(-14,590),(220,590),(220,620),(281,620),(281,735),(-14,735)],54)
    _roof(img,[(1042,593),(1294,593),(1294,737),(1026,737),(1026,644),(1042,644)],62)
    _grass(d,(336,571,895,682),578)
    for x in (312,735,1150): _bench(img,x,138)
    for x,y,s in [(91,64,59),(249,91,48),(558,52,60),(885,78,54),(1158,61,47),
                  (353,632,52),(488,599,53),(818,613,62),(967,649,53)]:
        _canopy(img,x,y,s,x+7)
    mask=Image.new('L',SIZE); md=ImageDraw.Draw(mask)
    for x in range(-41,1281,91):
        md.rectangle((x,358,x+45,362),fill=230)
    for x in (246,865):
        for y in (286,429):
            md.polygon([(x-25,y-4),(x+3,y-4),(x+3,y-12),(x+25,y),
                        (x+3,y+12),(x+3,y+4),(x-25,y+4)],fill=201)
    _street_paint(img,mask,614)
    return _grain(img,547)


@lru_cache(maxsize=3)
def make_background(scene):
    """Return the immutable cached RGB background; call .copy() for each frame."""
    if scene=='queue':return _queue_background()
    if scene=='parking':return _parking_background()
    if scene=='weave':return _weave_background()
    raise ValueError('Unknown scene: '+str(scene))

# Vehicle geometry uses 100 model units across the paintwork and 218 along it.
# Bézier outlines, panel gradients and explicitly modelled glass remain crisp after rotation.
_UNIT=2
_SW,_SH=130*_UNIT,240*_UNIT


def _coordinates(points):
    return [(round((x+65)*_UNIT),round((y+120)*_UNIT)) for x,y in points]


def _curve(commands):
    pts=[];prev=commands[0];pts.append(prev)
    for part in commands[1:]:
        if len(part)==2:
            pts.append(part);prev=part;continue
        a,b,c,d,x,y=part;px,py=prev
        for step in range(1,14):
            t=step/13;u=1-t
            pts.append((u**3*px+3*u*u*t*a+3*u*t*t*c+t**3*x,
                        u**3*py+3*u*u*t*b+3*u*t*t*d+t**3*y))
        prev=(x,y)
    return _coordinates(pts)


def _paint(body, outline, data, edge=None, width=1):
    mask=Image.new('L',body.size);d=ImageDraw.Draw(mask);pts=_curve(outline);d.polygon(pts,fill=255)
    body.paste(data,(0,0),mask)
    if edge:ImageDraw.Draw(body).line(pts+[pts[0]],fill=edge,width=max(1,round(_UNIT*width)),joint='curve')


def _stroke(draw,pts,color,width=1):
    draw.line(_curve(pts),fill=color,width=max(1,round(width*_UNIT)),joint='curve')


def _tint(color,n,add=0):
    return tuple(min(255,max(0,round(v*n+add))) for v in color)


@lru_cache(maxsize=96)
def _car_texture(model,color,brake,signal):
    if model not in ('sedan','suv','hatch'):model='sedan'
    suv,hatch=model=='suv',model=='hatch'
    img=Image.new('RGBA',(_SW,_SH)); draw=ImageDraw.Draw(img)
    Y,X=np.mgrid[0:_SH,0:_SW]
    xx=X/_UNIT-65;yy=Y/_UNIT-120
    # A broad softbox plus two narrower reflections give convex panels their curvature.
    metal=.78+.29*np.exp(-((xx+20)/20)**2)+.12*np.exp(-((xx-29)/5)**2)
    metal+=.05*np.cos((yy+35)/43)-.12*np.abs(xx/57)**2
    clear=.14*np.exp(-((xx+36)/3)**2)+.06*np.exp(-((xx+8+yy*.045)/5)**2)
    paint=np.array(color)[None,None,:]*metal[...,None]+255*clear[...,None]
    # Brighten the outward facing portions without washing away chroma on coloured cars.
    paintim=Image.fromarray(np.uint8(np.clip(paint,0,255))).convert('RGBA')
    if suv:
        outline=[(0,-108),(-19,-108,-37,-107,-43,-99),(-49,-90,-48,-63,-48,-48),
                 (-49,-22,-48,20,-48,55),(-48,76,-48,94,-42,101),(-38,106,-20,107,0,107),
                 (20,107,38,106,42,101),(48,94,48,76,48,55),(48,20,49,-22,48,-48),
                 (48,-63,49,-90,43,-99),(37,-107,19,-108,0,-108)]
    else:
        outline=[(0,-108),(-17,-108,-36,-105,-41,-98),(-47,-91,-47,-66,-47,-51),
                 (-47,-29,-48,8,-47,39),(-47,67,-48,84,-42,98),(-37,106,-15,108,0,108),
                 (15,108,37,106,42,98),(48,84,47,67,47,39),(48,8,47,-29,47,-51),
                 (47,-66,47,-91,41,-98),(36,-105,17,-108,0,-108)]
    for side in (-1,1):
        for wy in (-64,60):
            bbox=_coordinates([(side*46-4,wy-16),(side*46+4,wy+16)])
            draw.rounded_rectangle((*bbox[0],*bbox[1]),radius=4*_UNIT,fill=(32,36,36),outline=(61,64,63),width=2)
    _paint(img,outline,paintim,_tint(color,.39,7),1.3)
    for side in (-1,1):
        def mirror(points):
            return [tuple(val*side if i%2==0 else val for i,val in enumerate(q)) for q in points]
        _stroke(draw,mirror([(43,-89),(47,-65,45,-53,45,-41),(45,70)]),_tint(color,.55),1.1)
        _stroke(draw,mirror([(40,-94),(39,-80,34,-68,33,-58)]),_tint(color,.64),1.0)
        _stroke(draw,mirror([(38,-93),(37,-81,32,-70,31,-63)]),_tint(color,1.06,19),.9)
        _stroke(draw,mirror([(41,73),(40,86,38,92,34,99)]),_tint(color,.65),1)
    # Tinted panoramic window well with distinct front and rear glass and painted pillars.
    glassfront=-64 if suv else -59
    glassback=75 if suv or hatch else 68
    glass=[(-31,glassfront),(-17,glassfront-4,17,glassfront-4,31,glassfront),
           (38,glassfront+4,40,-35,40,-20),(42,6,40,42,37,glassback-10),
           (35,glassback-1,28,glassback+2,21,glassback+3),(-20,glassback+3),
           (-30,glassback+3,-37,glassback-2,-38,glassback-12),(-42,27,-42,-17,-39,-32),
           (-38,glassfront+13,-37,glassfront+3,-31,glassfront)]
    tone=np.clip(.48+(.13*np.cos((xx+yy*.12)/27))+.22*np.exp(-((yy+53)/17)**2)
                 +.24*np.exp(-((xx-yy*.2+19)/9)**2)+.09*np.exp(-((xx+8+yy*.09)/2.8)**2),.0,1.4)
    base=np.array([29,47,57])[None,None,:]*(.70+tone[...,None]) + np.array(color)[None,None,:]*.12
    glassim=Image.fromarray(np.uint8(np.clip(base+tone[...,None]*16,0,255))).convert('RGBA')
    _paint(img,glass,glassim,(52,62,64),1)
    rt=-28 if suv else -22
    rb=48 if suv else (41 if hatch else 29)
    roof=[(-29,rt),(-13,rt-4,11,rt-4,29,rt),(33,rt+3,34,-8,34,5),
          (35,20,34,rb-6,32,rb),(16,rb+4,-16,rb+4,-32,rb),
          (-35,rb-3,-35,10,-34,0),(-34,-10,-33,rt+3,-29,rt)]
    _paint(img,roof,paintim,_tint(color,.66),1.45)
    # Panoramic roofs vary between models, preserving visible painted side rails.
    if suv:
        roofglass=[(-22,-15),(-8,-19,13,-19,23,-15),(23,21),(12,25,-11,25,-23,22),(-22,-15)]
        _paint(img,roofglass,glassim,(51,59,61),1)
        for a in (-37,37):
            _stroke(draw,[(a,-19),(a,52)],(88,94,92),2)
            _stroke(draw,[(a-.6,-17),(a-.6,48)],(171,176,167),.6)
    else:
        _stroke(draw,[(-28,rt+3),(-18,rt+1,11,rt+1,24,rt+2)],_tint(color,1.08,22),1.2)
        _stroke(draw,[(-30,rt+7),(-32,0,-30,18,-30,rb-4)],_tint(color,1.01,16),1)
    # Swept wipers and rear demister lines.
    _stroke(draw,[(-30,glassfront+5),(-9,glassfront+1,12,glassfront,29,glassfront+3)],(49,64,66),1.2)
    for j in (0,3,6):
        y=glassback-8+j
        _stroke(draw,[(-24,y),(0,y+2,16,y+2,25,y)],(100,104,96),.4)
    # Front lamps, bumpers, rear lights, door handles, mirrors with housing.
    for side in (-1,1):
        def mirror(points):
            return [tuple(val*side if i%2==0 else val for i,val in enumerate(q)) for q in points]
        lamp=mirror([(20,-99),(31,-99,39,-97,42,-92),(41,-88),(31,-92,26,-92,21,-94)])
        _paint(img,lamp,(190,204,199),(74,84,83),.8)
        _stroke(draw,mirror([(24,-97),(31,-97,38,-94,41,-92)]),(235,238,215),1.65)
        tail=mirror([(21,100),(28,99,37,97,42,93),(43,87),(35,91,29,92,23,93)])
        _paint(img,tail,(186,53,48) if brake else (117,48,48),(76,54,50),.7)
        _stroke(draw,mirror([(24,98),(31,97,39,94,40,92)]),(244,102,77) if brake else (173,64,55),1.55)
        if signal==('right' if side==1 else 'left'):
            _stroke(draw,mirror([(41,-92),(42,-89)]),(255,205,93),3.7)
            _stroke(draw,mirror([(40,93),(42,91)]),(255,191,71),2.8)
        # Hatchback glass sweeps back earlier than sedan; show beltline and door breaks.
        _stroke(draw,mirror([(41,-25),(43,-9,43,17,42,40)]),_tint(color,1.05,19),1.5)
        for hy in (-6,37):
            _stroke(draw,mirror([(44,hy),(44,hy+6)]),_tint(color,.48),1.7)
        _stroke(draw,mirror([(44,9),(47,11)]),_tint(color,.48),.7)
        mirrorcase=mirror([(42,-41),(46,-43),(51,-42,54,-40,53,-35),(48,-34),(44,-37)])
        _paint(img,mirrorcase,_tint(color,.82,5),_tint(color,.4,6),.8)
    _stroke(draw,[(-16,-103),(-6,-105,8,-105,16,-103)],(67,71,71),1.6)
    _stroke(draw,[(-17,102),(-4,105,4,105,17,102)],_tint(color,.57),1.25)
    # An antenna, trunk lip and subtle bumper corners read at presentation size.
    _stroke(draw,[(-21,83),(-5,85,11,85,21,83)],_tint(color,.67),.8)
    _stroke(draw,[(1,rb-5),(1,rb+1)],_tint(color,.48),1.5)
    return img


@lru_cache(maxsize=192)
def _scaled_sprite(model,color,length,brake,signal):
    texture=_car_texture(model,color,brake,signal)
    size=(round(130*length/218),round(240*length/218))
    return texture.resize(size,SMOOTH)


def place_car(image,x_px,y_px,angle_deg,model,color,*,length=120,brake=False,signal=None):
    """Composite one car with light from the upper left and a ground-fixed shadow."""
    if isinstance(color,str):color=ImageColor.getrgb(color)
    spr=_scaled_sprite(model,tuple(int(c) for c in color),round(length,1),bool(brake),signal)
    car=spr.rotate(-angle_deg,resample=Image.Resampling.BICUBIC,expand=True) if abs(angle_deg)>.05 else spr
    left=round(x_px-car.width/2);top=round(y_px-car.height/2)
    outline=car.getchannel('A')
    # Two layers instead of a painted offset silhouette: soft penumbra and contact shadow.
    pad=max(7,round(length*.06));sw,sh=car.width+2*pad,car.height+2*pad
    alpha=Image.new('L',(sw,sh));alpha.paste(outline,(pad,pad))
    soft=alpha.filter(ImageFilter.GaussianBlur(length*.025)).point(lambda v:v*0.31)
    close=alpha.filter(ImageFilter.GaussianBlur(length*.008)).point(lambda v:v*.52)
    for mask,dx,dy in [(soft,length*.033,length*.046),(close,length*.009,length*.013)]:
        sx=left-pad+round(dx);sy=top-pad+round(dy)
        shadow=Image.new('RGB',mask.size,(34,39,40))
        image.paste(shadow,(sx,sy),mask)
    image.paste(car,(left,top),car)


