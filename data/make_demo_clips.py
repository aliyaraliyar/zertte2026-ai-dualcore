"""Render all ten fixed-camera synthetic teaching films. Run from any directory."""

import base64
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory

import av
import numpy as np
from PIL import Image, ImageDraw

from scene_art import make_background, place_car
from make_courtesy_clips import SCENARIOS, render_obstructions


WIDTH, HEIGHT = 1280, 720
FPS = 30
DURATION = {"queue": 16, "parking": 14, "weave": 16}
OUTPUT = Path(__file__).resolve().parent
MODES = ("queue", "parking", "weave")
AMBER = (224, 151, 45)
BLUE = (57, 139, 194)
RED = (194, 69, 71)
TEAL = (39, 160, 130)
VIOLET = (152, 106, 184)


def bounded(value):
    return max(0.0, min(1.0, value))


def smooth_step(value):
    """Position interpolation with zero velocity and acceleration at both joins."""
    u = bounded(value)
    return u ** 3 * (10 + u * (-15 + 6 * u))


def drive_progress(time, duration, acceleration, braking):
    """Distance fraction from cosine acceleration, constant cruise and braking."""
    t = max(0.0, min(time, duration))
    cruise_end = duration - braking
    if t < acceleration:
        distance = 0.5 * (t - acceleration / math.pi * math.sin(math.pi * t / acceleration))
    elif t <= cruise_end:
        distance = t - acceleration / 2
    else:
        dt = t - cruise_end
        distance = cruise_end - acceleration / 2
        distance += 0.5 * (dt + braking / math.pi * math.sin(math.pi * dt / braking))
    return distance / (duration - (acceleration + braking) / 2)


def queue_pose(time, overtake):
    # Distance along the road drives both lane changes. The derivative gives
    # the heading of the car, so it keeps turning in the direction of travel.
    if not overtake:
        return 575, 660 - 55 * smooth_step((time - 11.5) / 4.4), 0.0
    y = 660 - 485 * drive_progress(time - 1.55, 12.45, 1.2, 1.9)
    leaving = bounded((654 - y) / 157)
    returning = bounded((326 - y) / 151)
    x = 575 + 130 * smooth_step(leaving) - 130 * smooth_step(returning)
    dx = (130 / 157 * 30 * (leaving * (1 - leaving)) ** 2
          - 130 / 151 * 30 * (returning * (1 - returning)) ** 2)
    return x, y, math.degrees(math.atan(dx))


def draw_signal(image, left_green):
    draw = ImageDraw.Draw(image)
    # The additional section is beside the lowest lens of the main signal.
    draw.rounded_rectangle((454,126,463,234),radius=3,fill=(83,89,85))
    draw.rounded_rectangle((437,111,480,201),radius=9,fill=(38,44,45),outline=(178,177,162),width=2)
    for y, color in [(129,(91,62,59)),(155,(87,78,58)),(181,(45,75,58))]:
        draw.ellipse((447,y-9,467,y+9),fill=color,outline=(23,30,31),width=2)
    draw.polygon([(457,173),(450,180),(454,180),(454,188),(460,188),(460,180),(464,180)],fill=(96,213,140))
    draw.rounded_rectangle((388,159,439,201),radius=7,fill=(34,42,42),outline=(166,168,153),width=2)
    color=(100,244,161) if left_green else (69,86,75)
    draw.polygon([(396,180),(412,167),(412,174),(430,174),(430,186),(412,186),(412,193)],fill=color)


def first_car(time):
    # The original first driver moves off on green. The yellow sedan takes
    # the newly released gap in front of the blue car.
    distance = 433 * drive_progress(time-9.45, 6.5, 1.25, .5)
    if distance <= 51:
        return 575, 166-distance, 0
    radius = 70
    arc = math.pi*radius/2
    if distance <= 51+arc:
        phi = (distance-51)/radius
        return 575-radius*(1-math.cos(phi)), 115-radius*math.sin(phi), -math.degrees(phi)
    return 505-(distance-51-arc), 45, -90


