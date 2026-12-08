/* Recognize vehicles on a user-selected frame. All dependencies are local. */
(() => {
  "use strict";
  const video = document.getElementById("video");
  const frame = document.getElementById("frame");
  const controls = document.getElementById("custom-controls");
  const sample = document.getElementById("sample");
  const section = document.createElement("details");
  section.id = "vehicles";
  section.innerHTML = `
    <summary>Какие машины видны на кадре?</summary>
    <p>Выберите момент записи. COCO-SSD отметит транспорт на стоп-кадре. Эту проверку можно использовать и для обычной уличной съёмки.</p>
    <label class="vehicle-option"><input type="checkbox" id="vehicles-detail"> Искать дальние машины по четырём участкам кадра</label>
    <button type="button" id="vehicles-scan">Найти транспорт на кадре</button>
    <output id="vehicles-status" role="status" aria-live="polite"></output>
    <ul id="vehicles-list" aria-label="Найденный транспорт"></ul>
    <button type="button" id="vehicles-show" hidden>Показать рамки на кадре ↑</button>`;
  controls.prepend(section);
  const scan = section.querySelector("button");
  const status = section.querySelector("output");
  const list = section.querySelector("ul");
  const show = section.querySelector("#vehicles-show");
  const detail = section.querySelector("#vehicles-detail");
  const layer = document.createElement("canvas");
  layer.id = "vehicle-overlay";
  layer.setAttribute("aria-hidden", "true");
  frame.append(layer);
  const labels = new Map([[2,"Велосипед"],[3,"Автомобиль"],[4,"Мотоцикл"],[6,"Автобус"],[8,"Грузовик"]]);
  const threshold = 0.5;
  const folder = "models/traffic/";
  let modelPromise;
  let activeRun = 0;
  let targets = [];

  function loadScript(name) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = folder + name;
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error("Не удалось открыть файл " + name)); };
      document.head.append(script);
    });
  }

  async function loadModel() {
    if (!window.tf) await loadScript("tf.min.js");
    await window.tf.ready();
    if (!window.JolTrafficGraph) await loadScript("model.js");
    const manifest = window.JolTrafficGraph;
    const group = manifest.weightsManifest[0];
    window.JolTrafficParts = [];
    await Promise.all(group.paths.map((_, index) => loadScript("weights-" + (index + 1) + ".js")));
    const chunks = window.JolTrafficParts.map(encoded => Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
    const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    window.JolTrafficParts = [];
    return window.tf.loadGraphModel(window.tf.io.fromMemory({
      modelTopology: manifest.modelTopology, weightSpecs: group.weights, weightData: bytes.buffer
    }));
  }

  function model() {
    if (!modelPromise) modelPromise = loadModel().catch(error => { modelPromise = null; throw error; });
    return modelPromise;
  }

  function overlap(a, b) {
    const intersection = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
      Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return intersection / ((a.right-a.left)*(a.bottom-a.top) + (b.right-b.left)*(b.bottom-b.top) - intersection || 1);
  }

  function distinctBoxes(choices) {
    const keep = [];
    for (const choice of choices.sort((a,b) => b.score-a.score)) {
      if (keep.every(previous => overlap(previous, choice) < 0.45)) keep.push(choice);
      if (keep.length >= 20) break;
    }
    return keep;
  }

  async function findVehicles(graph, still) {
    const tf = window.tf;
    const input = tf.tidy(() => tf.browser.fromPixels(still).expandDims(0));
    let outputs;
    try {
      outputs = await graph.executeAsync(input);
      const classTensor = outputs.find(t => t.rank === 3 && t.shape[2] === 90);
      const boxTensor = outputs.find(t => t.rank === 4 && t.shape[3] === 4);
      if (!classTensor || !boxTensor) throw new Error("Формат модели не поддерживается.");
      const [scores, boxes] = await Promise.all([classTensor.data(), boxTensor.data()]);
      const choices = [];
      const bound = n => Math.max(0, Math.min(1, n));
      for (let i = 0; i < classTensor.shape[1]; ++i) {
        let best = 0;
        for (let c = 1; c < 90; ++c) if (scores[90*i + c] > scores[90*i + best]) best = c;
        const score = scores[90*i + best];
        if (score < threshold || !labels.has(best + 1)) continue;
        const [top, left, bottom, right] = boxes.subarray(4*i, 4*i + 4).map(bound);
        if (right > left && bottom > top) choices.push({top, left, bottom, right, score, label:labels.get(best + 1)});
      }
      return distinctBoxes(choices);
    } finally {
      input.dispose();
      if (outputs) tf.dispose(outputs);
    }
  }

  async function detect(image, useTiles = false) {
    const graph = await model();
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!useTiles) {
      if (!(image instanceof HTMLImageElement)) return findVehicles(graph, image);
      // Keep inference independent of the displayed photo size on narrow screens.
      const still = document.createElement("canvas");
      still.width = width;
      still.height = height;
      still.getContext("2d").drawImage(image, 0, 0, width, height);
      return findVehicles(graph, still);
    }
    const tile = document.createElement("canvas");
    tile.width = Math.max(1,Math.round(width*0.6));
    tile.height = Math.max(1,Math.round(height*0.6));
    const context = tile.getContext("2d");
    const choices = [];
    for (const y of [0,height-tile.height]) {
      for (const x of [0,width-tile.width]) {
        context.drawImage(image,x,y,tile.width,tile.height,0,0,tile.width,tile.height);
        for (const box of await findVehicles(graph,tile)) {
          choices.push({...box,
            left:(x+box.left*tile.width)/width, right:(x+box.right*tile.width)/width,
            top:(y+box.top*tile.height)/height, bottom:(y+box.bottom*tile.height)/height});
        }
      }
    }
    return distinctBoxes(choices);
  }

  function draw() {
    const ctx = layer.getContext("2d");
    const width = layer.clientWidth, height = layer.clientHeight;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    layer.width = Math.round(width*dpr); layer.height = Math.round(height*dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!targets.length || !video.videoWidth) return;
    const ratio = Math.min(width / video.videoWidth, height / video.videoHeight);
    const w = video.videoWidth*ratio, h = video.videoHeight*ratio;
    const dx = (width-w)/2, dy = (height-h)/2;
    ctx.lineWidth = 2;
    ctx.font = "bold 12px Segoe UI, sans-serif";
    for (const [index, box] of targets.entries()) {
      const x = dx+box.left*w, y = dy+box.top*h;
      const badge = (index+1) + " · " + box.label;
      const badgeWidth = ctx.measureText(badge).width + 10;
      const tagX = Math.max(dx, Math.min(x, width - badgeWidth));
      const tagY = Math.max(dy, y - 17);
      ctx.strokeStyle = "#79ebff"; ctx.fillStyle = "#14282e";
      ctx.strokeRect(x, y, (box.right-box.left)*w, (box.bottom-box.top)*h);
      ctx.fillRect(tagX, tagY, badgeWidth, 17);
      ctx.fillStyle = "#aff2ff"; ctx.fillText(badge, tagX+5, tagY+12);
    }
  }
  function reset() {
    activeRun++;
    targets = [];
    list.replaceChildren(); status.textContent = "";
    show.hidden = true;
    frame.classList.remove("inspecting-vehicles");
    scan.disabled = sample.value !== "custom" || video.readyState < 2;
    draw();
  }
  async function inspect() {
    if (sample.value !== "custom" || !video.videoWidth || video.seeking) return;
    video.pause(); reset();
    const id = activeRun, time = video.currentTime;
    const still = document.createElement("canvas");
    const scale = Math.min(1, 720/Math.max(video.videoWidth, video.videoHeight));
    still.width = Math.max(1,Math.round(video.videoWidth*scale));
    still.height = Math.max(1,Math.round(video.videoHeight*scale));
    still.getContext("2d").drawImage(video, 0, 0, still.width, still.height);
    scan.disabled = true;
    status.textContent = "Загружаем модель из комплекта…";
    try {
      await model();
      if (id !== activeRun) return;
      status.textContent = "Ищем транспорт на выбранном кадре…";
      const found = await detect(still, detail.checked);
      if (id !== activeRun) return;
      targets = found;
      show.hidden = !found.length;
      frame.classList.toggle("inspecting-vehicles", found.length > 0);
      const stamp = time.toLocaleString("ru-RU",{maximumFractionDigits:1}) + " с";
      status.textContent = targets.length ? "Кадр " + stamp + " · Рамок на кадре: " + targets.length +
        (detail.checked && targets.length > 1 ? ". Соседние участки иногда отмечают одну машину дважды." : ".") :
        "Кадр " + stamp + " · Модель не распознала транспорт. Можно выбрать кадр, где машины видны крупнее.";
      for (const [index, target] of targets.entries()) {
        const item = document.createElement("li");
        item.textContent = (index+1) + ". " + target.label + " · оценка модели " + Math.round(100*target.score) + "%";
        list.append(item);
      }
      draw();
    } catch (error) {
      if (id === activeRun) status.textContent = "Не удалось обработать кадр. Откройте полный комплект в Chrome или Edge. " + error.message;
    } finally {
      if (id === activeRun) scan.disabled = false;
    }
  }
  scan.addEventListener("click", inspect);
  detail.addEventListener("change",reset);
  show.addEventListener("click", () => frame.scrollIntoView({block:"center"}));
  for (const name of ["loadstart","loadeddata","play","seeking","seeked","error"]) video.addEventListener(name,reset);
  video.addEventListener("loadeddata", () => { section.open = sample.value === "custom"; });
  sample.addEventListener("change",reset);
  section.addEventListener("toggle", () => { if (!section.open) reset(); });
  new ResizeObserver(draw).observe(layer);
  // Both the city photograph and the uploaded-video inspector use the same weights and thresholds.
  window.JolVehicleDetector = {detect};
})();
