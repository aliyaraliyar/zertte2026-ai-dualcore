"""Render JOL's four fixed-camera, synthetic teaching films. Run from any directory."""

import base64
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory

import av
import numpy as np
from PIL import Image

from scene_art import make_background, place_car


WIDTH, HEIGHT = 1280, 720
FPS = 30
DURATION = {"queue": 16, "parking": 10}
OUTPUT = Path(__file__).resolve().parent
MODES = ("queue", "parking")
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
        return 705, 662 - 12 * smooth_step((time - 5.0) / 3.9), 0.0
    y = 662 - 563 * drive_progress(time - 1.85, 12.65, 1.3, 1.95)
    leaving = bounded((651 - y) / 193)
    returning = bounded((320 - y) / 199)
    x = 705 - 130 * smooth_step(leaving) + 130 * smooth_step(returning)
    dx = (-130 / 193 * 30 * (leaving * (1 - leaving)) ** 2
          + 130 / 199 * 30 * (returning * (1 - returning)) ** 2)
    return x, y, math.degrees(math.atan(dx))


def ramp_distance(time, start, duration):
    """Distance contributed by a smooth transition to one extra pixel/second."""
    elapsed = time - start
    u = bounded(elapsed / duration)
    return duration * (u ** 6 - 3 * u ** 5 + 2.5 * u ** 4) + max(0.0, elapsed - duration)


def oncoming_y(time, overtake):
    # The approaching driver eases off while the amber sedan is on this lane.
    y = -28 + 9 * time + 15 * ramp_distance(time, 1.9, 2.5)
    if overtake:
        y -= 18 * ramp_distance(time, 6.75, 2.25)
        y += 71 * ramp_distance(time, 11.9, 3.2)
    else:
        y += 24 * ramp_distance(time, 6.75, 3.2)
    return y


def queue_frame(background, time, overtake):
    image = background.copy()
    lead_y = 354 - 13 * smooth_step((time - 2.9) / 3.4) - 8 * smooth_step((time - 12.9) / 2.7)
    rear_y = 481 - 10 * smooth_step((time - 3.7) / 3.1) - 7 * smooth_step((time - 13.25) / 2.6)
    place_car(image, 705, lead_y, 0, "suv", BLUE, length=109,
              brake=time < 2.9 or 6.3 < time < 12.9 or time > 15.4)
    place_car(image, 705, rear_y, 0, "hatch", RED, length=103,
              brake=time < 3.7 or 6.8 < time < 13.25 or time > 15.45)
    place_car(image, 575, oncoming_y(time, overtake), 180, "sedan", VIOLET,
              length=107, brake=overtake and 7.3 < time < 11.9)
    x, y, heading = queue_pose(time, overtake)
    signal = None
    if overtake and int(time * 2.5) % 2 == 0:
        if 1.15 < time < 6.6:
            signal = "left"
        elif 8.1 < time < 13.3:
            signal = "right"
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
    make_frame = queue_frame if mode == "queue" else parking_frame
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
        crop = (224, 62, 1056, 530) if mode == "queue" else (224, 55, 1056, 523)
        image = frame.to_image().crop(crop).resize((560, 315), Image.Resampling.LANCZOS)
        image.save(output, quality=92, optimize=True)
    return output


def bundle_clips(directory=OUTPUT):
    """Embed original MP4 bytes so double-click launch also supports pixel analysis."""
    clips = {}
    for mode in MODES:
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
            paths.append(preview_card(folder, mode, 8.9 if mode == "queue" else 9.0))
        bundle_clips(folder)
        for path in [*paths, folder / "offline-clips.js"]:
            path.replace(OUTPUT / path.name)