def queue_frame(background, time, overtake):
    image = background.copy()
    green_at = 9.2
    draw_signal(image, time >= green_at)
    front_x, front_y, front_heading = first_car(time)
    place_car(image, front_x, front_y, front_heading, "sedan", (125,133,137), length=104, brake=time<9.45)
    lead_y = 350 - (47 if overtake else 137) * smooth_step((time-green_at-.35) / (3.2 if overtake else 6.3))
    rear_y = 488 - (39 if overtake else 93) * smooth_step((time-green_at-1.1) / (4.0 if overtake else 6.0))
    place_car(image, 575, lead_y, 0, "suv", BLUE, length=109,
              brake=time < green_at+.35 or (overtake and time > 11.6))
    place_car(image, 575, rear_y, 0, "hatch", RED, length=103,
              brake=time < green_at+1.1 or (overtake and time > 12.9))
    place_car(image, 705, 169 - 71*time, 0, "sedan", VIOLET, length=107)
    x, y, heading = queue_pose(time, overtake)
    signal = None
    if overtake and int(time * 2.5) % 2 == 0:
        if 1.15 < time < 6.6:
            signal = "right"
        elif 8.1 < time < 13.3:
            signal = "left"
    braking = (time < 1.65 or time > 12.8) if overtake else (time < 5.0 or time > 8.9)
    place_car(image, x, y, heading, "sedan", AMBER, length=106, brake=braking, signal=signal)
    return image


def parking_pose(time, straddle):
    # Straight aisle, a constant-radius quarter circle, then a short final
    # alignment. These segments share the same tangent at each transition.
    final_x = 640 if straddle else 582.5
    lateral_drift = 7 if straddle else 0
    radius = 170
    aisle_y = 524
    entry_x = final_x - lateral_drift + radius
    straight = 1142 - entry_x
    bend = radius * math.pi / 2
    final_leg = aisle_y - radius - 236
    s = (straight + bend + final_leg) * drive_progress(time, 7.25, 1.0, 1.8)
    if s <= straight:
        return 1142 - s, aisle_y, -90.0
    if s < straight + bend:
        angle = (s - straight) / radius
        return (entry_x - radius * math.sin(angle), aisle_y - radius * (1 - math.cos(angle)),
                math.degrees(angle) - 90)
    forward = s - straight - bend
    fraction = bounded(forward / final_leg)
    return (final_x - lateral_drift + lateral_drift * fraction ** 2,
            aisle_y - radius - forward,
            math.degrees(math.atan(2 * lateral_drift * fraction / final_leg)))


def parking_frame(background, time, straddle):
    image = background.copy()
    x, y, heading = parking_pose(time, straddle)
    signal = "right" if 1.6 < time < 6.0 and int(time * 2.5) % 2 == 0 else None
    place_car(image, x, y, heading, "hatch", TEAL, length=145,
              brake=5.65 < time < 8.05, signal=signal)
    # A second driver approaches the adjacent bay on the right of the divider.
    # With a clear bay the grey car completes its turn; otherwise it waits in
    # the aisle after beginning the turn. Its movement is a visual comparison.
    radius=150
    straight=461
    arc=radius*math.pi/2
    distance=(straight+120 if straddle else straight+arc+146)*drive_progress(
        time-3.45,6.9 if straddle else 10.0,1.3,1.65)
    if distance<straight:
        nx,ny,nheading=1310-distance,531,-90
    elif distance<straight+arc:
        phi=(distance-straight)/radius
        nx,ny,nheading=849-radius*math.sin(phi),531-radius*(1-math.cos(phi)),math.degrees(phi)-90
    else:
        nx,ny,nheading=699,381-(distance-straight-arc),0
    place_car(image,nx,ny,nheading,"sedan",(144,150,148),length=133,
              brake=(time>9.3 if straddle else time>12.4))
    return image


def speed_change_distance(time, initial, final, start, duration):
    """Travel distance for a smooth velocity change, continuous at both ends."""
    dt = max(0, time-start)
    u = bounded(dt/duration)
    integrated = duration*(u**3 - .5*u**4) + max(0,dt-duration)
    return initial*time+(final-initial)*integrated


