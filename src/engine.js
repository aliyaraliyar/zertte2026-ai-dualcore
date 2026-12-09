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
  function forwardSpeed(track, axis, from, to) {
    const points=track.history.filter(p=>p.t>=from-.015 && p.t<=to+.015);
    if (points.length<3 || points.at(-1).t-points[0].t<.55) return null;
    // Slope across several samples reduces single-frame box jitter.
    const meanT=points.reduce((v,p)=>v+p.t,0)/points.length;
    const meanP=points.reduce((v,p)=>v+p[axis],0)/points.length;
    let cross=0,variance=0;
    for (const p of points) {
      cross+=(p.t-meanT)*(p[axis]-meanP);
      variance+=(p.t-meanT)**2;
    }
    return Math.max(0,(axis==="x"?1:-1)*cross/variance);
  }

  function watchFollower(state, subject, follower, time, axis) {
    if (!follower) return;
    const b=subject.box, n=follower.box;
    const gap=axis==="x" ? b.x-(n.x+n.w) : n.y-(b.y+b.h);
    const length=axis==="x" ? b.w : b.h;
    if (gap>length*1.1 || gap < -length*.65) return;
    const before=forwardSpeed(follower,axis,time-2.0,time-.4);
    if (before===null || before<.009) return;
    state.watch={id:follower.id,axis,time,before,gap:Math.max(0,gap),length};
  }

  function checkFollower(state, subject, visible, time, label) {
    const watch=state.watch;
    if (!watch || state.reaction || time-watch.time<.79 || time-watch.time>3.05) return;
    const following=visible.find(t=>t.id===watch.id);
    if (!following) return;
    const aligned=watch.axis==="x" ? Math.abs(following.box.cy-subject.box.cy)<.11 :
      Math.abs(following.box.cx-subject.box.cx)<.10;
    const after=forwardSpeed(following,watch.axis,time-1.05,time);
    if (!aligned || after===null || after>watch.before*.65 || watch.before-after<.010) {
      watch.slowSince=null;
      return;
    }
    watch.slowSince??=time;
    if (time-watch.slowSince<.39) return;
    state.reaction=mark("reaction",time,label,following.box);
    state.neighborReaction={trackId:following.id,time,beforeSpeed:watch.before,afterSpeed:after,
      gapFractionOfFrame:watch.gap,axis:watch.axis,box:plainBox(following.box)};
  }

  function weaveEvidence(track,visible,divider,time) {
    const b=track.box,s=track.weave;
    const side=b.cy>divider+.018 ? 1 : b.cy<divider-.018 ? -1 : 0;
    if (!s.home && side) {
      s.initial=side; s.side=side;
      s.home=mark("home",time,"Движение в исходной полосе",b);
    }
    if (!s.home) return;
    if (side && side!==s.side) {
      s.side=side; s.changes++;
      if (!s.change) s.change=mark("change",time,"Первое перестроение",b);
      else if (!s.returned && side===s.initial) {
        s.returned=mark("return",time,"Возврат перед соседней машиной",b);
        const behind=visible.filter(t=>t.id!==track.id && t.box.cx<b.cx &&
          side*(t.box.cy-divider)>.018).sort((a,c)=>c.box.cx-a.box.cx)[0];
        watchFollower(s,track,behind,time,"x");
      }
      else if (s.reaction && !s.later) s.later=mark("third",time,"Ещё одно перестроение",b);
    }
    if (s.returned) checkFollower(s,track,visible,time,"Машина сзади замедляется");
  }

  function reactionFeatures(state) {
    const watch=state.watch, response=state.neighborReaction;
    return [watch ? clamp(1-watch.gap/(1.1*watch.length),0,1) : 0,
      response ? clamp(1-response.afterSpeed/response.beforeSpeed,0,1) : 0];
  }
  function maneuverEvidence(track, visible, divider, time) {
    const b=track.box;
    const state=track.maneuver;
    // Separate the two lane interiors from the divideline's uncertainty band.
    const deadband=.009;
    const inQueue=b.cx<divider-deadband, alongside=b.cx>divider+deadband;
    if (!state.home && track.first.cx<divider-deadband && inQueue) {
      state.home=mark("home",time,"Движение в очереди",b);
      state.homeAhead=new Set();
    }
    if (!state.home) return;
    if (state.returned) {
      checkFollower(state,track,visible,time,"Машина в очереди замедляется");
      // A rotated box may overlap the next car longitudinally while the
      // vehicle is still straddling both lanes. Measure after it is inside.
      if (state.followingId && !state.followingGap && b.x+b.w<divider-deadband) {
        const following=visible.find(other=>other.id===state.followingId);
        if (following && following.box.x+following.box.w<divider) {
          const gap=following.box.y-(b.y+b.h);
          if (gap>.005) state.followingGap={trackId:following.id,time,gapFractionOfFrame:gap,box:plainBox(following.box)};
        }
      }
      return;
    }
    if (!state.enter && !alongside) {
      // Capture vehicles already ahead before the target leaves its lane.
      for (const other of visible) {
        if (other.id!==track.id && other.box.cx<divider-deadband &&
            other.box.cy < b.cy-.03) state.homeAhead.add(other.id);
      }
      return;
    }
    if (!state.enter && alongside) {
      state.enter=mark("enter",time,"Выезд в соседнюю правую полосу",b);
      state.departY=b.cy;
    }
    if (alongside) {
      state.maxProgress=Math.max(state.maxProgress,state.departY-b.cy);
      for (const other of visible) {
        if (other.id===track.id) continue;
        const p=other.box;
        if (state.homeAhead.has(other.id) && p.cx<divider-deadband &&
            b.cy < p.cy-.025) {
          state.passed.add(other.id);
          state.pass ||= mark("pass",time,"Опережение автомобиля из очереди",b);
        }
      }
    } else if (inQueue) {
      const following=visible.filter(other => state.passed.has(other.id) &&
        other.box.cx<divider-deadband && b.cy<other.box.cy-.025)
        .sort((a,c)=>a.box.cy-c.box.cy)[0];
      state.aheadAtReturn=!!following;
      state.followingId=following?.id;
      watchFollower(state,track,following,time,"y");
      state.returned=mark("return",time,"Возвращение в очередь впереди",b);
    }
  }

  function features(mode, track, visible, cfg, time) {
    const b=track.box, age=time-track.born;
    if (mode==="weave") {
      weaveEvidence(track,visible,cfg.dividerY,time);
      const s=track.weave;
      return [Math.min(s.changes,2)/2,s.returned?1:0,
        clamp((b.cx-track.first.cx)/.24,0,1),...reactionFeatures(s)];
    }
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
      Math.min(m.passed.size,2)/2,m.returned ? 1:0,m.aheadAtReturn ? 1:0,...reactionFeatures(m)];
  }

  function snapshot(mode,track) {
    const m=track.maneuver,p=track.parking;
    if (mode==="weave") {
      const s=track.weave;
      return {phases:[s.home,s.change,s.returned,s.reaction,s.later].filter(Boolean),laneChanges:s.changes,
        neighborReaction:s.neighborReaction??null};
    }
    return mode==="queue" ? {
      phases:[m.home,m.enter,m.pass,m.returned,m.reaction].filter(Boolean),
      adjacentSeconds:m.enter && m.returned ? m.returned.t-m.enter.t : null,
      passedVehicles:m.passed.size,followingGap:m.followingGap??null,neighborReaction:m.neighborReaction??null,
      stationarySeconds:null,lineOverlapFraction:null
    } : {
      phases:[p.cross,p.stop].filter(Boolean),
      adjacentSeconds:null,passedVehicles:null,followingGap:null,
      stationarySeconds:p.stationary??null,lineOverlapFraction:p.overlap
    };
  }

  function heldPosition(state,box,time,tolerance) {
    if (!state.anchor || Math.hypot(box.cx-state.anchor.x,box.cy-state.anchor.y)>tolerance) {
      state.anchor={x:box.cx,y:box.cy,t:time};
    }
    return time-state.anchor.t;
  }

  function detourEvidence(blocker,neighbor,pair,time) {
    const b=blocker.box,n=neighbor.box;
    const dx=n.cx-b.cx, shift=pair.y-n.cy;
    if (!pair.detour && shift>.07 && dx>-.28 && dx<.025) {
      pair.detour=mark("detour",time,"Следующая машина сменила ряд",n);
    }
    if (!pair.detour) return null;
    pair.shift=Math.max(pair.shift,shift);
    if (n.x < b.x+b.w-.006 || shift<.065) return null;
    return {phases:[pair.detour,mark("pass",time,"Сосед объехал стоящую машину",n)],
      lateralShiftFraction:pair.shift};
  }

  function exitEvidence(blocker,neighbor,pair,time) {
    const b=blocker.box,n=neighbor.box;
    const displacement=n.cy-pair.y;
    const aligned=Math.abs(n.cx-b.cx)<b.w*.52 && Math.abs(n.cx-pair.x)<.035;
    if (!aligned || n.cy>b.cy) return null;
    if (!pair.attempt && displacement>.022) {
      pair.attempt=mark("attempt",time,"Сосед начал выезжать",n);
    }
    if (!pair.attempt) return null;
    const still=heldPosition(pair,n,time,.0065);
    const gap=b.y-(n.y+n.h);
    if (still<.95 || displacement<.031 || gap<-.01 || gap>.09) return null;
    return {phases:[pair.attempt,mark("wait",time,"Сосед остановился перед препятствием",n)],
      residentTravelFraction:displacement,exitGapFraction:Math.max(0,gap)};
  }

  function obstructionEvent(mode,track,visible,time) {
    const b=track.box,road=mode==="hazards";
    const onApproach=road ? b.cy>.56 && b.cy<.7 : b.cy>.41 && b.cy<.56;
    // An already parked object and an object passing through never establish
    // an obstruction on their own. Confirm an arrival and a stationary interval.
    if (!onApproach || b.cx-track.first.cx<.08) return null;
    const s=track.obstruction;
    const still=heldPosition(s,b,time,.0065);
    if (still<.85) {s.stopped=null;s.pairs.clear();return null;}
    s.stopped ||= mark(road?"stop":"block",time,road?"Машина остановилась в ряду":
      "Машина остановилась перед выездом",b);
    for (const neighbor of visible) {
      if (neighbor===track) continue;
      const n=neighbor.box;
      let pair=s.pairs.get(neighbor.id);
      if (!pair) {
        const first=neighbor.first;
        const eligible=road
          ? n.cx<b.cx && n.cx>b.cx-.42 && Math.abs(first.cy-b.cy)<.055 && Math.abs(n.cy-b.cy)<.06
          : n.cy<b.cy-.11 && n.cy>b.cy-.27 && Math.abs(n.cx-b.cx)<b.w*.52 &&
            Math.abs(first.cy-n.cy)<.013 && neighbor.born<time-.6;
        if (!eligible) continue;
        pair={x:n.cx,y:road?first.cy:n.cy,shift:0};
        s.pairs.set(neighbor.id,pair);
      }
      const result=road?detourEvidence(track,neighbor,pair,time):exitEvidence(track,neighbor,pair,time);
      if (!result) continue;
      const evidence={...result,phases:[s.stopped,...result.phases],method:"trajectory-rule",
        neighborTrackId:neighbor.id,stationarySeconds:still};
      return {id:mode+"-"+track.id,trackId:track.id,time,start:s.stopped.t,end:time,type:mode,
        score:null,box:plainBox(b),evidence,reason:road
          ?"Машина остановилась в ряду. Следовавший за ней автомобиль перешёл в соседнюю полосу и проехал мимо."
          :"Машина остановилась поперёк пути выезда. Другая машина начала выезжать и остановилась перед ней."};
    }
    return null;
  }

  function create(mode, calibration = {}) {
    const rule=mode==="hazards" || mode==="courtyard";
    if (!rule && !["queue","parking","weave"].includes(mode)) throw new Error("Unknown scene mode");
    const cfg={dividerX:.5,dividerY:.5,frontY:.48,...calibration};
    let tracks=[], events=[], nextId=1, previous=-1;
    return {push(image,time) {
      if (time<previous) throw new Error("Frames must use increasing timestamps");
      previous=time;
      const boxes=locateCars(image);
      tracks=tracks.filter(t => time-t.last<1.0);
      const used=matchTracks(tracks, boxes, time);
      boxes.forEach((b,i) => {
        if (!used.has(i)) tracks.push({id:nextId++,first:b,box:b,history:[],
          born:time,last:time,since:null,event:null,parking:{},weave:{changes:0},
          obstruction:rule?{pairs:new Map()}:null,maneuver:{
            passed:new Set(),maxProgress:0}});
      });
      const visible=tracks.filter(t => t.last===time);
      const observations=[];
      for (const track of visible) {
        const b=track.box;
        track.history=track.history.filter(p => p.t>=time-2.25);
        track.history.push({t:time,x:b.cx,y:b.cy});
      }
      for (const track of visible) {
        const b=track.box;
        if (rule) {
          observations.push({id:track.id,features:[],score:null,box:plainBox(b)});
          if (!track.event) {
            track.event=obstructionEvent(mode,track,visible,time);
            if (track.event) events.push(track.event);
          }
          continue;
        }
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
          if (mode==="queue" && track.maneuver.followingGap && !track.event.evidence.followingGap) {
            track.event.evidence=snapshot(mode,track);
          }
          if (mode==="weave" && track.weave.changes>track.event.evidence.laneChanges) {
            track.event.end=time;track.event.evidence=snapshot(mode,track);
          }
          continue;
        }
        const evidence=snapshot(mode,track);
        if (mode==="queue" && (evidence.phases.length!==5 || !track.maneuver.aheadAtReturn)) continue;
        if (mode==="weave" && (!track.weave.returned || !evidence.neighborReaction)) continue;
        if (mode==="parking" && !track.parking.stop) continue;
        const reason={queue:"Машина объехала очередь на левый поворот, вернулась перед ожидающими, и следующий водитель замедлился.",
          weave:"После двух перестроений машина вернулась в ряд перед соседом. На следующих кадрах скорость соседа снизилась.",
          parking:"Неподвижная машина пересекает границу двух размеченных мест."}[mode];
        track.event={id:mode+"-"+track.id,trackId:track.id,time,
          start:mode==="queue" ? track.maneuver.enter.t : mode==="weave" ? track.weave.change.t : track.since,
          end:time,type:mode,score,box,reason,evidence};
        events.push(track.event);
      }
      return {boxes:observations.map(o=>({id:o.id,...o.box})),
        events:events.map(e=>({...e,box:{...e.box}})),observations};
    }};
  }
  root.JolEngine={create};
})(globalThis);
