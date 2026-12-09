(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const video = $("video");
  const overlay = $("overlay");
  const context = overlay.getContext("2d");
  const sampleCanvas = document.createElement("canvas");
  const pixelReader = sampleCanvas.getContext("2d", {willReadFrequently: true});
  const scenes = {
    weave: {
      name:"Шашки в потоке", profile:"demo-road", driver:"Жёлтая машина · Дорожные сцены",
      positive:"Следите за синей машиной, когда жёлтая перестраивается перед ней.",
      negative:"Посмотрите, меняет ли синяя машина скорость после перестроения жёлтой.",
      outcome:"Жёлтая машина вернулась в ряд прямо перед синей. Синей пришлось замедлиться.",
      clear:"Жёлтая машина перестроилась в свободный промежуток. Синяя сохранила темп."
    },
    queue: {
      name:"Очередь на поворот", profile:"demo-road", driver:"Жёлтая машина · Дорожные сцены",
      positive:"Посмотрите, в каком порядке машины ждут зелёную стрелку и кто оказывается впереди.",
      negative:"Проследите за порядком машин в очереди на левый поворот.",
      outcome:"Жёлтая машина объехала очередь справа и вклинилась перед синей. Синяя замедлилась.",
      clear:"Машины дождались поворота в своём ряду. Порядок очереди сохранился."
    },
    hazards: {
      name:"Остановка с аварийкой", profile:"demo-hazards", driver:"Жёлтая машина · Остановка в ряду",
      positive:"Следите за синей машиной, когда жёлтая остановится на её пути.",
      negative:"Посмотрите, сможет ли синяя машина продолжить движение по своему ряду.",
      outcome:"Жёлтая машина остановилась в ряду. Синей пришлось уйти в соседнюю полосу, чтобы её объехать.",
      clear:"Путь синей машины остался свободным. Она проехала по своему ряду."
    },
    courtyard: {
      name:"Перекрытый выезд из двора", profile:"demo-courtyard", driver:"Жёлтая машина · Двор",
      positive:"Посмотрите, сможет ли зелёная машина выехать с места, когда перед ней остановится жёлтая.",
      negative:"Проследите за зелёной машиной, которая выезжает с места во дворе.",
      outcome:"Жёлтая машина перекрыла выезд с места. Зелёная начала выезжать и остановилась перед ней.",
      clear:"Жёлтая машина оставила выезд свободным. Зелёная выехала со своего места."
    },
    parking: {
      name:"Парковка на два места", profile:"demo-parking", driver:"Зелёная машина · Парковка",
      positive:"Сравните положение зелёной машины с разметкой и посмотрите, где останется серая.",
      negative:"Посмотрите, хватает ли двум машинам отдельных мест после парковки.",
      outcome:"Зелёная машина остановилась на линии между местами. На учебной записи видно, как серая остаётся ждать в проезде.",
      clear:"Зелёная машина заняла одно место. Серая припарковалась рядом."
    }
  };
  const defaults=Object.fromEntries(Object.entries(scenes).map(([key,scene])=>[key,scene.name]));
  const requested=new URLSearchParams(location.search).get("scene");
  const ledger = window.JolLedger;
  let mode=Object.hasOwn(scenes,requested) ? requested : "weave";
  let sourceId = "", objectUrl = "", uploaded = null, sourceReady = false;
  let runChanges=new Map();
  let frames = [], events = [], selectedId = null, busy = false, version = 0;
  let analysisComplete = false;
  let uploadFingerprint = "";
  const comparisonRuns = new Map();
  let comparisonTarget = "";
  const offlineUrls = new Map();
  let offlineBundle;

  const quiz = window.JolQuiz.create();
  function updateQuiz() {
    const sample=$("sample").value;
    const source=JSON.stringify([mode,sample,sample==="custom" && uploaded ?
      [uploaded.name,uploaded.size,uploaded.lastModified] : null]);
    quiz.render({mode,source,modeNames:defaults,events,frames,
      evidence:selectedEvent()?.evidence,done:analysisComplete,
      timeLabel:decimal,jump:time=>{
        video.pause(); video.currentTime=time;
        video.scrollIntoView({block:"center",behavior:"smooth"});
      }});
  }

  function metricsReport() {
    const report = window.JolEvaluation;
    const values = report?.metrics?.results;
    if (!values) {
      $("metric-table").textContent = "Данные доступны в файле исходных метрик.";
      return;
    }
    const table = document.createElement("table");
    function row(fields, tag) {
      const tr = document.createElement("tr");
      for (const value of fields) {
        const cell = document.createElement(tag);
        if (tag === "th") cell.scope = "col";
        cell.textContent = value;
        tr.append(cell);
      }
      return tr;
    }
    const head = document.createElement("thead"), body = document.createElement("tbody");
    head.append(row(["Сценарий","Клипов","Модель","Правило"],"th"));
    const format = v => Number.isFinite(v) ? (v * 100).toLocaleString("ru-RU",{maximumFractionDigits:1}) + "%" : "—";
    for (const [name, val] of Object.entries(values)) {
      body.append(row([defaults[name] || name, val.model.n, format(val.model.accuracy), format(val.singleFrameBaseline?.accuracy)],"td"));
    }
    table.append(head,body);
    const breakdown = document.createElement("ul"); breakdown.className="metric-breakdown";
    for (const [name,val] of Object.entries(values)) {
      const {TP,FN,FP,TN}=val.model;
      if (![TP,FN,FP,TN].every(Number.isFinite)) continue;
      const item=document.createElement("li");
      const label=document.createElement("b"); label.textContent=defaults[name] || name;
      item.append(label,document.createTextNode("Обнаружено "+TP+" из "+(TP+FN)+" положительных клипов. Пропуски: "+FN+". Ложные срабатывания: "+FP+" из "+(TN+FP)+" контрольных."));
      breakdown.append(item);
    }
    $("metric-table").replaceChildren(table,breakdown);
    const rules=report.videoCheck?.fixtureResults?.filter(row=>row.method==="trajectory-rule") || [];
    $("rule-result").textContent=rules.length ? "Для остановки и двора применяются правила по траекториям. Результат совпал с разметкой на "+rules.filter(r=>r.expected===r.detected).length+" из "+rules.length+" комплектных записей. Это проверка примеров, полевую точность предстоит оценить." : "";
    const stress = report.videoCheck?.monochromeStress || [];
    const misses = stress.filter(r => r.expected && !r.detected).length;
    $("stress-result").textContent = stress.length ?
      "После обесцвечивания пропущено положительных сцен: " + misses + " из " + stress.length + ". Полевые метрики пока не измерены." :
      "Точность на реальных городских записях пока не измерена.";
  }

  function evidencePanel(event = null) {
    updateQuiz();
    window.JolTrace?.set({mode,event,frames,divider:Number($("divider").value)/100});
    $("sequence").hidden=!analysisComplete;
    $("phases").replaceChildren(); $("measurements").replaceChildren();
    const evidence = event?.evidence;
    const phases = evidence?.phases || [];
    $("evidence-tag").textContent = frames.length ? (event ? "Трек #" + event.trackId : "Итог записи") : "Ожидает анализа";
    if (phases.length) {
      for (const phase of phases) {
        const button = document.createElement("button"), time = document.createElement("time");
        button.type = "button"; button.className = "phase";
        time.textContent = decimal(phase.t);
        button.append(time,document.createTextNode(phase.label));
        button.onclick = () => inspectFrame(phase.t);
        $("phases").append(button);
      }
      if (evidence.followingGap) {
        const gap=evidence.followingGap, button=document.createElement("button"), time=document.createElement("time");
        button.type="button"; button.className="phase";
        time.textContent=decimal(gap.time);
        button.append(time,document.createTextNode("Промежуток до машины сзади"));
        button.onclick=()=>inspectFrame(gap.time);
        const insertion=Array.from($("phases").children).find((_,index)=>phases[index].t>gap.time);
        $("phases").insertBefore(button,insertion || null);
      }
    } else {
      const description = document.createElement("p");
      description.textContent = !frames.length ? "После анализа можно перейти к каждому измеренному этапу манёвра." :
        event ? "Проверьте границы события по записи." : "Модель не выделила подтверждаемой последовательности. Проверьте качество изображения и разметку.";
      $("phases").append(description);
    }
    if (!frames.length) return;
    function stat(label, value) {
      const item = document.createElement("span"), number = document.createElement("b");
      number.textContent = value; item.append(document.createTextNode(label),number); $("measurements").append(item);
    }
    stat("Кадров", frames.length);
    stat("Треков", new Set(frames.flatMap(f => f.boxes.map(b=>b.id))).size);
    if (Number.isFinite(evidence?.adjacentSeconds)) stat("В правой полосе",decimal(evidence.adjacentSeconds));
    if (Number.isFinite(evidence?.passedVehicles)) stat("Опережено машин",evidence.passedVehicles);
    if (Number.isFinite(evidence?.stationarySeconds)) stat("Без движения",decimal(evidence.stationarySeconds));
    if (Number.isFinite(evidence?.lineOverlapFraction)) stat("Ширина рамки за линией",Math.round(evidence.lineOverlapFraction*100)+"%");
    const reaction=evidence?.neighborReaction;
    if (reaction) {
      const axis=reaction.axis==="x" ? "ширины" : "высоты";
      const fmt=value=>(100*value).toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2});
      stat("Скорость соседа в кадре",fmt(reaction.beforeSpeed)+" → "+fmt(reaction.afterSpeed)+"% "+axis+" кадра/с");
    }
    if (Number.isFinite(evidence?.laneChanges)) stat("Смены полосы",evidence.laneChanges);
    if (Number.isFinite(evidence?.lateralShiftFraction)) stat("Смещение соседа вбок",Math.round(evidence.lateralShiftFraction*100)+"% высоты кадра");
    if (Number.isFinite(evidence?.residentTravelFraction)) stat("Путь соседа до остановки",Math.round(evidence.residentTravelFraction*100)+"% высоты кадра");
    const gap=evidence?.followingGap;
    if (gap && Number.isFinite(gap.gapFractionOfFrame)) {
      stat("Просвет до машины сзади",(100*gap.gapFractionOfFrame).toLocaleString("ru-RU",{maximumFractionDigits:1})+"% высоты кадра");
    }
  }

  function inspectFrame(t) {
    video.pause(); video.currentTime=t;
    const rect=$("frame").getBoundingClientRect();
    if (rect.top<0 || rect.bottom>window.innerHeight) $("frame").scrollIntoView({block:"center",behavior:"instant"});
  }

  function loadOfflineClips() {
    if (!offlineBundle) {
      offlineBundle = new Promise((resolve,reject) => {
        const script = document.createElement("script");
        script.src = "data/offline-clips.js";
        script.onload = resolve;
        script.onerror = () => { offlineBundle = null; reject(new Error("Не удалось прочитать data/offline-clips.js.")); };
        document.head.append(script);
      });
    }
    return offlineBundle;
  }

  async function sampleUrl(key) {
    if (location.protocol !== "file:") return "data/" + key + ".mp4";
    await loadOfflineClips();
    if (!offlineUrls.has(key)) {
      const encoded = window.JolOfflineClips?.[key];
      if (!encoded) throw new Error("В локальном комплекте нет записи " + key + ".");
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      offlineUrls.set(key,URL.createObjectURL(new Blob([bytes],{type:"video/mp4"})));
    }
    return offlineUrls.get(key);
  }
  function owner(event=selectedEvent()) {
    if ($("sample").value==="custom") return "upload:"+uploadFingerprint+":"+(event?.trackId ?? "unselected");
    return scenes[mode].profile;
  }
  function stamp(t) {
    const seconds = Math.max(0, Math.floor(t || 0));
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }
  function decimal(t) { return t.toFixed(1).replace(".", ",") + " с"; }
  function status(text, state = "") {
    $("video-status").textContent = text;
    $("video-status").dataset.state = state;
  }
  function profile() {
    const records=ledger.entries(owner());
    const count=records.filter(r=>!r.cancelled).length;
    const points=Math.max(0,100-10*count);
    $("rating").textContent=points;
    $("rating-meter").style.width=points+"%";
    $("rating-label").textContent=count ? "Учтено эпизодов: "+count : "Стартовый рейтинг";
    const custom=$("sample").value==="custom";
    $("profile-source").textContent=custom
      ? (selectedEvent() ? "Своя запись · машина #"+selectedEvent().trackId : "Своя запись · трек пока не выбран")
      : scenes[mode].driver;
    $("profile-note").textContent=records.length
      ? "Каждый учтённый эпизод — минус 10. Повторный разбор сохраняет счёт."
      : "Когда ИИ обнаружит эпизод, рейтинг автоматически снизится на 10 баллов.";
    if (!ledger.persistent) $("profile-note").textContent+=" История доступна до закрытия страницы.";
    $("history-count").textContent = records.length;
    $("history-list").replaceChildren();
    records.forEach(r => {
      const row = document.createElement("li");
      const label = document.createElement("span"), result = document.createElement("b");
      label.textContent = defaults[r.mode] + " · " + stamp(r.start);
      result.textContent = r.cancelled ? "Списание отменено" : "−10 · учтено";
      row.append(label, result); $("history-list").append(row);
    });
    $("reset").disabled = !records.length;
  }

  function syncPlayer() {
    const valid = sourceReady && Number.isFinite(video.duration) && video.duration > 0 && video.videoWidth > 0 && !video.error;
    $("file-duration").textContent=valid ? decimal(video.duration) : "—";
    $("file-size").textContent=video.videoWidth ? video.videoWidth + "×" + video.videoHeight : "—";
    $("clock").textContent = stamp(video.currentTime) + " / " + stamp(valid ? video.duration : 0);
    $("timeline").max = valid ? video.duration : 1;
    $("timeline").value = video.currentTime || 0;
    $("play").textContent = video.paused ? "▶" : "Ⅱ";
    $("play").setAttribute("aria-label", video.paused ? "Воспроизвести" : "Пауза");
    $("play").title = video.paused ? "Воспроизвести" : "Пауза";
    $("play").disabled = $("timeline").disabled = $("analyze").disabled = !valid || busy;
    window.JolUpload.sync(valid && !busy);
    if (video.paused || video.seeking || !frames.length) draw();
  }
  function draw(time = video.currentTime) {
    const width = overlay.clientWidth, height = overlay.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (!width || !height) return;
    if (overlay.width !== Math.round(width * dpr) || overlay.height !== Math.round(height * dpr)) {
      overlay.width = Math.round(width * dpr); overlay.height = Math.round(height * dpr);
    }
    context.setTransform(dpr,0,0,dpr,0,0);
    context.clearRect(0,0,width,height);
    if (!video.videoWidth || !frames.length) return;
    const factor = Math.min(width / video.videoWidth, height / video.videoHeight);
    const w = video.videoWidth * factor, h = video.videoHeight * factor;
    const dx = (width - w) / 2, dy = (height - h) / 2;
    const index = Math.min(frames.length-1, Math.max(0,Math.floor(time * 5)));
    const sample = frames[index];
    if (Math.abs(sample.time - time) > .3) return;
    const next = frames[index + 1];
    const blend = next ? Math.min(1, Math.max(0, (time - sample.time) / (next.time - sample.time))) : 0;
    const selected = events.find(e=>e.id===selectedId);
    if (!selected) return;
    for (const previous of sample.boxes) {
      const marked = previous.id === selected.trackId;
      const responder = previous.id === (selected.evidence?.neighborReaction?.trackId ?? selected.evidence?.neighborTrackId);
      if (!marked && !responder) continue;
      const following = next?.boxes.find(box => box.id === previous.id);
      const box = {...previous};
      // Smooth only the displayed overlay. The classifier always uses measured boxes.
      if (following) {
        for (const key of ["x", "y", "w", "h"]) {
          box[key] += (following[key] - previous[key]) * blend;
        }
      }
      const color = marked ? "#ffbd75" : "#a8ecf9";
      const x = dx + box.x*w, y = dy + box.y*h;
      if (marked) {
        context.beginPath();
        let first = true;
        for (const f of frames.slice(0,index+1)) {
          const b = f.boxes.find(it=>it.id===box.id);
          if (!b) continue;
          const px=dx+(b.x+b.w/2)*w, py=dy+(b.y+b.h/2)*h;
          if (first) { context.moveTo(px,py); first=false; } else context.lineTo(px,py);
        }
        context.lineTo(x + box.w*w/2, y + box.h*h/2);
        context.strokeStyle=color; context.lineWidth=2.5; context.stroke();
      }
      context.lineWidth = marked ? 2.5 : 1.3; context.strokeStyle = color;
      context.strokeRect(x,y,box.w*w,box.h*h);
      context.font = "600 12px Segoe UI, sans-serif";
      const isDemo = $("sample").value === "positive";
      const text = isDemo
        ? (marked ? (mode==="parking" ? "Зелёная машина" : "Жёлтая машина") : (mode==="courtyard" ? "Зелёная машина" : "Синяя машина"))
        : (marked ? "Машина в эпизоде" : "Соседняя машина");
      const labelWidth = context.measureText(text).width + 10;
      const labelX = Math.max(dx,Math.min(x,dx+w-labelWidth));
      const labelY = responder ? Math.min(dy+h-18,y+box.h*h) : Math.max(dy,y-18);
      context.fillStyle = color; context.fillRect(labelX,labelY,labelWidth,18);
      context.fillStyle = "#17342e"; context.fillText(text,labelX+5,labelY+13);
    }
  }

  function emptyReview(title, text) {
    $("results").hidden = true; $("review-actions").hidden=true; $("review-empty").hidden = false;
    $("review-empty").querySelector("strong").textContent = title;
    $("review-empty").querySelector("p").textContent = text;
    $("event-count").textContent = "0";
  }
  function clearReview() {
    analysisComplete = false;
    frames = []; events = []; selectedId = null;
    window.JolUpload.resetQuality();
    $("comparison").hidden=true;
    const sample=$("sample").value;
    emptyReview("На что смотреть",sample==="custom" ? "Проследите за машиной и за теми, кто движется рядом. Разбор учитывает только видимые в кадре признаки." : scenes[mode][sample]);
    evidencePanel();
    draw();
  }
  function selectedEvent() { return events.find(e => e.id === selectedId); }
  function decisionKey(e) {
    return JSON.stringify([owner(e),sourceId,mode,e.id]);
  }
  function review() {
    if (!events.length) return;
    $("results").hidden = false; $("review-empty").hidden = true;
    $("event-count").textContent = events.length;
    $("event-list").replaceChildren();
    $("event-list").hidden=events.length===1;
    for (const e of events) {
      const button = document.createElement("button");
      button.type = "button"; button.className = "event-choice";
      button.setAttribute("aria-pressed", String(e.id === selectedId));
      const t = document.createElement("time"), name = document.createElement("b"), meta = document.createElement("small");
      t.textContent = stamp(e.start);
      name.textContent = defaults[mode];
      meta.textContent = "Трек #" + e.trackId + " · " + decimal(e.start) + " – " + decimal(e.end);
      button.append(t, name, meta);
      button.addEventListener("click", () => selectEvent(e, true));
      $("event-list").append(button);
    }
    const event = selectedEvent();
    const cancelled=ledger.cancelled(decisionKey(event));
    const isDemo=$("sample").value==="positive";
    $("event-why").textContent=isDemo ? scenes[mode].outcome : event.reason;
    $("review-actions").hidden=false;
    const id=decisionKey(event);
    const delta=runChanges.get(id);
    $("decision-note").textContent=cancelled ? "Списание отменено. Эпизод исключён из рейтинга." :
      delta===undefined ? "Эпизод уже учтён. Повторного списания нет." :
      delta ? "За этот эпизод автоматически снято "+delta+" баллов." : "Эпизод учтён. Рейтинг уже достиг нуля.";
    $("keyframe").onclick=()=>inspectFrame(keyTime(event));
    $("confirm").hidden=!cancelled;
    $("reject").hidden=cancelled;
    profile();
    evidencePanel(event);
    draw();
  }
  function keyTime(event) {
    return event.evidence?.neighborReaction?.time ?? event.evidence?.phases?.at(-1)?.t ?? event.start;
  }
  function selectEvent(e, playClip) {
    selectedId = e.id;
    video.pause();
    video.currentTime = playClip ? Math.max(0,e.start-1.1) :
      keyTime(e);
    if (playClip) video.play().catch(() => {});
    review();
  }
  function decide(cancelled) {
    const event=selectedEvent();
    if (!event || busy) return;
    const id=decisionKey(event);
    const before=Number($("rating").textContent);
    ledger.setCancelled(id,cancelled);
    profile();
    if (!cancelled) runChanges.set(id,before-Number($("rating").textContent));
    review();
  }
  function finishBusy() {
    busy = false; $("progress").hidden = true;
    $("analyze").firstElementChild.textContent = "Разобрать запись";
    $("sample").disabled = $("upload").disabled = false;
    $("divider").disabled = $("front").disabled = false;
    syncPlayer();
  }
  async function loadSource() {
    const generation = ++version;
    sourceReady=false;
    video.pause(); video.removeAttribute("src"); video.load();
    finishBusy(); clearReview();
    const custom = $("sample").value === "custom" && uploaded;
    $("custom-controls").hidden = !custom;
    window.JolUpload.source(mode,custom);
    $("front-label").hidden = true;
    $("video-error").hidden = true;
    $("video-source").textContent = custom ? "Своя запись" : "Синтетическая запись";
    $("analysis-status").textContent = custom ? "Файл: " + uploaded.name : "Демонстрационные записи синтетические.";
    $("scenario").value=mode;
    $("video-heading").textContent=scenes[mode].name;
    updateQuiz();
    sourceId = custom ? "" : mode + "-" + $("sample").value;
    uploadFingerprint="";
    profile();
    if (!custom) { $("divider").value = 50; $("front").value = 48; }
    status("Загрузка");
    try {
      if (custom) {
        const fileId=await ledger.fileId(uploaded);
        if (generation!==version) return;
        uploadFingerprint=fileId;
        sourceId="file:"+fileId;
      }
      const src = custom ? objectUrl : await sampleUrl(sourceId);
      if (generation !== version) return;
      video.src = src;
      video.load(); syncPlayer();
    } catch (error) {
      if (generation !== version) return;
      video.removeAttribute("src"); video.load(); syncPlayer();
      $("video-error").hidden = false;
      $("video-error").textContent = error.message;
      status("Ошибка","error");
    }
  }
  function seek(decoder,time) {
    if (Math.abs(decoder.currentTime-time) < .001 && decoder.readyState >= 2 && !decoder.seeking) return Promise.resolve();
    return new Promise((resolve,reject) => {
      const timeout = setTimeout(() => end(new Error("Не удалось прочитать кадр.")), 6000);
      function end(error) {
        clearTimeout(timeout); decoder.removeEventListener("seeked",done); decoder.removeEventListener("error",fail);
        error ? reject(error) : resolve();
      }
      function done() { end(); }
      function fail() { end(new Error("Ошибка декодирования видео.")); }
      decoder.addEventListener("seeked",done); decoder.addEventListener("error",fail);
      decoder.currentTime=time;
    });
  }
  async function analyze() {
    if (!sourceReady || busy || !video.videoWidth || !Number.isFinite(video.duration)) return;
    if (![ $("divider"), $("front") ].every(input => input.reportValidity())) return;
    const generation=++version;
    busy=true; video.pause(); clearReview(); syncPlayer(); status("Анализ", "busy");
    $("sample").disabled = $("upload").disabled = $("divider").disabled = $("front").disabled = true;
    $("progress").hidden=false; $("progress").value=0;
    $("analyze").firstElementChild.textContent="Анализ кадров…";
    $("analysis-status").textContent="Идёт обработка кадров в браузере.";
    const decoder=document.createElement("video");
    try {
      if (!window.JolEngine || (!["hazards","courtyard"].includes(mode) && !window.JolWeights?.[mode])) throw new Error("Модуль анализа не загрузился. Проверьте файлы модели.");
      decoder.preload="auto"; decoder.muted=true;
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>complete(new Error("Не удалось открыть видео для анализа.")),7000);
        function complete(error) {
          clearTimeout(timeout); decoder.onloadeddata=null; decoder.onerror=null;
          error ? reject(error) : resolve();
        }
        decoder.onloadeddata=()=>complete();
        decoder.onerror=()=>complete(new Error("Ошибка декодирования видео."));
        decoder.src=video.currentSrc; decoder.load();
      });
      if (generation!==version) return;
      const engine=window.JolEngine.create(mode,{dividerX:Number($("divider").value)/100,frontY:Number($("front").value)/100});
      const factor=Math.min(640/video.videoWidth,480/video.videoHeight,1);
      sampleCanvas.width=Math.max(1,Math.round(video.videoWidth*factor));
      sampleCanvas.height=Math.max(1,Math.round(video.videoHeight*factor));
      const length=Math.min(video.duration,30), count=Math.max(1,Math.ceil(length*5));
      let output;
      for (let i=0;i<count;i++) {
        const t=Math.min(i/5,Math.max(0,video.duration-.03));
        await seek(decoder,t);
        if (generation!==version) return;
        pixelReader.drawImage(decoder,0,0,sampleCanvas.width,sampleCanvas.height);
        output=engine.push(pixelReader.getImageData(0,0,sampleCanvas.width,sampleCanvas.height),t);
        frames.push({time:t,boxes:output.boxes});
        $("progress").value=(i+1)/count;
      }
      events = output.events;
      analysisComplete = true;
      const example=$("sample").value;
      const quality = example==="custom" ? window.JolUpload.assess(frames,mode,length) : null;
      if (quality && !quality.enough) events=[];
      runChanges=new Map();
      for (const event of events) {
        const id=decisionKey(event), target=owner(event);
        const previous=ledger.entries(target);
        if (previous.some(entry=>entry.id===id)) continue;
        const before=Math.max(0,100-10*previous.filter(entry=>!entry.cancelled).length);
        ledger.register(id,{owner:target,mode,start:event.start,at:Date.now()});
        runChanges.set(id,Math.min(10,before));
      }
      profile();
      if (example!=="custom") {
        comparisonRuns.set(mode+"-"+example,events.length);
        const main=comparisonRuns.get(mode+"-positive"), control=comparisonRuns.get(mode+"-negative");
        $("comparison").hidden=false;
        $("compare").textContent = example==="positive" ? "Сравнить с записью без помехи" : "Сравнить с записью с помехой";
        $("comparison-result").textContent=main!==undefined && control!==undefined ?
          "Найдено эпизодов: с помехой — "+main+", без помехи — "+control+"." : "";
      }
      $("analysis-status").textContent="Обработано кадров: " + count + " · 5 кадров/с · Эпизодов: " + events.length + ".";
      status(quality && !quality.enough ? "Мало данных" : "Проверено", quality && !quality.enough ? "limited" : "");
      if (events.length) selectEvent(events[0],false);
      else {
        if (quality && !quality.enough) {
          emptyReview(quality.title, "По этому фрагменту нельзя сделать вывод о наличии или отсутствии манёвра. Посмотрите показатели наблюдений под видео.");
        } else {
          emptyReview("Помеха не обнаружена",example==="negative" ? scenes[mode].clear+" Баллы сохранены." : "На обработанном фрагменте нет признаков выбранной помехи. Баллы сохранены.");
        }
        evidencePanel();
        video.currentTime=0;
      }
    } catch(error) {
      if (generation!==version) return;
      clearReview(); emptyReview("Не удалось разобрать запись",error.message+" Баллы сохранены.");
      $("analysis-status").textContent = "Анализ остановлен. " + error.message;
      status("Ошибка","error");
    } finally {
      decoder.removeAttribute("src"); decoder.load();
      if (generation===version) {
        finishBusy();
        if (matchMedia("(max-width:760px)").matches) document.querySelector(".inspector").scrollIntoView({block:"start"});
      }
    }
  }
  $("scenario").onchange=()=>{
    mode=$("scenario").value;
    if ($("sample").value!=="custom") $("sample").value="positive";
    try { const url=new URL(location.href);url.searchParams.set("scene",mode);history.replaceState(null,"",url); } catch {}
    loadSource();
  };
  $("sample").onchange=loadSource;
  $("upload").onchange = () => {
    const f=$("upload").files[0];
    if (!f) return;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    uploaded=f; objectUrl=URL.createObjectURL(f); $("divider").value=50;
    let opt=$("sample").querySelector('[value="custom"]');
    if (!opt) { opt=document.createElement("option"); opt.value="custom"; $("sample").append(opt); }
    opt.textContent="Своя запись · "+f.name;
    $("sample").value="custom"; $("upload").value=""; loadSource();
  };
  for (const id of ["divider","front"]) $(id).onchange=() => {
    clearReview(); status("Готово"); $("analysis-status").textContent="Настройки зоны изменены. Запустите анализ снова.";
  };
  $("analyze").onclick=analyze;
  $("compare").onclick=()=>{
    if (busy) return;
    $("sample").value=$("sample").value==="positive" ? "negative" : "positive";
    comparisonTarget=mode+"-"+$("sample").value;
    loadSource();
    $("workbench").scrollIntoView({block:"start"});
  };
  $("replay").onclick=()=>{if(!busy && video.readyState>=2){video.currentTime=0;video.play().catch(()=>{});}};
  const projector=$("projector"), fullscreenButton=$("fullscreen");
  function updateProjector() {
    const active = document.fullscreenElement===projector || projector.classList.contains("theater-mode");
    const label=active ? "Выйти из полноэкранного режима" : "На весь экран";
    fullscreenButton.title=label;
    fullscreenButton.setAttribute("aria-label",label);
    fullscreenButton.setAttribute("aria-pressed",String(active));
    requestAnimationFrame(()=>draw());
  }
  fullscreenButton.onclick=async()=>{
    if (document.fullscreenElement===projector) {
      await document.exitFullscreen();
    } else if (projector.classList.contains("theater-mode")) {
      projector.classList.remove("theater-mode");
    } else {
      try {
        await projector.requestFullscreen();
      } catch {
        projector.classList.add("theater-mode");
      }
    }
    updateProjector();
  };
  document.addEventListener("fullscreenchange",updateProjector);
  document.addEventListener("keydown",e=>{
    if (e.key==="Escape" && document.fullscreenElement===projector) {
      document.exitFullscreen().catch(()=>{}); return;
    }
    if (!projector.classList.contains("theater-mode")) return;
    if (e.key==="Escape") {
      e.preventDefault(); projector.classList.remove("theater-mode");
      fullscreenButton.focus({preventScroll:true}); updateProjector();
    } else if (e.key==="Tab") {
      const controls=projector.querySelectorAll("button:not(:disabled),input:not(:disabled)");
      const first=controls[0], last=controls[controls.length-1];
      if (e.shiftKey && document.activeElement===first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement===last) { e.preventDefault(); first.focus(); }
    }
  });
  new ResizeObserver(()=>draw()).observe($("frame"));
  $("confirm").onclick=()=>decide(false); $("reject").onclick=()=>decide(true);
  $("play").onclick=()=>{if(video.paused)video.play().catch(()=>{});else video.pause();};
  $("timeline").oninput=()=>{video.currentTime=Number($("timeline").value);};
  $("reset").onclick=()=>{
    if (!window.confirm("Сбросить только этот учебный профиль до 100 баллов?")) return;
    ledger.reset(owner()); clearReview(); profile();
    $("analysis-status").textContent="Профиль сброшен. Разберите запись, чтобы выполнить новый расчёт.";
  };
  window.addEventListener("storage",e=>{
    if (ledger.relevant(e.key)) {
      if (selectedEvent() && !ledger.entries(owner()).some(item=>item.id===decisionKey(selectedEvent()))) clearReview();
      if (selectedEvent()) review(); else profile();
    }
  });
  video.addEventListener("loadeddata",()=>{
    if ($("sample").value==="custom" && (!video.videoWidth || !Number.isFinite(video.duration) || video.duration<=0)) {
      showLoadError("Нужна запись с видеодорожкой и известной длительностью. Попробуйте MP4 с видео H.264.");
      return;
    }
    sourceReady=true; status("Готово");syncPlayer();
    const runComparison = comparisonTarget === sourceId;
    comparisonTarget = "";
    if (runComparison) analyze();
  });
  for (const name of ["timeupdate","durationchange","seeked","play","pause"]) video.addEventListener(name,syncPlayer);
  function showLoadError(message) {
    sourceReady=false;
    status("Ошибка","error"); $("video-error").hidden=false;
    const custom=$("sample").value==="custom";
    $("video-error").textContent=message || (custom ? "Браузер не смог прочитать этот файл. Выберите MP4 с видео H.264 или WebM." : "Не удалось открыть запись. Проверьте формат файла или выберите другой источник.");
    if (custom) {
      emptyReview("Файл не открыт", "Выберите другой файл через «Своё видео» или переключитесь на встроенную запись.");
      $("analysis-status").textContent="Анализ не запускался. Нужен файл с поддерживаемым видеокодеком.";
    }
    syncPlayer();
  }
  video.addEventListener("error",()=>showLoadError());
  let paintPending = false;
  function scheduleOverlay() {
    if (paintPending || video.paused || video.ended || !frames.length) return;
    paintPending = true;
    function paint(time) {
      paintPending = false;
      if (video.paused || video.seeking) return;
      draw(time);
      scheduleOverlay();
    }
    if (video.requestVideoFrameCallback) {
      video.requestVideoFrameCallback((_, frame) => paint(frame.mediaTime));
    } else {
      requestAnimationFrame(() => paint(video.currentTime));
    }
  }
  video.addEventListener("playing", scheduleOverlay);
  video.addEventListener("seeked", scheduleOverlay);
  window.addEventListener("resize", () => draw());
  $("about-open").onclick=()=>$("about").showModal(); $("about-close").onclick=()=>$("about").close();
  metricsReport(); profile(); loadSource();
})();
