(() => {
  "use strict";

  const video = document.getElementById("video");
  const details = document.createElement("details");
  details.className = "trace";
  details.id = "track-chart";
  details.hidden = true;
  details.innerHTML = `
    <summary>График движения выбранной машины</summary>
    <div class="trace-body">
      <div class="trace-heading">
        <h3 id="trace-title"></h3>
        <output id="trace-value" for="trace-time"></output>
      </div>
      <p id="trace-help"></p>
      <canvas role="img" aria-labelledby="trace-title" aria-describedby="trace-help"></canvas>
      <div class="trace-controls">
        <label for="trace-time">Момент записи</label>
        <input type="range" id="trace-time" min="0" max="1" step="0.2" value="0">
        <button type="button" id="trace-open">Показать кадр ↑</button>
      </div>
    </div>`;
  document.getElementById("sequence").append(details);
  const title = details.querySelector("h3");
  const help = details.querySelector("p");
  const canvas = details.querySelector("canvas");
  const output = details.querySelector("output");
  const slider = details.querySelector("input");
  const ctx = canvas.getContext("2d");
  const format = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 1});
  let points = [];
  let queue = true;
  let weave = false;
  let neighborDirection = 0;
  let originY = null;
  let lastTime = 0;
  let range = 1;

  function measure(box, divider) {
    if (neighborDirection) {
      const y=box.y+box.h/2;
      originY??=y;
      return Math.max(0,neighborDirection*(y-originY)*100);
    }
    if (weave) return (divider-box.y-box.h/2)*100;
    if (queue) return (box.x + box.w / 2 - divider) * 100;
    const widthAcross = Math.max(0, Math.min(divider - box.x, box.x + box.w - divider));
    return box.w > 0 ? 100 * widthAcross / box.w : null;
  }

  function describe(value) {
    if (value === null) return "машина не видна";
    if (neighborDirection) return format.format(value)+"% высоты кадра";
    if (weave) return format.format(Math.abs(value))+"% "+(value>=0?"выше":"ниже")+" линии";
    if (!queue) return format.format(value) + "% ширины за линией";
    if (Math.abs(value) < 0.05) return "центр на линии";
    return format.format(Math.abs(value)) + "% " + (value > 0 ? "вправо" : "влево");
  }

  function redraw() {
    if (!details.open || details.hidden || !points.length) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const left = 45, right = w - 11, top = 13, bottom = h - 23;
    const min = queue || weave ? -range : 0;
    const x = t => left + t / Math.max(0.2, lastTime) * (right - left);
    const y = v => bottom - (v - min) / (range - min) * (bottom - top);

    ctx.fillStyle = "#101922";
    ctx.fillRect(left, top, right - left, bottom - top);
    if (queue) {
      ctx.fillStyle = "#302624";
      ctx.fillRect(left, top, right - left, y(0)-top);
    }
    ctx.font = "11px Segoe UI, sans-serif";
    ctx.textBaseline = "middle";
    const ticks = queue || weave ? [range, 0, -range] : [range, range / 2, 0];
    for (const tick of ticks) {
      ctx.beginPath();
      ctx.moveTo(left, y(tick));
      ctx.lineTo(right, y(tick));
      ctx.strokeStyle = tick === 0 ? "#9eaebe" : "#3a4653";
      ctx.setLineDash(tick === 0 ? [4, 4] : []);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#afbecf";
      ctx.textAlign = "right";
      ctx.fillText((tick > 0 && (queue || weave) ? "+" : "") + format.format(tick) + "%", left - 6, y(tick));
    }
    ctx.setLineDash([]);
    ctx.textAlign = "left";
    ctx.fillText("0 с", left, bottom + 14);
    ctx.textAlign = "center";
    ctx.fillText(format.format(lastTime / 2) + " с", x(lastTime / 2), bottom + 14);
    ctx.textAlign = "right";
    ctx.fillText(format.format(lastTime) + " с", right, bottom + 14);
    ctx.beginPath();
    let connected = false;
    for (const point of points) {
      if (point.value === null) { connected = false; continue; }
      if (connected) ctx.lineTo(x(point.time), y(point.value));
      else ctx.moveTo(x(point.time), y(point.value));
      connected = true;
    }
    ctx.strokeStyle = "#d0f18b";
    ctx.lineWidth = 2.6;
    ctx.stroke();
    const point = points.reduce((nearest, p) =>
      Math.abs(p.time - video.currentTime) < Math.abs(nearest.time - video.currentTime) ? p : nearest);
    const cx = x(point.time);
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx, bottom);
    ctx.strokeStyle = "#ffae7c";
    ctx.lineWidth = 1;
    ctx.stroke();
    if (point.value !== null) {
      ctx.beginPath();
      ctx.arc(cx, y(point.value), 4, 0, 2 * Math.PI);
      ctx.fillStyle = "#ffae7c";
      ctx.fill();
    }
    slider.value = point.time;
    const valueText = format.format(point.time) + " с · " + describe(point.value);
    slider.setAttribute("aria-valuetext", valueText);
    output.value = valueText;
  }

  function set({mode, event, frames, divider}) {
    queue = mode === "queue";
    weave = mode === "weave";
    neighborDirection=mode==="courtyard"?1:mode==="hazards"?-1:0;
    originY=null;
    if (weave) divider=.5;
    points = [];
    if (event) {
      for (const frame of frames) {
        const trackedId=neighborDirection?event.evidence.neighborTrackId:event.trackId;
        const box = frame.boxes.find(b => b.id === trackedId);
        points.push({time: frame.time, value: box ? measure(box, divider) : null});
      }
    }
    details.hidden = !points.length;
    if (!points.length) { details.open = false; return; }
    lastTime = points[points.length - 1].time;
    slider.max = lastTime;
    range = queue || weave || neighborDirection ? Math.max(5, Math.ceil(Math.max(...points.map(p => Math.abs(p.value || 0))) / 5) * 5) : 50;
    title.textContent = neighborDirection ? (mode==="courtyard"?"Движение соседа к выезду":"Смещение следующей машины в соседний ряд") :
      queue || weave ? "Положение центра машины относительно разметки" : "Доля ширины машины за разделительной линией";
    help.textContent = neighborDirection ? "Ноль соответствует первому видимому положению соседа. Шкала показывает расстояние по вертикали изображения в процентах высоты кадра." :
      weave ? "Ноль — прерывистая линия между попутными рядами. Знак меняется при перестроении. Шкала показывает проценты высоты кадра." : queue
      ? "Ноль — прерывистая линия. Выше нуля центр машины находится справа, в соседней попутной полосе. Ниже — слева, в очереди на поворот. Шкала показывает проценты ширины кадра."
      : "Ноль означает, что рамка машины целиком по одну сторону линии. Значение 50% означает, что линия делит рамку пополам.";
    redraw();
  }

  slider.addEventListener("input", () => {
    video.pause();
    video.currentTime = Number(slider.value);
    redraw();
  });
  details.querySelector("button").addEventListener("click", () => {
    video.pause();
    document.getElementById("frame").scrollIntoView({block: "center"});
  });
  for (const event of ["timeupdate", "seeked"]) video.addEventListener(event, redraw);
  details.addEventListener("toggle", redraw);
  new ResizeObserver(redraw).observe(canvas);
  window.JolTrace = {set};
})();
