"""Render the three 12-second cases for human review. Run from any directory."""
from functools import lru_cache
from math import atan2, degrees
from pathlib import Path

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFont

import scene_art as art


OUT = Path(__file__).resolve().parent
SIZE = (1280, 720)
FPS = 25
LENGTH = 12
GOLD, BLUE, GREEN = (225, 154, 52), (57, 134, 172), (53, 143, 127)
SILVER, BRICK, PLUM = (169, 174, 172), (162, 87, 81), (136, 100, 143)
STORIES = {
    'weave': ('Перестроения в потоке', ('Машины едут в своих рядах', 'Жёлтая машина меняет ряд и опережает синюю', 'Ещё одна смена ряда перед соседней машиной')),
    'hazards': ('Остановка с аварийкой', ('В правом ряду движутся две машины', 'Жёлтая машина замедляется и включает аварийку', 'Синей машине приходится объезжать стоящую')),
    'courtyard': ('Перекрытый выезд из двора', ('Машина во дворе стоит перед свободным выездом', 'Жёлтая машина останавливается поперёк выезда с места', 'Выезд с места закрыт. Проезд вдоль дома стал уже')),
}


@lru_cache
def font(size, bold=False):
    files = ['segoeuib.ttf', 'DejaVuSans-Bold.ttf'] if bold else ['segoeui.ttf', 'DejaVuSans.ttf']
    for name in files:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


def blend(t, start, end):
    u = min(1, max(0, (t-start)/(end-start)))
    return u*u*u*(10 + u*(-15 + 6*u))


def decorate_road(scene):
    img = art._asphalt(*SIZE, 287 if scene == 'weave' else 432)
    d = ImageDraw.Draw(img)
    for y0,y1 in [(-10,175),(519,730)]:
        art._floor(d,(-10,y0,1290,y1),y0+421,(166,163,148))
    art._grass(d,(0,98,1280,146),673)
    art._grass(d,(150,573,545,674),128)
    art._grass(d,(787,575,1220,696),718)
    for x in (350,841,1082):
        art._floor(d,(x,90,x+44,152),x,(175,171,153))
    art._roof(img,[(-10,-16),(430,-16),(430,57),(398,57),(398,79),(-10,79)],23)
    art._roof(img,[(907,-10),(1300,-10),(1300,73),(1054,73),(1054,51),(907,51)],18)
    for yy in (174,517):
        d.rectangle((0,yy-5,1280,yy+4),fill=(153,151,138))
        for x in range(-13,1290,55):
            d.line((x,yy-5,x,yy+4),fill=(104,107,98),width=2)
    mask=Image.new('L',SIZE); painted=ImageDraw.Draw(mask)
    for y in (290,403):
        for x in range(-55,1280,106):
            painted.rectangle((x,y,x+55,y+3),fill=229)
    for y in (183,507):
        painted.line((0,y,1280,y),fill=126,width=2)
    for x in (127,1017):
        for y in (235,347,460):
            painted.polygon([(x-22,y-3),(x+4,y-3),(x+4,y-10),(x+22,y),(x+4,y+10),(x+4,y+3),(x-22,y+3)],fill=196)
    art._street_paint(img,mask,312)
    for x,y,seed in [(54,85,1),(553,92,20),(771,118,17),(1218,111,13),(251,619,15),(514,624,32),(835,618,60),(1194,605,67)]:
        art._canopy(img,x,y,48,seed)
    return art._grain(img,329)


def courtyard_base():
    img=art._asphalt(*SIZE,457)
    d=ImageDraw.Draw(img)
    art._floor(d,(-5,-5,1289,128),781,(175,169,151))
    art._floor(d,(-8,431,1290,739),157,(177,168,151))
    art._roof(img,[(-10,-8),(992,-8),(992,60),(860,60),(860,89),(-10,89)],38)
    for left,right in [(-24,401),(855,1291)]:
        d.rounded_rectangle((left,124,right,296),radius=21,fill=(177,177,154),outline=(196,194,173),width=3)
        art._grass(d,(left+9,133,right-9,278),231+left)
    mask=Image.new('L',SIZE); md=ImageDraw.Draw(mask)
    for x in (434,541,648,755,862):
        md.line((x,141,x,292),fill=236,width=3)
    md.line((434,140,862,140),fill=171,width=3)
    art._street_paint(img,mask,521)
    d.rectangle((0,426,1280,431),fill=(193,187,163))
    for x in range(0,1280,38):
        d.line((x,426,x,431),fill=(113,116,102))
    # The bars and planters frame the entrance; the asphalt gap stays visible.
    for x in (1039,1065):
        d.rectangle((x,109,x+5,283),fill=(66,75,69))
        d.rectangle((x,435,x+5,555),fill=(66,75,69))
    for y in tuple(range(115,279,11))+tuple(range(449,555,11)):
        d.line((1038,y,1070,y),fill=(107,117,105),width=2)
    for x in (1049,1089):
        for y in (291,442):
            d.ellipse((x-6,y-6,x+6,y+6),fill=(122,108,83),outline=(198,181,142),width=2)
    art._grass(d,(140,497,870,647),214)
    for x,y,s in [(57,182,12),(245,198,16),(958,169,42),(1150,221,19),(181,549,24),(452,564,61),(798,544,34)]:
        art._canopy(img,x,y,48,s)
    for x in (325,645,910):
        art._bench(img,x,492)
    return art._grain(img,271)


