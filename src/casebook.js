/* These three clips are reviewed by a person. Their chapters are editorial markers. */
(() => {
  "use strict";
  const cases = {
    weave: {
      question: "Что меняется для соседей при перестроениях?",
      context: "Проследите за одной машиной на всём пути между рядами. Оцените, какой промежуток она оставляет перед другими.",
      observations: [
        "Выберите машину, которая первой начнёт менять полосу. Запомните, кто едет рядом.",
        "Проследите каждое пересечение разметки. Движение относительно соседей видно и без спидометра.",
        "Сравните порядок машин и свободное место в рядах в начале и конце записи."
      ],
      seen: "В разборе можно указать последовательность перестроений и положение соседей. Для скорости в км/ч нужен масштаб.",
      unsure: "Для уточнения подойдёт более длинная запись, на которой видны обе соседние полосы до и после манёвра."
    },
    hazards: {
      question: "Что делают машины за остановившимся автомобилем?",
      context: "Следите за машиной с аварийной сигнализацией и теми, кто приближается сзади. Причина остановки по огням неизвестна.",
      observations: [
        "Посмотрите, какая часть полосы свободна и куда движутся следующие машины.",
        "Найдите мигающие огни. Проверьте положение стоящей машины относительно потока.",
        "Проследите, как следующие машины проходят этот участок. Сравните их путь с исходной полосой."
      ],
      seen: "Можно описать, где автомобиль остановился и какие машины его объезжали. Причину остановки выясняют отдельно.",
      unsure: "Дополнительный ракурс должен захватывать автомобиль с аварийкой и путь машин, подъезжающих сзади."
    },
    courtyard: {
      question: "Остаётся ли свободный выезд со двора?",
      context: "Найдите проезд между припаркованными машинами. Проверьте, может ли сосед выехать после появления ещё одного автомобиля.",
      observations: [
        "Проследите исходный путь от припаркованного автомобиля к выезду.",
        "Остановите кадр и посмотрите, где новая машина оказалась относительно этого пути.",
        "Оцените, осталось ли место проехать. Такой двор важно отдельно проверить на доступ для скорой и пожарных."
      ],
      seen: "В разборе можно показать, чей выезд закрыт. Для оценки проезда спецтехники нужны размеры свободного проезда и самой машины.",
      unsure: "Более широкий ракурс покажет оба края проезда и возможный второй выезд."
    }
  };
  const chapters = [
    {label:"До манёвра", range:"0–3 с", at:1},
    {label:"Действие", range:"4–8 с", at:6},
    {label:"Последствие", range:"9–12 с", at:10}
  ];
  const panel = document.getElementById("casebook");
  const video = document.getElementById("case-video");
  const mainVideo = document.getElementById("video");
  const buttons = [...panel.querySelectorAll("[data-case]")];
  const verdicts = [...panel.querySelectorAll("[data-verdict]")];
  const strip = panel.querySelector(".case-chapters");
  const votes = new Map();
  let active, chapter, pendingTime;

  function updateChapter(index) {
    if (index === chapter) return;
    chapter = index;
    Array.from(strip.children).forEach((button,i) => button.setAttribute("aria-pressed",String(i === index)));
    document.getElementById("case-observation").textContent = cases[active].observations[index];
  }
  function updateVote() {
    const answer = votes.get(active);
    verdicts.forEach(button => button.setAttribute("aria-pressed",String(button.dataset.verdict === answer)));
    document.getElementById("case-feedback").textContent = cases[active][answer] || "";
  }
  function select(button) {
    if (active === button.dataset.case) return;
    video.pause();
    active = button.dataset.case;
    chapter = undefined;
    pendingTime = null;
    buttons.forEach(toggle => toggle.setAttribute("aria-pressed",String(toggle === button)));
    document.getElementById("case-question").textContent = cases[active].question;
    document.getElementById("case-context").textContent = cases[active].context;
    document.getElementById("case-error").hidden = true;
    video.setAttribute("aria-label",button.textContent);
    video.preload = "metadata";
    video.src = "data/" + active + ".mp4";
    video.load();
    updateChapter(0);
    updateVote();
  }
  chapters.forEach((item,index) => {
    const button = document.createElement("button");
    button.type = "button";
    const time = document.createElement("span");
    time.textContent = item.range;
    button.append(time,document.createTextNode(item.label));
    button.onclick = () => {
      video.pause();
      pendingTime = item.at;
      if (video.readyState >= 1) {
        video.currentTime = pendingTime;
        pendingTime = null;
      }
      updateChapter(index);
    };
    strip.append(button);
  });
  buttons.forEach(button => button.onclick = () => select(button));
  verdicts.forEach(button => button.onclick = () => {
    votes.set(active,button.dataset.verdict);
    updateVote();
  });
  video.addEventListener("loadedmetadata",() => {
    if (pendingTime !== null) { video.currentTime = pendingTime; pendingTime = null; }
  });
  video.addEventListener("timeupdate",() => {
    if (!video.seeking && pendingTime === null) updateChapter(video.currentTime < 4 ? 0 : video.currentTime < 9 ? 1 : 2);
  });
  video.addEventListener("error",() => { document.getElementById("case-error").hidden = false; });
  video.addEventListener("play",() => mainVideo.pause());
  mainVideo.addEventListener("play",() => video.pause());
  select(buttons[0]);
})();