def weave_frame(background, time, cuts_in):
    image = background.copy()
    # Both lanes travel to the right. The blue car supplies an independently
    # moving reference with a speed change only in the interference case.
    blue_x = 275 + speed_change_distance(time,44,11 if cuts_in else 44,10.1,1.25)
    place_car(image,blue_x,430,90,"suv",BLUE,length=102,brake=cuts_in and 10.25<time<12.7)
    place_car(image,651+40*time,430,90,"hatch",RED,length=99)
    place_car(image,521+55*time,286,90,"sedan",VIOLET,length=101)
    place_car(image,-135+46*time,286,90,"hatch",TEAL,length=98)
    def pose(t):
        if cuts_in:
            y=(430-144*smooth_step((t-2.0)/3.25)+144*smooth_step((t-8.8)/3.3)
               -144*smooth_step((t-12.7)/3.05))
            x=100+speed_change_distance(t,72,47,11.5,1.45)
        else:
            # A single lane change into a gap; neighbours keep their pace.
            y=430-144*smooth_step((t-4.25)/3.9)
            x=100+55*t
        return x,y
    x,y=pose(time)
    xa,ya=pose(time-.01); xb,yb=pose(time+.01)
    heading=90+math.degrees(math.atan2(yb-ya,xb-xa))
    signal=None
    if int(time*2.5)%2==0:
        if (cuts_in and (1.4<time<5.25 or 12.3<time<15.75)) or (not cuts_in and 3.6<time<8.15): signal="left"
        if cuts_in and 8.2<time<12.1: signal="right"
    place_car(image,x,y,heading,"sedan",AMBER,length=99,signal=signal)
    return image


def background_for(mode):
    image = make_background(mode).copy()
    if mode == "parking":
        place_car(image, 467.5, 235, 1, "sedan", (106, 120, 135), length=148)
        place_car(image, 812.5, 232, 179, "suv", (151, 145, 131), length=151)
    return image


def generate(mode, positive, background, folder):
    name = f"{mode}-{'positive' if positive else 'negative'}.mp4"
    target = folder / name
    make_frame = {"queue":queue_frame,"parking":parking_frame,"weave":weave_frame}[mode]
    with av.open(str(target), mode="w", options={"movflags": "+faststart"}) as container:
        stream = container.add_stream("libx264", rate=FPS)
        stream.width, stream.height, stream.pix_fmt = WIDTH, HEIGHT, "yuv420p"
        stream.gop_size = FPS * (2 if mode == "queue" else 1)
        stream.options = {"crf": "17", "preset": "medium"}
        for number in range(FPS * DURATION[mode]):
            pixels = make_frame(background, number / FPS, positive)
            frame = av.VideoFrame.from_ndarray(np.asarray(pixels, dtype=np.uint8), format="rgb24")
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    return target


def preview_card(directory, mode, seconds):
    """Use the encoded examples for the thumbnails shown in the scene library."""
    source = directory / f"{mode}-positive.mp4"
    output = directory / f"{mode}-preview.jpg"
    with av.open(str(source)) as container:
        stream = container.streams.video[0]
        container.seek(int(seconds / stream.time_base), stream=stream)
        frame = next(frame for frame in container.decode(stream) if float(frame.time) >= seconds)
        crop = {"queue":(224,62,1056,530),"parking":(224,55,1056,523),
                "weave":(270,108,1230,648),"hazards":(220,130,1084,616),
                "courtyard":(270,18,1134,504)}[mode]
        image = frame.to_image().crop(crop).resize((560, 315), Image.Resampling.LANCZOS)
        image.save(output, quality=92, optimize=True)
    return output


def bundle_clips(directory=OUTPUT):
    """Embed original MP4 bytes so double-click launch also supports pixel analysis."""
    clips = {}
    for mode in (*MODES,*SCENARIOS):
        for kind in ("positive", "negative"):
            key = f"{mode}-{kind}"
            clips[key] = base64.b64encode((directory / f"{key}.mp4").read_bytes()).decode("ascii")
    script = "// Generated by make_demo_clips.py from the adjacent MP4 files.\n"
    script += "window.JolOfflineClips = " + json.dumps(clips, separators=(",", ":")) + ";\n"
    (directory / "offline-clips.js").write_text(script, encoding="utf-8")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="jol-render-", dir=OUTPUT) as staging:
        folder = Path(staging)
        paths = []
        for mode in MODES:
            background = background_for(mode)
            for positive in (True, False):
                path = generate(mode, positive, background, folder)
                print(path.name, path.stat().st_size, flush=True)
                paths.append(path)
            paths.append(preview_card(folder, mode, {"queue":8.9,"parking":11.8,"weave":10.5}[mode]))
        paths.extend(render_obstructions(folder))
        bundle_clips(folder)
        for path in [*paths, folder / "offline-clips.js"]:
            path.replace(OUTPUT / path.name)
