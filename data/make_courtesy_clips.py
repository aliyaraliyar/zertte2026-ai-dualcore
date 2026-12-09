"""Render the two 12-second comparisons for human review. Run from any directory."""
from functools import lru_cache
from math import atan2, degrees, sin, cos, pi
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
    'hazards': ('Остановка с аварийкой', 'Следите за синей машиной',
                'Объезд', 'Свободная полоса',
                ('Едет за жёлтой', 'Уходит влево', 'Возвращается вправо'),
                ('Едет за жёлтой', 'Сохраняет свой ряд', 'Продолжает прямо')),
    'courtyard': ('Место у выезда', 'Следите за зелёной машиной',
                  'Выезд перекрыт', 'Выезд свободен',
                  ('Стоит на месте', 'Ждёт у края места', 'Всё ещё во дворе'),
                  ('Стоит на месте', 'Начинает выезжать', 'Покидает место')),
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


def decorate_road():
    img = art._asphalt(*SIZE, 432)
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


def trail(img, path, t, col):
    points=[path(float(sec)) for sec in np.arange(max(0,t-4),t+.01,.12)]
    if len(points)>1:
        d=ImageDraw.Draw(img)
        d.line(points,fill=(51,66,60),width=5)
        d.line(points,fill=col,width=3)


def street_frame(base,t,obstructed):
    img=base.copy()
    def yellow(u):
        if u<=3 or not obstructed:
            return 241+78*u,460
        a=min(1,(u-3)/2.5)
        return 475+195*(a-.5*a*a),460
    def blue(u):
        if not obstructed:
            return -38+74*u,460
        return (-38+74*u-52*blend(u,4.2,9.0),
                460-113*blend(u,5.6,7.8)+113*blend(u,9.95,12.2))
    trail(img,blue,t,(155,217,241))
    for x,y,v,col,typ in [(91,235,58,SILVER,'suv'),(660,235,64,BRICK,'sedan'),(240,347,61,GREEN,'hatch'),(785,347,64,PLUM,'sedan')]:
        moving(img,lambda u:(x+u*v,y),t,col,typ)
    moving(img,blue,t,BLUE,'suv',brake=obstructed and 4.5<t<6.2)
    moving(img,yellow,t,GOLD,brake=obstructed and t>3.05)
    if obstructed and t>5.05 and t%0.84 < .4:
        x,y=yellow(t); d=ImageDraw.Draw(img)
        for dx in (-38,38):
            for dy in (-16,16):
                d.ellipse((x+dx-3,y+dy-2,x+dx+3,y+dy+2),fill=(255,186,61),outline=(255,222,131))
    return img


def courtyard_frame(base,t,obstructed):
    img=base.copy()
    for x,model,col in [(487,'hatch',BRICK),(807,'suv',SILVER)]:
        art.place_car(img,x,213,180,model,col,length=105)
    def resident(u):
        if obstructed:
            return 602,214+43*blend(u,6.4,9.1)
        # Pull out nose first, turn down the driveway, and head towards its gate.
        dt=max(0,u-6.4)
        dist=35*dt*dt if dt<=1 else 35+70*(dt-1)
        if dist<72:
            return 602,214+dist
        turn=min(pi/2,(dist-72)/66)
        return (602+66*(1-cos(turn))+max(0,dist-72-66*pi/2),
                286+66*sin(turn))
    trail(img,resident,t,(144,227,194))
    dx,dy=resident(t+.01)[0]-resident(t-.01)[0],resident(t+.01)[1]-resident(t-.01)[1]
    angle=180 if abs(dx)+abs(dy)<.0001 else 90+degrees(atan2(dy,dx))
    art.place_car(img,*resident(t),angle,'sedan',GREEN,length=103,brake=obstructed and t>8.5)
    def arrive(u):
        if u<3.3 or not obstructed: return 96+111*u,346
        a=min(1,(u-3.3)/2.45)
        return 462.3+271.95*(a-a*a/2),346
    moving(img,arrive,t,GOLD,'suv',length=130,brake=obstructed and t>3.5)
    return img


def comparison(base,scene,t):
    title,watch,top,bottom,top_notes,bottom_notes=STORIES[scene]
    img=Image.new('RGB',SIZE,(245,244,236))
    d=ImageDraw.Draw(img)
    ink=(26,47,42); green=(32,104,82)
    d.text((28,13),title,font=font(32,True),fill=ink)
    d.text((1250,25),watch,font=font(24),fill=green,anchor='rt')
    idx=0 if t<4 else 1 if t<9 else 2
    for y,is_blocked,tag,detail in [(72,True,top,top_notes),(375,False,bottom,bottom_notes)]:
        frame=(courtyard_frame if scene=='courtyard' else street_frame)(base,t,is_blocked)
        crop=(0,122,1200,432) if scene=='courtyard' else (0,207,1200,517)
        content=frame.crop(crop).resize((960,248),Image.Resampling.LANCZOS)
        img.paste(content,(28,y+9))
        panel_x=1009
        d.line((panel_x,y+18,panel_x+46,y+18),fill=(176,104,54) if is_blocked else green,width=4)
        d.text((panel_x,y+35),tag,font=font(22,True),fill=ink)
        d.text((panel_x,y+97),detail[idx],font=font(19),fill=ink)
        d.text((panel_x,y+165),'%.1f с' % t,font=font(21),fill=green)
    d.line((28,353,1251,353),fill=(182,191,178),width=1)
    d.text((28,665),'Две учебные записи с одинаковым началом',font=font(21),fill=ink)
    d.line((553,682,1250,682),fill=(190,198,185),width=3)
    d.line((553,682,553+int(697*t/LENGTH),682),fill=green,width=4)
    return img


def render(scene):
    base=courtyard_base() if scene=='courtyard' else decorate_road()
    with av.open(str(OUT/(scene+'.mp4')), 'w',options={'movflags':'+faststart'}) as container:
        stream=container.add_stream('libx264',rate=FPS)
        stream.width,stream.height=SIZE
        stream.pix_fmt='yuv420p'
        stream.gop_size=FPS
        stream.codec_context.thread_count=2
        stream.options={'crf':'19','preset':'veryfast'}
        for i in range(FPS*LENGTH):
            t=i/FPS
            frame=comparison(base,scene,t)
            for packet in stream.encode(av.VideoFrame.from_ndarray(np.asarray(frame),format='rgb24')):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    print(scene,flush=True)


if __name__=='__main__':
    for name in STORIES:
        render(name)