def moving(img, path, t, color, model='sedan', length=92, brake=False):
    x,y = path(t)
    xa,ya = path(t-.015)
    xb,yb = path(t+.015)
    angle = 90+degrees(atan2(yb-ya,xb-xa)) if abs(xb-xa)+abs(yb-ya)>.0001 else 90
    if -length < x < 1280+length:
        art.place_car(img,x,y,angle,model,color,length=length,brake=brake)


def street_frame(base,t,scene):
    img=base.copy()
    if scene=='weave':
        def path(u):
            return 111+87*u,347+113*blend(u,2.5,4.6)-113*blend(u,6.3,8.5)-112*blend(u,9,11.2)
        for x,y,v,col,typ in [(370,347,40,BLUE,'suv'),(715,347,43,PLUM,'sedan'),(495,460,47,SILVER,'hatch'),(-188,460,46,BRICK,'sedan'),(40,235,63,GREEN,'hatch'),(760,235,46,SILVER,'suv'),(357,235,45,BRICK,'sedan')]:
            moving(img,lambda u:(x+v*u,y),t,col,typ)
        moving(img,path,t,GOLD)
    else:
        # A constant approach speed tapers continuously to zero under braking.
        def yellow(u):
            if u<=3: return 241+78*u,460
            a=min(1,(u-3)/2.5)
            return 475+195*(a-.5*a*a),460
        for x,y,v,col,typ in [(91,235,58,SILVER,'suv'),(660,235,64,BRICK,'sedan'),(240,347,61,GREEN,'hatch'),(785,347,64,PLUM,'sedan')]:
            moving(img,lambda u:(x+u*v,y),t,col,typ)
        def detour(u):
            return -78+74*u,460-113*blend(u,5.6,7.8)+113*blend(u,9.95,12.5)
        moving(img,detour,t,BLUE,'suv')
        moving(img,yellow,t,GOLD,brake=t>3.05)
        if t>5.05 and t%0.84 < .4:
            x,y=yellow(t); d=ImageDraw.Draw(img)
            for dx in (-38,38):
                for dy in (-16,16):
                    d.ellipse((x+dx-3,y+dy-2,x+dx+3,y+dy+2),fill=(255,186,61),outline=(255,222,131))
    return img


def courtyard_frame(base,t):
    img=base.copy()
    for x,model,col in [(487,'hatch',BRICK),(807,'suv',SILVER)]:
        art.place_car(img,x,213,180,model,col,length=105)
    art.place_car(img,602,214+43*blend(t,7.4,9.9),180,'sedan',GREEN,length=103,brake=t>9.4)
    def arrive(u):
        if u<3.3: return 96+111*u,346
        a=min(1,(u-3.3)/2.45)
        return 462.3+271.95*(a-a*a/2),346
    moving(img,arrive,t,GOLD,'suv',length=130,brake=t>3.5)
    return img


def label(img,scene,t):
    d=ImageDraw.Draw(img)
    d.rounded_rectangle((25,23,440,74),10,fill=(26,45,43))
    d.rectangle((41,38,44,59),fill=(247,190,94))
    d.text((55,34),STORIES[scene][0],font=font(24,True),fill=(250,249,242))
    d.rounded_rectangle((1003,23,1255,74),10,fill=(26,45,43))
    d.text((1020,38),'УЧЕБНАЯ СЦЕНА   ·   %02d с' % t,font=font(17,True),fill=(240,239,228))
    caption=STORIES[scene][1][0 if t<4 else 1 if t<9 else 2]
    r=d.textbbox((0,0),caption,font=font(22))
    d.rounded_rectangle((25,644,63+r[2],693),9,fill=(26,45,43))
    d.text((44,652),caption,font=font(22),fill=(249,246,233))


def render(scene):
    base=courtyard_base() if scene=='courtyard' else decorate_road(scene)
    with av.open(str(OUT/(scene+'.mp4')), 'w',options={'movflags':'+faststart'}) as container:
        stream=container.add_stream('libx264',rate=FPS)
        stream.width,stream.height=SIZE
        stream.pix_fmt='yuv420p'
        stream.gop_size=FPS
        stream.codec_context.thread_count=2
        stream.options={'crf':'19','preset':'veryfast'}
        for i in range(FPS*LENGTH):
            t=i/FPS
            frame=courtyard_frame(base,t) if scene=='courtyard' else street_frame(base,t,scene)
            label(frame,scene,t)
            for packet in stream.encode(av.VideoFrame.from_ndarray(np.asarray(frame),format='rgb24')):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    print(scene,flush=True)


if __name__=='__main__':
    for name in STORIES:
        render(name)
