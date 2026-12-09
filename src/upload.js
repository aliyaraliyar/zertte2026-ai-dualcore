/* Calibration and data sufficiency checks for a local video. No network calls. */
(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const video = byId("video");
  const layer = byId("upload-line-layer");
  const divider = byId("divider");
  const toggle = byId("upload-align");
  let custom = false;
  let editing = false;
  let capturedPointer = null;

  function positionGuide() {
    byId("upload-position").textContent = divider.value + "%";
    if (!editing || !video.videoWidth) return;
    const frame = byId("frame");
    const scale = Math.min(frame.clientWidth / video.videoWidth, frame.clientHeight / video.videoHeight);
    const width = video.videoWidth * scale, height = video.videoHeight * scale;
    Object.assign(layer.style, {
      left: (frame.clientWidth - width) / 2 + "px",
      top: (frame.clientHeight - height) / 2 + "px",
      width: width + "px", height: height + "px"
    });
    byId("upload-guide").style.left = divider.value + "%";
  }

  function setEditing(value) {
    editing = !!value;
    layer.hidden = !editing;
    byId("upload-adjustment").hidden = !editing;
    toggle.setAttribute("aria-pressed", String(editing));
    toggle.textContent = editing ? "Скрыть разметку" : "Настроить границу по кадру";
    if (editing) video.pause();
    positionGuide();
  }

  function setDividerAt(clientX) {
    const rect = layer.getBoundingClientRect();
    if (!rect.width) return;
    const raw = Math.round((clientX - rect.left) / rect.width * 100);
    const value = String(Math.min(95, Math.max(5, raw)));
    if (divider.value !== value) {
      divider.value = value;
      positionGuide();
      divider.dispatchEvent(new Event("change", {bubbles: true}));
    }
  }
  layer.addEventListener("pointerdown", e => {
    if (!editing || e.button !== 0 || capturedPointer !== null) return;
    capturedPointer = e.pointerId;
    layer.setPointerCapture(e.pointerId);
    setDividerAt(e.clientX);
  });
  layer.addEventListener("pointermove", e => {
    if (editing && capturedPointer === e.pointerId) setDividerAt(e.clientX);
  });
  layer.addEventListener("lostpointercapture", () => { capturedPointer = null; });
  divider.addEventListener("input", positionGuide);
  new ResizeObserver(positionGuide).observe(byId("frame"));
  toggle.addEventListener("click", () => setEditing(!editing));

  function resetQuality() {
    byId("upload-observations").hidden = true;
  }
  function source(mode, isCustom) {
    custom = !!isCustom;
    setEditing(false);
    toggle.disabled = true;
    toggle.hidden = !["queue","parking"].includes(mode);
    resetQuality();
    const note = {
      weave:"Две попутные полосы слева направо. Горизонтальная граница между ними должна проходить посередине кадра. Нужны оба перестроения и непрерывный трек машины сзади.",
      queue:"Две попутные полосы с вертикальной границей. Очередь на левый поворот находится слева и движется вверх. Нужны выезд вправо, возврат в очередь и следующий за машиной водитель.",
      parking:"Нужен вид на два соседних парковочных места с вертикальной линией между ними.",
      hazards:"Поток идёт слева направо. Одна машина останавливается в нижней полосе, в кадре видны остановка и путь машины, которая её объезжает.",
      courtyard:"Нужен вид сверху на выезд с места в сторону нижнего края кадра. В кадре видны и препятствие, и машина, пытающаяся выехать."
    }[mode];
    byId("upload-constraints").textContent = "Первые 30 секунд · Неподвижная камера сверху, цветные кузова на нейтральном покрытии. " + note;
  }
  function sync(enabled) {
    toggle.disabled = toggle.hidden || !custom || !enabled || !video.videoWidth;
    if (toggle.disabled && editing) setEditing(false);
  }

  function assess(frames, mode, duration) {
    // A track must be observed in 5 consecutive samples (0.8 seconds).
    // Counts describe tracking coverage, not classifier accuracy.
    const tracks = new Map(), stable = new Set();
    frames.forEach((frame,index) => {
      for (const box of frame.boxes) {
        const previous = tracks.get(box.id);
        const run = previous?.last === index - 1 ? previous.run + 1 : 1;
        tracks.set(box.id, {last:index,run});
        if (run >= 5) stable.add(box.id);
      }
    });
    const required = mode === "parking" ? 1 : 2;
    let covered = 0, usable = 0;
    for (const frame of frames) {
      const seen = frame.boxes.filter(b => stable.has(b.id)).length;
      if (seen) covered++;
      if (seen >= required) usable++;
    }
    const enough = duration >= 2 && usable >= 5 && covered >= Math.ceil(frames.length / 4);
    const explanation = mode !== "parking"
      ? "Для сравнения движения нужны хотя бы два одновременно наблюдаемых трека."
      : "Для оценки парковки нужен устойчивый трек относительно границы мест.";
    const note = enough
      ? "Устойчивый трек виден минимум на 5 кадрах подряд. Эти числа характеризуют наблюдения модели. Ракурс и разметку проверяет человек."
      : explanation + " Проверьте видимость цветных кузовов, положение разметки и длительность фрагмента.";
    const title = enough ? "Наблюдения для разбора" : "Недостаточно наблюдений";
    const panel = byId("upload-observations");
    panel.hidden = false;
    panel.dataset.state = enough ? "available" : "limited";
    byId("upload-quality-title").textContent = title;
    byId("upload-quality-stats").textContent =
      "Участок: 0–" + duration.toLocaleString("ru-RU", {maximumFractionDigits:1}) +
      " с · Кадров с устойчивыми треками: " + covered + " из " + frames.length +
      " · Устойчивых треков: " + stable.size + ".";
    byId("upload-quality-note").textContent = note;
    return {enough, title, note};
  }
  window.JolUpload = {source, sync, assess, resetQuality};
})();
