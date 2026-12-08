/* Static-camera teaching prototype; input coordinates are fractions of the frame. */
(function attachJolEngine(root) {
  "use strict";
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const sigmoid = value => 1 / (1 + Math.exp(-clamp(value, -40, 40)));

  function locateCars(image) {
    const {width, height, data} = image;
    const step = Math.max(1, Math.floor(width / 160));
    const cols = Math.ceil(width / step);
    const rows = Math.ceil(height / step);
    const mask = new Uint8Array(cols * rows);
    const hue = new Float32Array(mask.length);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const offset = 4 * (y * step * width + x * step);
        const r = data[offset], g = data[offset + 1], b = data[offset + 2];
        const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
        const chroma = hi - lo;
        if (chroma < 45 || hi < 78) continue;
        const pos = y * cols + x;
        mask[pos] = 1;
        const sector = hi === r ? (g-b)/chroma : hi === g ? 2+(b-r)/chroma : 4+(r-g)/chroma;
        hue[pos] = (sector + 6) % 6;
      }
    }
    const boxes = [];
    const stack = new Int32Array(mask.length);
    function visit(index, size) {
      if (!mask[index]) return size;
      mask[index] = 0;
      stack[size] = index;
      return size + 1;
    }
    for (let index = 0; index < mask.length; index++) {
      if (!mask[index]) continue;
      let size = visit(index, 0), count = 0, red = 0, green = 0, blue = 0;
      let left = cols, right = 0, top = rows, bottom = 0;
      while (size) {
        const pos = stack[--size], x = pos % cols, y = Math.floor(pos / cols);
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        const offset = 4 * (y * step * width + x * step);
        red += data[offset]; green += data[offset + 1]; blue += data[offset + 2];
        count++;
        // Dark windows can separate painted panels of the same vehicle. Bridge
        // short gaps between similar hues without expanding the measured box.
        for (let dy = -3; dy <= 3; dy++) {
          if (y+dy < 0 || y+dy >= rows) continue;
          for (let dx = -3; dx <= 3; dx++) {
            if (dx*dx + dy*dy > 10 || x+dx < 0 || x+dx >= cols) continue;
            const neighbor = (y+dy)*cols + x+dx;
            if (!mask[neighbor]) continue;
            const diff = Math.abs(hue[pos] - hue[neighbor]);
            if (Math.min(diff, 6-diff) < .60) size = visit(neighbor, size);
          }
        }
      }
      const w = (right - left + 1) / cols, h = (bottom - top + 1) / rows;
      if (w < .024 || w > .25 || h < .049 || h > .34 || count < 6) continue;
      boxes.push({x:left / cols, y:top / rows, w, h, cx:(left + right + 1)/(2*cols),
        cy:(top + bottom + 1)/(2*rows), color:[red/count, green/count, blue/count]});
    }
    return boxes;
  }

  function matchTracks(tracks, boxes, time) {
    const pairs = [];
    for (const track of tracks) {
      const dt = time - track.last;
      if (dt > .75) continue;
      for (let i = 0; i < boxes.length; i++) {
        const a = track.box, b = boxes[i];
        const distance = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        const color = Math.hypot(...a.color.map((v,k) => v-b.color[k])) / 440;
        if (distance < .045 + .36 * dt && color < .40) {
          pairs.push({track, i, cost:distance + color * .35});
        }
      }
    }
    const used = new Set(), matched = new Set();
    pairs.sort((a,b) => a.cost-b.cost);
    for (const pair of pairs) {
      if (used.has(pair.i) || matched.has(pair.track)) continue;
      pair.track.box = boxes[pair.i]; pair.track.last = time;
      used.add(pair.i); matched.add(pair.track);
    }
    return used;
  }

  const plainBox = ({x,y,w,h}) => ({x,y,w,h});
  function mark(key,t,label,box) { return {key,t,label,box:plainBox(box)}; }
  function maneuverEvidence(track, visible, divider, time) {
    const b=track.box;
    const state=track.maneuver;
    // Separate the two lane interiors from the divideline's uncertainty band.
    const deadband=.009;
    const left=b.cx<divider-deadband, right=b.cx>divider+deadband;
    if (!state.home && track.first.cx>divider+deadband && right) {
      state.home=mark("home",time,"Движение в своей полосе",b);
      state.homeAhead=new Set();
    }
    if (!state.home || state.returned) return;
    if (!state.enter && !left) {
      // Capture vehicles already ahead before the target leaves its lane.
      for (const other of visible) {
        if (other.id!==track.id && other.box.cx>divider+deadband &&
            other.box.cy < b.cy-.03) state.homeAhead.add(other.id);
      }
      return;
    }
    if (!state.enter && left) {
      state.enter=mark("enter",time,"Выезд на встречную полосу",b);
      state.departY=b.cy;
    }
    if (left) {
      state.maxProgress=Math.max(state.maxProgress,state.departY-b.cy);
      for (const other of visible) {
        if (other.id===track.id) continue;
        const p=other.box;
        if (state.homeAhead.has(other.id) && p.cx>divider+deadband &&
            b.cy < p.cy-.025) {
          state.passed.add(other.id);
          state.pass ||= mark("pass",time,"Опережение автомобиля из очереди",b);
        }
        // A reduction in separation alone doesn't prove braking or interference.
        const approaching=p.cx<divider-deadband && Math.abs(p.cx-b.cx)<.095 &&
          p.cy-other.first.cy>.045 && p.cy<b.cy;
        if (approaching) {
          const gap=Math.max(0,(b.cy-b.h/2)-(p.cy+p.h/2));
          const past=other.history.find(point => point.t >= time-1.21);
          const dt=past ? time-past.t : 0;
          const speed=dt>=.8 ? Math.max(0,(p.cy-past.y)/dt) : null;
          const earlier=state.speeds.get(other.id) || [];
          if (!state.approach || gap < state.approach.gapFractionOfFrame) {
            const reference=earlier.find(s => time-s.t>=1.5);
            state.approach={trackId:other.id,time,gapFractionOfFrame:gap,
              earlierTime:reference?.t??null,earlierSpeed:reference?.speed??null,
              nearTime:time,nearSpeed:speed};
          }
          if (speed!==null && (!earlier.length || time-earlier.at(-1).t>=.6)) {
            earlier.push({t:time,speed});state.speeds.set(other.id,earlier);
          }
        }
      }
    } else if (right) {
      state.aheadAtReturn=[...state.homeAhead].some(id => {
        const other=visible.find(v=>v.id===id);
        return other && state.passed.has(id) && b.cy<other.box.cy-.025;
      });
      state.returned=mark("return",time,"Возвращение в свою полосу",b);
    }
  }

  function features(mode, track, visible, cfg, time) {
    const b=track.box, age=time-track.born;
    if (mode === "parking") {
      const history=track.history.filter(point => point.t >= time-1.21);
      const oldest=history[0] || {t:time,x:b.cx,y:b.cy};
      let displacement=0;
      for (const p of history) {
        displacement=Math.max(displacement, Math.hypot(p.x-oldest.x,p.y-oldest.y));
      }
      const overlap=Math.min(cfg.dividerX-b.x, b.x+b.w-cfg.dividerX)/b.w;
      const p=track.parking;
      p.overlap=Math.max(0,overlap);
      if (overlap<=0) {p.cross=null;p.stop=null;p.stationary=null;p.anchor=null;}
      else {
        p.cross ||= mark("crossing",time,"Кузов пересекает разделитель мест",b);
        // Anchor motion over consecutive frames, avoiding the slow-drift failure
        // of a frame-to-frame test. The interval starts at the first still sample.
        if (!p.anchor || Math.hypot(b.cx-p.anchor.cx,b.cy-p.anchor.cy)>.012) {
          p.anchor={cx:b.cx,cy:b.cy,t:time}; p.stop=null;
        }
        p.stationary=time-p.anchor.t;
        if (p.stationary>=.8 && !p.stop) p.stop=mark("stop",time,"Положение сохраняется",b);
      }
      return [clamp(overlap*2,-1,1),clamp(1-displacement/.055,-1,1),
        clamp(age/1.4,0,1)];
    }
    maneuverEvidence(track,visible,cfg.dividerX,time);
    const m=track.maneuver;
    return [m.home ? 1:0,m.enter ? 1:0,clamp(m.maxProgress/.26,0,1),
      Math.min(m.passed.size,2)/2,m.returned ? 1:0,m.aheadAtReturn ? 1:0];
  }

  function snapshot(mode,track) {
    const m=track.maneuver,p=track.parking;
    return mode==="queue" ? {
      phases:[m.home,m.enter,m.pass,m.returned].filter(Boolean),
      oncomingSeconds:m.enter && m.returned ? m.returned.t-m.enter.t : null,
      passedVehicles:m.passed.size,otherApproach:m.approach??null,
      stationarySeconds:null,lineOverlapFraction:null
    } : {
      phases:[p.cross,p.stop].filter(Boolean),
      oncomingSeconds:null,passedVehicles:null,otherApproach:null,
      stationarySeconds:p.stationary??null,lineOverlapFraction:p.overlap
    };
  }

  function create(mode, calibration = {}) {
    if (!["queue","parking"].includes(mode)) throw new Error("Unknown scene mode");
    const cfg={dividerX:.5,frontY:.48,...calibration};
    let tracks=[], events=[], nextId=1, previous=-1;
    return {push(image,time) {
      if (time<previous) throw new Error("Frames must use increasing timestamps");
      previous=time;
      const boxes=locateCars(image);
      tracks=tracks.filter(t => time-t.last<1.0);
      const used=matchTracks(tracks, boxes, time);
      boxes.forEach((b,i) => {
        if (!used.has(i)) tracks.push({id:nextId++,first:b,box:b,history:[],
          born:time,last:time,since:null,event:null,parking:{},maneuver:{
            passed:new Set(),speeds:new Map(),maxProgress:0}});
      });
      const visible=tracks.filter(t => t.last===time);
      const observations=[];
      for (const track of visible) {
        const b=track.box;
        track.history=track.history.filter(p => p.t>=time-1.5);
        track.history.push({t:time,x:b.cx,y:b.cy});
      }
      for (const track of visible) {
        const b=track.box;
        const f=features(mode,track,visible,cfg,time);
        const model=root.JolWeights?.[mode];
        const score=model ? sigmoid(f.reduce((s,v,i)=>s+v*model.weights[i],model.bias)) : 0;
        const box=plainBox(b);
        observations.push({id:track.id,features:f,box,score});
        if (score < (model?.threshold ?? .5)) {track.since=null; continue;}
        if (track.since===null) track.since=time;
        if (time-track.since < .39) continue;
        if (track.event) {
          if (mode==="parking" && track.parking.stop) {
            track.event.end=time;track.event.evidence=snapshot(mode,track);
          }
          continue;
        }
        const evidence=snapshot(mode,track);
        if (mode==="queue" && (evidence.phases.length!==4 || !track.maneuver.aheadAtReturn)) continue;
        if (mode==="parking" && !track.parking.stop) continue;
        const reason=mode==="queue"
          ? "Автомобиль выехал налево из своей полосы, опередил очередь по встречной и вернулся перед ней."
          : "Неподвижная машина пересекает границу двух размеченных мест.";
        track.event={id:mode+"-"+track.id,trackId:track.id,time,
          start:mode==="queue" ? track.maneuver.enter.t : track.since,
          end:time,type:mode,score,box,reason,evidence};
        events.push(track.event);
      }
      return {boxes:observations.map(o=>({id:o.id,...o.box})),
        events:events.map(e=>({...e,box:{...e.box}})),observations};
    }};
  }
  root.JolEngine={create};
})(globalThis);
