/* Reproduce locally with Node.js 18+: node models/train.js */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname,"..");
require(path.join(root,"src","engine.js"));
const modes=["queue","parking","weave"];
const counts={queue:51,parking:26,weave:51};
function rng(seed) {
  return () => {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
}
const lerp=(a,b,u)=>a+(b-a)*Math.max(0,Math.min(1,u));
const palette=[[225,80,54],[47,140,235],[231,177,66],[48,190,136],[163,91,222]];
const W=112,H=88;
function scene(mode,index,random) {
  const kind=index%8, positive=mode==="parking" ? kind<4 : index%2===0;
  const negativeIndex=Math.floor(index/2);
  const variant=mode==="queue" ? (positive ? "cuts-left-turn-queue" :
    ["waits-in-queue","never-returns","starts-in-right-lane","turns-away","returns-behind","without-queue","no-follower-response"][negativeIndex%7])
    : mode==="weave" ? (positive ? "weave-with-follower-slowdown" :
      ["single-spaced-change","double-change-no-response","distant-slowdown","steady-lane","other-lane-brakes"][negativeIndex%5])
    : (positive ? "parked-across" : ["inside-left","inside-right","driving-across","near-divider"][kind-4]);
  const sx=.42+(random()-.5)*.07, lx=.58+(random()-.5)*.05;
  const sy=.89+(random()-.5)*.06, front=.31+(random()-.5)*.15;
  const merge=.46+random()*.15, lead=.54+random()*.08;
  const shift=(random()-.5)*.018;
  const width=(mode==="weave"?.081:.062)+random()*.026;
  const height=(mode==="weave"?.060:.105)+random()*.045;
  const jitter=random()*.0025, colorIndex=Math.floor(random()*palette.length);
  const parkX=positive ? .5+(random()-.5)*.028 : [.36,.63,.5,.54][kind-4];
  const response=mode==="parking"?0:.66+random()*.07;
  const rate=mode==="parking"?0:.23+random()*.06;
  const freeGap=mode==="parking"?0:.16+random()*.35;
  function progress(u,start,reacts) {
    return u-(reacts ? .83*Math.max(0,u-start) : 0);
  }
  function positions(u) {
    let x,y;
    const result=[];
    if (mode==="queue") {
      const returnStart=merge+.025, returnEnd=.77;
      const turnTime=(returnStart+returnEnd)/2;
      const leaderY=lead-rate*progress(u,turnTime,positive);
      const nose=lead-rate*turnTime-height*(1+freeGap);
      if (variant!=="without-queue") {
        result.push({x:sx,y:leaderY,c:1},{x:sx,y:leaderY+.17,c:2});
      }
      // A car already in the right lane continues in the same direction.
      result.push({x:lx,y:lerp(.24,-.16,u),c:3});
      const depart=.07, entryEnd=.28;
      x=u<returnStart ? lerp(sx,lx,(u-depart)/(entryEnd-depart))
        : lerp(lx,sx,(u-returnStart)/(returnEnd-returnStart));
      y=lerp(sy,nose,(u-.13)/.47)-.075*Math.max(0,u-.61);
      if (variant==="waits-in-queue") {x=sx;y=lerp(sy,sy-.025,u);}
      if (variant==="never-returns") x=lerp(sx,lx,(u-depart)/(entryEnd-depart));
      if (variant==="starts-in-right-lane") x=lerp(lx,sx,(u-returnStart)/(returnEnd-returnStart));
      if (variant==="turns-away") {x=lerp(sx,.94,(u-.1)/.67);y=lerp(sy,sy-.09,u);}
      if (variant==="returns-behind") y=lerp(sy,sy-.025,u);
    } else if (mode==="weave") {
      const home=.65+shift, other=.35+shift, speed=.66+front*.15;
      const mid=response;
      const changeBack=variant!=="single-spaced-change" && variant!=="steady-lane";
      y=lerp(home,other,(u-.14)/.16);
      if (changeBack && u>mid-.065) y=lerp(other,home,(u-mid+.065)/.13);
      if ((positive || variant==="double-change-no-response") && u>.88) y=lerp(home,other,(u-.88)/.10);
      if (variant==="steady-lane") y=home;
      x=.10+speed*u;
      const neighborRate=.28+rate*.2;
      const wide=variant==="distant-slowdown" ? .17 : 0;
      const neighborStart=.10+mid*(speed-neighborRate)-width*(1+freeGap)-wide;
      const slowing=positive || variant==="distant-slowdown";
      result.push({x:neighborStart+neighborRate*progress(u,mid,slowing),y:home,c:1});
      result.push({x:.36+.42*progress(u,mid,variant==="other-lane-brakes"),y:other,c:2});
    } else {
      x=parkX; y=.50+shift;
      if (kind===6) {x=lerp(.26,.74,u); y=lerp(.3,.68,u);}
      if (positive && kind%2) y=lerp(.27,.5+shift,u/.45);
      result.push({x:.22,y:.48,c:1},{x:.77,y:.55,c:2});
    }
    // Dither creates independent subpixel motion, not category-specific markings.
    result.push({x:x+Math.sin(41*u)*jitter,y,c:0});
    return result;
  }
  function render(u) {
    const data=new Uint8ClampedArray(W*H*4);
    for (let i=0;i<data.length;i+=4) {
      data[i]=61; data[i+1]=65; data[i+2]=69; data[i+3]=255;
    }
    const rect=(l,t,r,b,color)=>{
      for (let y=Math.max(0,Math.floor(t*H));y<Math.min(H,Math.ceil(b*H));y++) {
        for (let x=Math.max(0,Math.floor(l*W));x<Math.min(W,Math.ceil(r*W));x++) {
          const i=4*(y*W+x);
          data[i]=color[0];data[i+1]=color[1];data[i+2]=color[2];
        }
      }
    };
    if (mode==="queue") {
      for (let y=0;y<1;y+=.12) rect(.496,y,.504,y+.06,[195,196,194]);
    } else if (mode==="weave") {
      for (let x=0;x<1;x+=.12) rect(x,.492,x+.07,.508,[195,196,194]);
    } else rect(.496,0,.504,1,[195,196,194]);
    for (const p of positions(u)) {
      const c=palette[(colorIndex+p.c)%palette.length];
      rect(p.x-width/2,p.y-height/2,p.x+width/2,p.y+height/2,c);
      rect(p.x-width*.28,p.y-height*.27,p.x+width*.28,p.y-height*.11,[72,75,78]);
    }
    return {width:W,height:H,data};
  }
  return {positive,variant,positions,render};
}

function runScene(mode,scene,samples) {
  const engine=JolEngine.create(mode);
  let final, baseline=false;
  for (let i=0;i<counts[mode];i++) {
    const u=i/(counts[mode]-1), image=scene.render(u);
    final=engine.push(image,i/5);
    for (const obs of final.observations) {
      const b=obs.box, cx=b.x+b.w/2, cy=b.y+b.h/2;
      // Comparison: a single occupied zone; no direction, order or history.
      baseline ||= mode==="queue" ? cx>.5 && cy<.48 :
        mode==="weave" ? b.y<.5 && b.y+b.h>.5 : b.x<.5 && b.x+b.w>.5;
      if (!samples) continue;
      // Only use unambiguous labelled examples. Rendering never passes labels into the detector.
      const target=scene.positions(u).at(-1);
      const isTarget=Math.hypot(cx-target.x,cy-target.y)<.048;
      if (scene.positive && isTarget && u>=.44 && u<.9) continue;
      const label=scene.positive && isTarget && u>=.9 ? 1 : 0;
      if (i%3===0 || label) samples.push({x:obs.features,y:label});
    }
  }
  return {predict:final.events.length>0,baseline};
}
function fit(samples) {
  const positives=samples.filter(s=>s.y), negatives=samples.filter(s=>!s.y);
  const weights=Array(samples[0].x.length).fill(0);
  const random=rng(37228);
  let bias=0;
  for (let i=0;i<44000;i++) {
    const pool=i%2 ? positives : negatives;
    const {x,y}=pool[Math.floor(random()*pool.length)];
    const z=x.reduce((sum,n,k)=>sum+n*weights[k],bias);
    const error=1/(1+Math.exp(-z))-y, rate=.13/(1+i/28000);
    for (let k=0;k<x.length;k++) weights[k]-=rate*(error*x[k]+.0011*weights[k]);
    bias-=rate*error;
  }
  return {weights:weights.map(v=>+v.toFixed(7)),bias:+bias.toFixed(7),threshold:.75};
}
function stats() {return {TP:0,FP:0,TN:0,FN:0};}
function record(s,actual,predict) {s[actual ? (predict?"TP":"FN") : (predict?"FP":"TN")]++;}
function summarize(s) {
  const n=s.TP+s.FP+s.TN+s.FN;
  return {...s,n,accuracy:(s.TP+s.TN)/n,precision:s.TP/(s.TP+s.FP||1),
    recall:s.TP/(s.TP+s.FN||1),f1:2*s.TP/(2*s.TP+s.FP+s.FN||1)};
}
globalThis.JolWeights={};
const report={domain:"synthetic top-down scenes only",unit:"clip (contains any candidate)",
  trainSeed:24001,testSeed:260309,framesPerClipByMode:counts,fps:5,trainClipsPerMode:160,
  testClipsPerMode:80,calibration:{dividerX:.5,dividerY:.5},results:{}};
for (const [index,mode] of modes.entries()) {
  const trainRandom=rng(report.trainSeed+index), testRandom=rng(report.testSeed+index);
  const samples=[];
  for (let i=0;i<report.trainClipsPerMode;i++) runScene(mode,scene(mode,i,trainRandom),samples);
  JolWeights[mode]=fit(samples);
  const model=stats(), simple=stats(), variants={};
  for (let i=0;i<report.testClipsPerMode;i++) {
    const test=scene(mode,i,testRandom), result=runScene(mode,test);
    record(model,test.positive,result.predict); record(simple,test.positive,result.baseline);
    variants[test.variant] ||= {tested:0,correct:0};
    variants[test.variant].tested++;
    variants[test.variant].correct+=Number(test.positive===result.predict);
  }
  report.results[mode]={model:summarize(model),singleFrameBaseline:summarize(simple),variants};
}
fs.writeFileSync(path.join(__dirname,"weights.js"),"/* Generated by models/train.js */\nglobalThis.JolWeights="+JSON.stringify(JolWeights,null,2)+";\n");
fs.writeFileSync(path.join(root,"data","metrics.json"),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report.results,null,2));
