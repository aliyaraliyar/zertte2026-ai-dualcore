/* Chapters in these comparison clips mark moments for manual review. */
(() => {
  "use strict";
  const cases = {
    hazards: {
      question: "Что делают машины за остановившимся автомобилем?",
      context: "Сравните верхнюю и нижнюю части ролика в один и тот же момент. Проследите за машиной, подъехавшей к остановившейся сзади.",
      observations: [
        "Сравните исходные положения машин в обоих вариантах.",
        "Найдите мигающие огни. Проверьте положение стоящей машины относительно потока.",
        "Сравните траектории следующих машин там, где кто-то останавливается, и там, где путь свободен."
      ],
      seen: "Можно описать, где автомобиль остановился и какие машины его объезжали. Причину остановки выясняют отдельно.",
      unsure: "Дополнительный ракурс должен захватывать автомобиль с аварийкой и путь машин, подъезжающих сзади."
    },
    courtyard: {
      question: "Остаётся ли свободный выезд со двора?",
      context: "Сравните два варианта одного двора. Проследите, где останавливается машина и может ли сосед выехать со своего места.",
      observations: [
        "Найдите место, откуда сосед собирается выехать, в обеих частях кадра.",
        "Остановите кадр и посмотрите, где новая машина оказалась относительно этого пути.",
        "Сравните, где сосед смог выехать и где путь закрыт. Доступ для скорой и пожарных потребовал бы отдельного замера."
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
