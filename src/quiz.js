/* Local participant score. Each question owns exactly one first-attempt record. */
(() => {
  "use strict";
  const bank = window.JolQuestions;
  const prefix = "jol.participant.first.v1.";
  const points = 5;
  const modes = Object.keys(bank);
  const questionId = (mode,index) => mode+"."+(bank[mode][index].id || index);
  const total = modes.reduce((sum,mode)=>sum+bank[mode].length,0);
  const $ = id=>document.getElementById(id);
  function create() {
    const records=new Map(), views=new Map();
    let current=null, durable=true, confirming=false;
    function valid(value) {
      return value && typeof value.granted==="boolean" && Number.isInteger(value.choice)
        && value.choice>=0 && value.choice<3 && typeof value.variant==="string";
    }
    function read(id) {
      if (!durable) return records.get(id);
      try {
        const raw=localStorage.getItem(prefix+id);
        if (raw===null) records.delete(id);
        else {
          const stored=JSON.parse(raw);
          if (valid(stored)) records.set(id,stored);
        }
      } catch { durable=false; }
      return records.get(id);
    }
    function firstAttempt(id,variant,choice,correct) {
      if (read(id)) return;
      const record={variant,choice,granted:choice===correct};
      if (durable) {
        try { localStorage.setItem(prefix+id,JSON.stringify(record)); }
        catch { durable=false; }
      }
      records.set(id,record);
    }
    function score() {
      let answered=0, correct=0;
      const breakdown={};
      for (const mode of modes) {
        const stats={answered:0,correct:0,missed:[]};
        bank[mode].forEach((_,index)=>{
          const entry=read(questionId(mode,index));
          if (!entry) return;
          stats.answered++;
          if (entry.granted) stats.correct++;
          else stats.missed.push(index+1);
        });
        breakdown[mode]=stats;answered+=stats.answered;correct+=stats.correct;
      }
      return {answered,correct,breakdown};
    }
    function scoreboard() {
      const result=score();
      $("quiz-score").textContent=result.correct*points+" / "+total*points;
      $("quiz-counter").textContent="Отвечено "+result.answered+" из "+total;
      $("quiz-meter").value=result.answered;$("quiz-meter").max=total;
      $("quiz-summary-title").textContent=result.answered===total ? "Итог участника" : "Мой результат";
      $("quiz-summary-text").textContent="Верных первых ответов: "+result.correct+" из "+result.answered+
        ". Осталось вопросов: "+(total-result.answered)+".";
      $("quiz-summary-list").replaceChildren(...modes.map(mode=>{
        const stats=result.breakdown[mode], li=document.createElement("li");
        const label=current.modeNames[mode];
        li.textContent=label+" — "+stats.correct*points+" из "+bank[mode].length*points+" баллов"+
          (stats.missed.length ? ". Повторите вопросы "+stats.missed.join(", ")+ "." : ".");
        return li;
      }));
      $("quiz-save-note").textContent=durable ? "Результат сохранён в этом браузере." :
        "Хранилище браузера недоступно. Результат хранится до закрытия страницы.";
      $("quiz-reset").disabled=result.answered===0;
      $("quiz-reset-confirm").hidden=!confirming;
    }
    function reset() {
      for (const mode of modes) bank[mode].forEach((_,i)=>{
        try {localStorage.removeItem(prefix+questionId(mode,i));} catch {durable=false;}
      });
      records.clear(); views.clear(); confirming=false;
      render(current);
    }
    function render(ctx) {
      current=ctx;
      const {mode,source,evidence}=ctx;
      const list=bank[mode];
      if (!views.has(source)) views.set(source,{index:0,choices:new Map()});
      const view=views.get(source), index=view.index;
      const entry=list[index], waiting=Boolean(entry.live && !ctx.done);
      const q=entry.live && !waiting ? entry.live(ctx) : entry;
      const id=questionId(mode,index);
      const variant=waiting ? "" : JSON.stringify([q.title,q.answers,q.correct]);
      const first=read(id), picked=view.choices.get(id+variant);
      const same=first?.variant===variant;
      const choice=picked ?? (same ? first.choice : undefined);
      const phase=q.target==="gap" ? evidence?.followingGap : evidence?.phases.find(p=>p.key===q.target);
      const time=q.target==="gap" ? phase?.time : phase?.t;
      $("quiz-progress").textContent="Вопрос "+(index+1)+" из "+list.length+" · "+ctx.modeNames[mode];
      $("quiz-title").textContent=q.title;
      $("quiz-answers").replaceChildren();
      if (!waiting) q.answers.forEach((answer,i)=>{
        const button=document.createElement("button");
        button.type="button";button.textContent=answer;
        button.setAttribute("aria-pressed",String(choice===i));
        button.onclick=()=>{
          firstAttempt(id,variant,i,q.correct);view.choices.set(id+variant,i);
          render(current);$("quiz-answers").children[i].focus({preventScroll:true});
        };
        $("quiz-answers").append(button);
      });
      let feedback=waiting ? "Запустите анализ текущей записи. Варианты появятся после подсчёта измерений." :
        first && !same ? "За этот вопрос уже учтён первый ответ. На этой записи можно потренироваться." : "Выберите ответ.";
      if (!waiting && choice!==undefined) {
        feedback=(choice===q.correct ? "Верно. " : "Разбор ответа. ")+q.feedback[choice];
        if (Number.isFinite(time)) {
          feedback+=" В этой записи: "+(phase.label || "Промежуток до машины сзади").toLowerCase()+" — "+ctx.timeLabel(time)+".";
        }
      }
      $("quiz-feedback").textContent=feedback;
      $("quiz-first").textContent=first ? "Первый ответ учтён · "+(first.granted ? "+5 баллов" : "0 баллов") : "";
      $("quiz-first").hidden=!first;
      const frameButton=$("quiz-review");
      frameButton.hidden=waiting || choice===undefined || !Number.isFinite(time);
      frameButton.textContent=frameButton.hidden ? "" : "Посмотреть кадр · "+ctx.timeLabel(time);
      frameButton.onclick=frameButton.hidden ? null : ()=>ctx.jump(time);
      $("quiz-prev").disabled=index===0;$("quiz-next").disabled=index===list.length-1;
      $("quiz-prev").onclick=()=>{view.index=Math.max(0,index-1);render(current);};
      $("quiz-next").onclick=()=>{view.index=Math.min(list.length-1,index+1);render(current);};
      $("quiz-reset").onclick=()=>{confirming=true;scoreboard();$("quiz-cancel").focus();};
      $("quiz-cancel").onclick=()=>{confirming=false;scoreboard();$("quiz-reset").focus();};
      $("quiz-clear").onclick=reset;
      scoreboard();
    }
    window.addEventListener("storage",event=>{
      if (current && (event.key===null || event.key.startsWith(prefix))) {
        views.clear();confirming=false;render(current);
      }
    });
    return {render};
  }
  window.JolQuiz={create};
})();
