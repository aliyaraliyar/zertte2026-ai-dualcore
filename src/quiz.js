/* Optional practice. Answers are independent of the driver's incident ledger. */
(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  function create() {
    const views=new Map();
    function render(ctx) {
      const list=window.JolQuestions[ctx.mode];
      if (!views.has(ctx.source)) views.set(ctx.source,{index:0,answers:new Map()});
      const view=views.get(ctx.source), index=view.index, entry=list[index];
      const waiting=entry.live && !ctx.done;
      const question=entry.live && !waiting ? entry.live(ctx) : entry;
      const key=JSON.stringify([index,question.answers,question.correct]);
      const choice=view.answers.get(key);
      $("quiz-progress").textContent=ctx.modeNames[ctx.mode]+" · Вопрос "+(index+1)+" из "+list.length;
      $("quiz-title").textContent=question.title;
      $("quiz-answers").replaceChildren();
      $("quiz-review").hidden=true;
      $("quiz-feedback").textContent=waiting ? "Разберите текущую запись. Варианты появятся после подсчёта." : "";
      if (!waiting) {
        question.answers.forEach((answer,i)=>{
          const button=document.createElement("button");
          button.type="button";button.textContent=answer;
          button.setAttribute("aria-pressed",String(choice===i));
          button.onclick=()=>{view.answers.set(key,i);render(ctx);$("quiz-answers").children[i].focus({preventScroll:true});};
          $("quiz-answers").append(button);
        });
        if (choice!==undefined) {
          $("quiz-feedback").textContent=(choice===question.correct ? "Верно. " : "")+question.feedback[choice];
          const time=question.target==="gap" ? ctx.evidence?.followingGap?.time :
            ctx.evidence?.phases?.find(p=>p.key===question.target)?.t;
          if (Number.isFinite(time)) {
            $("quiz-review").hidden=false;
            $("quiz-review").textContent="Посмотреть кадр · "+ctx.timeLabel(time);
            $("quiz-review").onclick=()=>ctx.jump(time);
          }
        }
      }
      $("quiz-prev").disabled=index===0;
      $("quiz-next").disabled=index===list.length-1;
      $("quiz-prev").onclick=()=>{view.index--;render(ctx);};
      $("quiz-next").onclick=()=>{view.index++;render(ctx);};
    }
    return {render};
  }
  window.JolQuiz={create};
})();
