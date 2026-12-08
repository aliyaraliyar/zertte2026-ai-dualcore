/* The same detector handles the public city photograph and locally uploaded frames. */
(() => {
  "use strict";
  const photo = document.getElementById("city-photo");
  const marks = document.getElementById("city-marks");
  const status = document.getElementById("city-status");
  const button = document.getElementById("city-detect");
  const list = document.getElementById("city-list");
  const detail = document.getElementById("city-detail");
  let boxes = [];

  function redraw() {
    const width = marks.clientWidth;
    const height = marks.clientHeight;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    marks.width = Math.round(width * dpr);
    marks.height = Math.round(height * dpr);
    const ctx = marks.getContext("2d");
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.font = "bold 12px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    boxes.forEach((b,i) => {
      const x = b.left*width, y = b.top*height;
      const w = (b.right-b.left)*width, h = (b.bottom-b.top)*height;
      ctx.strokeStyle = "#182822"; ctx.lineWidth = 4; ctx.strokeRect(x,y,w,h);
      ctx.strokeStyle = "#aaf5d6"; ctx.lineWidth = 2; ctx.strokeRect(x,y,w,h);
      const tagWidth = i<9 ? 16 : 22;
      const tagX = Math.min(width-tagWidth,Math.max(0,x));
      const tagY = Math.max(0,y-16);
      ctx.fillStyle = "#123a32"; ctx.fillRect(tagX,tagY,tagWidth,16);
      ctx.fillStyle = "white"; ctx.fillText(String(i+1),tagX+tagWidth/2,tagY+8);
    });
  }

  photo.onload = () => { button.disabled=false; };
  photo.onerror = () => { status.textContent="Не удалось открыть фотографию из комплекта."; };
  photo.src = window.JolAlmatyPhoto;
  new ResizeObserver(redraw).observe(marks.parentElement);
  detail.addEventListener("change", () => {
    boxes = []; list.replaceChildren(); status.textContent = ""; redraw();
  });
  button.addEventListener("click", async () => {
    button.disabled=true;
    detail.disabled=true;
    status.textContent="Идёт локальное распознавание транспорта…";
    boxes=[]; list.replaceChildren(); redraw();
    try {
      boxes = await window.JolVehicleDetector.detect(photo, detail.checked);
      for (const box of boxes) {
        const li=document.createElement("li");
        li.textContent=box.label+" · оценка модели "+Math.round(box.score*100)+"%";
        list.appendChild(li);
      }
      status.textContent=boxes.length ? "Рамок на кадре: "+boxes.length+"."+
        (detail.checked && boxes.length > 1 ? " Соседние участки иногда отмечают одну машину дважды." : "") : "Модель не отметила транспорт на этом кадре.";
      redraw();
    } catch {
      status.textContent="Распознавание не удалось. Проверьте, что архив распакован полностью, и попробуйте снова.";
    } finally {
      button.disabled=false;
      detail.disabled=false;
    }
  });
})();
