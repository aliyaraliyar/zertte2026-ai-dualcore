"""Check the six compressed MP4 fixtures with the same JS inference used by the UI.

Requires Python 3.10+, av, numpy, and Node.js 18+ on PATH.
"""
from pathlib import Path
import json
import subprocess

import av


ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT, FPS = 640, 360, 5
RUNNER = """
require('./models/weights.js');require('./src/engine.js');
const [mode,w,h,fps]=process.argv.slice(1);
const engine=JolEngine.create(mode),pixels=require('node:fs').readFileSync(0);
const size=w*h*4;
let result;
const appearances = new Map();
let frameCount = 0;
let sawSingleLaneChange = false;
for(let k=0;k*size<pixels.length;k++){
  const data=pixels.subarray(k*size,(k+1)*size);
  result=engine.push({data,width:Number(w),height:Number(h)},k/fps);
  if(mode==='weave') sawSingleLaneChange ||= result.observations.some(o=>o.features[0]===.5);
  for(const box of result.boxes) appearances.set(box.id,(appearances.get(box.id)||0)+1);
  frameCount++;
}
console.log(JSON.stringify({events:result.events,frameCount,sawSingleLaneChange,appearances:Object.fromEntries(appearances)}));
"""


def check(path,desaturate=False):
    mode, label = path.stem.split("-")
    chunks = []
    with av.open(str(path)) as container:
        for frame in container.decode(video=0):
            # Sample by presentation time, just as the browser seeks to i / FPS.
            # A six-frame interval at 30 fps represents the same time as three at 15 fps.
            if frame.time is None or frame.time + 1e-6 < len(chunks) / FPS:
                continue
            rgba = frame.reformat(width=WIDTH,height=HEIGHT,format="rgba").to_ndarray()
            if desaturate:
                rgba = rgba.copy()
                rgba[:,:,:3] = rgba[:,:,:3].mean(axis=2,keepdims=True).astype("uint8")
            chunks.append(rgba.tobytes())
    completed = subprocess.run(
        ["node","-e",RUNNER,mode,str(WIDTH),str(HEIGHT),str(FPS)],
        cwd=ROOT,input=b"".join(chunks),capture_output=True,check=True,
    )
    run = json.loads(completed.stdout)
    events = run["events"]
    result={"file":path.name,"expected":label=="positive","detected":bool(events),
            "candidateTimes":[round(s["time"],2) for s in events],
            "evidence":[s["evidence"] for s in events],
            "framesAnalyzed":run["frameCount"],
            "framesWithCandidateTrack":[run["appearances"][str(s["trackId"])] for s in events]}
    if mode=="weave":
        result["observedLaneChange"]=run["sawSingleLaneChange"]
    return result


if __name__ == "__main__":
    paths=[ROOT/"data"/f"{mode}-{label}.mp4" for mode in ("parking","queue","weave") for label in ("negative","positive")]
    results=[check(path) for path in paths]
    stress=[check(path,True) for path in paths if "positive" in path.stem]
    report={"fixtureResults":results,"monochromeStress":stress}
    if any(len(row["candidateTimes"]) != int(row["expected"]) for row in results):
        raise SystemExit("A normal fixture failed")
    if any(n != row["framesAnalyzed"] for row in results for n in row["framesWithCandidateTrack"]):
        raise SystemExit("A candidate track lost its identity within a demonstration clip")
    for row in results:
        if row["file"]=="queue-positive.mp4":
            proof=row["evidence"][0]
            phases=proof["phases"]
            assert [p["key"] for p in phases]==["home","enter","pass","return","reaction"]
            assert all(a["t"]<=b["t"] for a,b in zip(phases,phases[1:]))
            assert proof["adjacentSeconds"]>0 and proof["passedVehicles"]==2
            assert proof["followingGap"]["gapFractionOfFrame"]>0
            assert proof["followingGap"]["time"]>phases[3]["t"]
            centres=[p["box"]["x"]+p["box"]["w"]/2 for p in phases]
            assert centres[0]<.5 and centres[1]>.5 and centres[2]>.5 and centres[3]<.5
        if row["file"]=="weave-positive.mp4":
            proof=row["evidence"][0]
            assert [p["key"] for p in proof["phases"]]==["home","change","return","reaction","third"]
            assert proof["laneChanges"]==3
            assert proof["phases"][-1]["t"]>row["candidateTimes"][0]
        if row["file"].startswith("weave"):
            assert row["observedLaneChange"], "Control must contain a visible, ordinary lane change"
        if row["expected"] and not row["file"].startswith("parking"):
            neighbor=row["evidence"][0]["neighborReaction"]
            assert neighbor["beforeSpeed"]-neighbor["afterSpeed"]>=.010
            assert neighbor["afterSpeed"]<=neighbor["beforeSpeed"]*.65
        if row["file"]=="parking-positive.mp4":
            proof=row["evidence"][0]
            assert proof["stationarySeconds"]>0 and proof["lineOverlapFraction"]>0
    data_path=ROOT/"data"
    print(json.dumps(report,ensure_ascii=False,indent=2))
    (data_path/"video-check.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    metrics=json.loads((data_path/"metrics.json").read_text(encoding="utf-8"))
    combined={"metrics":metrics,"videoCheck":report}
    (data_path/"evaluation.js").write_text(
        "// Generated by models/check_video.py\nglobalThis.JolEvaluation = "+
        json.dumps(combined,ensure_ascii=False,indent=2)+";\n",encoding="utf-8")
