const gdz=(()=>{
  let catalog,preset;
  const norm=s=>s.toLowerCase().replace(/ё/g,"е").replace(/[,–-]/g,".").replace(/[№\s]/g,"");
  const extra=b=>/^(ru|raketa)\//.test(b[0]);
  const source=b=>b[0].startsWith("ru/")?"GDZ.ru":b[0].startsWith("raketa/")?"ГДЗ Ракета":b[0].startsWith("uchebniki/")?"Решалка":"ГДЗ Топ";
  const url=b=>extra(b)?(b[0].startsWith("ru/")?"https://gdz.ru/":"https://gdz-raketa.ru/")+b[0].split("/").slice(1).join("/")+"/":(source(b)==="Решалка"?"https://reshalka.com/":"https://gdz.top/")+b[0];
  const link=' target="_blank" rel="noopener noreferrer"';
  let mathReady;
  function loadMath(){
    if(!mathReady)mathReady=new Promise(resolve=>{
      const script=document.createElement("script");
      script.src="/assets/katex/katex.min.js";
      script.onload=script.onerror=()=>resolve(window.katex);
      document.head.append(script);
    });
    return mathReady;
  }
  async function drawAnswer(canvas,tokens){
    const math=tokens.some(([k,v])=>k==="text"&&v.includes("$"))?await loadMath():null;
    const decoder=document.createElement("textarea");
    const allowed=new Set("strong b i em u sup sub ol ul li table thead tbody tr th td code".split(" "));
    const body=document.createElement("article");
    body.className="gWork";
    let line=document.createElement("div"),target=line;
    function flush(){
      if(target!==line){target.append(document.createElement("br"));return}
      const text=line.textContent.trim();
      if(text||line.querySelector("img,math")){
        if(/^ответ(?:ы)?(?:\s*[:.−–—]|$)/i.test(text))line.className="gAnswer";
        if(/^[а-яa-z]\)$/i.test(text))line.className="gPart";
        body.append(line);
      }
      target=line=document.createElement("div");
    }
    for(const [type,value] of tokens){
      if(type==="line"){flush();continue}
      if(type==="open"&&allowed.has(value)){
        const child=document.createElement(value);
        target.append(child);target=child;
      }else if(type==="close"&&target!==line&&target.localName===value){
        target=target.parentNode;
      }else if(type==="img"&&/^https:\/\/(?:gdz\.top|reshalka\.com)\//.test(value)){
        const img=new Image();
        img.referrerPolicy="no-referrer";
        img.alt="Иллюстрация к решению";
        img.onerror=()=>img.replaceWith("Не удалось загрузить изображение решения.");
        img.src=value;
        target.append(img);
      }else if(type==="text"){
        decoder.innerHTML=value.replaceAll("<","&lt;");
        const text=decoder.value;
        for(const piece of text.split(/(\$\$[^$]+\$\$|\$[^$\n]+\$)/g)){
          if(piece.startsWith("$")&&piece.endsWith("$")&&piece.length>2){
            const display=piece.startsWith("$$"),n=display?2:1,tex=piece.slice(n,-n);
            const el=document.createElement("span");
            try{
              math.render(tex,el,{output:"mathml",displayMode:display,trust:false,maxExpand:500,maxSize:10,strict:"ignore"});
            }catch{el.textContent=tex}
            target.append(el);
          }else target.append(piece);
        }
      }
    }
    target=line;flush();
    canvas.replaceChildren(body);
  }
  function printedTask(text){
    const lines=text.split("\n").flatMap(s=>s.match(/.{1,60}(?:\s+|$)|.{1,60}/gu)||[]);
    const sheet=document.createElement("canvas");
    sheet.width=1150;sheet.height=Math.min(2400,Math.max(120,50+lines.length*40));
    const ctx=sheet.getContext("2d");
    ctx.fillStyle="white";ctx.fillRect(0,0,sheet.width,sheet.height);
    ctx.fillStyle="black";ctx.font="30px Arial";
    lines.forEach((s,i)=>ctx.fillText(s,24,46+i*40,1100));
    return sheet.toDataURL("image/jpeg",.92);
  }
  async function taskSheet(pictures){
    const images=await Promise.all(pictures.map(async src=>{
      const img=new Image();
      img.src=src;await img.decode();
      return img;
    }));
    const canvas=document.createElement("canvas");
    const width=Math.max(...images.map(i=>i.width)),height=images.reduce((s,i)=>s+i.height,0);
    const scale=Math.min(1,2400/Math.max(width,height));
    canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
    let y=0;
    for(const img of images){ctx.drawImage(img,0,y,img.width*scale,img.height*scale);y+=img.height*scale}
    return canvas.toDataURL("image/jpeg",.92);
  }
  async function solveNumber(b,n,slug,dialog,canvas,render,localTask,selectedSource){
    const msg=text=>{html(canvas,'<div class="gMessage" role="status">'+esc(text)+'</div>')};
    msg("Ищу условие в выбранном издании…");
    let data;
    if(localTask)data={text:localTask,pictures:[]};
    else if(!extra(b))try{
      data=await request("gdz/condition?"+new URLSearchParams({book:b[0],number:n,slug}));
    }catch(error){
      if(!dialog.open)return;
      if(!/^\d{1,5}(?:\.\d{1,5})?[а-яa-z]?$/i.test(norm(n)))throw error;
    }
    if(!data){
      msg("Ищу в интернете · "+b[2]+", "+b[1]+" класс, № "+n+"…");
      data=await request("gdz/web?"+new URLSearchParams({book:b[0],number:n}));
    }
    if(!dialog.open)return;
    if(data.candidates){
      const group=document.createElement("div");
      group.className="gChoices gVariants";
      canvas.replaceChildren("Сверь условие с учебником. Нажми на совпадающее, чтобы решить.",group);
      for(const task of data.candidates){
        const button=document.createElement("button");
        button.textContent=(task.year?task.year+" г. · ":"")+task.source+"\n"+task.text;
        button.onclick=()=>solveNumber(b,n,slug,dialog,canvas,render,task.text,task.source)
          .catch(e=>msg(e.message));
        group.append(button);
      }
      return;
    }
    const foundAt=data.source||selectedSource;
    if(data.options){
      const group=document.createElement("div");
      group.className="gChoices";
      for(const [number,id,note] of data.options){
        const button=document.createElement("button");
        button.textContent="№ "+number+" · "+note;
        button.onclick=()=>render(number,id,0);
        group.append(button);
      }
      canvas.replaceChildren("Уточни раздел задания",group);
      return;
    }
    const photo=!!data.pictures.length;
    if(data.text.length>5900)throw Error("Условие слишком длинное для автоматического разбора.");
    const query=data.text;
    const print=query.replace(/\$/g,"").replace(/(\d+)\\(?:d|t)?frac\{(\d+)\}\{(\d+)\}/g,"($1 + $2/$3)").replace(/\\(?:d|t)?frac\{(\d+)\}\{(\d+)\}/g,"($1/$2)").replace(/\\,/g," ");
    const backup=$("backup").checked;
    const image=photo?await taskSheet(data.pictures):backup?printedTask(print):"";
    if(!dialog.open)return;
    msg("Условие найдено. ИИ решает задание…");
    const title=[b[2],b[1]?b[1]+" класс":"",b[3],b[4]].filter(Boolean).join(" · ");
    const {item,cached,source}=await request("solve",{backup,fromGdz:true,kind:photo?"photo":"text",image,
      query:query||"Условие на иллюстрации из учебника.",book:{title,num:n}});
    if(!dialog.open)return;
    const tokens=item.answer.replace(/\*\*/g,"").split(/\r?\n/).flatMap(s=>[["text",s.trim()],["line"]]);
    await drawAnswer(canvas,tokens);
    const label=document.createElement("small");
    label.className="gAi";
    label.textContent=cached?"Решение ИИ · из истории":(source||"Решение ИИ")+" · проверь вычисления и выводы";
    if(foundAt)label.textContent+=" · Условие с "+foundAt;
    canvas.prepend(label);
    canvas.scrollTop=0;
  }
  function viewSolution(b,row,localTask){
    const dialog=document.createElement("dialog");
    dialog.id="gViewer";
    dialog.setAttribute("aria-labelledby","gHeading");
    html(dialog,'<header class="gBar"><div><small>'+esc(b[2])+' · '+b[1]+' класс</small><strong id="gHeading"></strong></div><button id="gClose" aria-label="Закрыть" autofocus>×</button></header><div id="gCanvas" aria-live="polite"></div>');
    (localTask?$("volumeDetail"):$("gBook")).append(dialog);
    const canvas=dialog.querySelector("#gCanvas"),heading=dialog.querySelector("#gHeading");
    async function render(n,slug,kind){
      heading.textContent=kind?"Страница "+n:"Решение № "+n;
      html(canvas,'<div class="gMessage" role="status">Загружаю решение…</div>');
      try{
        if(extra(b)&&slug){
          const original=document.createElement("a");
          original.href=url(b)+slug;
          original.className="gOriginal";
          original.target="_blank";
          original.rel="noopener noreferrer";
          original.textContent="Открыть на "+source(b)+" ↗";
          canvas.before(original);
          if(kind){
            canvas.textContent="Открой страницу по ссылке выше или выбери номер задания во вкладке «Задания».";
            return;
          }
        }
        const data=slug&&!extra(b)?await request("gdz/solution?book="+encodeURIComponent(b[0])+"&slug="+encodeURIComponent(slug)).catch(err=>{
          if(kind)throw err;
          return null;
        }):null;
        if(!data&&dialog.open)return await solveNumber(b,n,slug,dialog,canvas,render,localTask);
        if(!dialog.open)return;
        if(data.choices){
          canvas.replaceChildren();
          const group=document.createElement("div");
          group.className="gChoices";
          for(const [id,title] of data.choices){
            const button=document.createElement("button");
            button.textContent=title;
            button.onclick=()=>render(title.replace(/^номер\s*/i,"").split(",")[0],id,0);
            group.append(button);
          }
          canvas.append("Выбери задание на странице",group);
          return;
        }
        await drawAnswer(canvas,data.tokens);
        if(!kind&&!data.tokens.some(([k,v])=>k==="text"&&v.trim())){
          const images=[...canvas.querySelectorAll("img")];
          if(images.length)try{await Promise.all(images.map(img=>img.decode()))}
          catch{if(dialog.open)await solveNumber(b,n,slug,dialog,canvas,render)}
        }
        canvas.scrollTop=0;
      }catch(err){
        html(canvas,'<div class="gMessage">'+esc(err.message)+'</div>');
      }
    }
    $("gClose").onclick=()=>dialog.close();
    dialog.onclose=()=>{dialog.remove();$("gNum")?.focus({preventScroll:true})};
    dialog.showModal();
    render(row[0],row[1],row[3]);
  }
  function local(groups){
    const out=[];
    for(const [p,ranges] of Object.entries(groups)){
      if(p==="mapped"){for(const [n,id] of ranges)out.push([n,id,"",0]);continue}
      const isPage=p.startsWith("page-"),part=p.split("-")[1];
      for(const [a,b] of ranges)for(let i=a;i<=b;i++){
        out.push([!isPage&&p?p.replace("-",".")+i:String(i),p+i,isPage&&part?"Часть "+part:"",+isPage]);
      }
    }
    return out;
  }
  async function show(stamp){
    const initial=preset||{};preset=null;
    if(!catalog){
      const res=await fetch("/library/gdz.json");
      if(!res.ok)throw Error("Не удалось открыть список ГДЗ");
      const extraCatalog=await fetch("/library/extra-gdz.json").then(r=>r.ok?r.json():[]).catch(()=>[]);
      catalog=(await res.json()).concat(extraCatalog);
    }
    if(version!==stamp)return;
    let grade=Number(initial.grade||me.grade)||0,limit=24;
    html(page,'<section id="gHome"><div class="bookHead"><h2>ГДЗ по номеру</h2><button class="soft" data-page="books">Все учебники</button></div>'+
      '<p class="fine">Выбери класс и издание. Для GDZ.ru и «ГДЗ Ракеты» открой номер и сверь найденное условие перед решением с ИИ.</p>'+
      '<div id="gGrades" role="group" aria-label="Класс"></div><div class="gFilters"><select aria-label="Предмет" id="gSubject"></select>'+
      '<select aria-label="Источник" id="gSource"><option value="">Все источники</option>'+[...new Set(catalog.map(source))].map(s=>'<option>'+esc(s)+'</option>').join("")+'</select>'+
      '<input type="search" id="gSearch" aria-label="Поиск учебника" placeholder="Автор, учебник или год издания"></div>'+
      '<p class="fine" id="gCount" role="status"></p><div class="library" id="gList"></div><button id="gMore" class="soft">Показать ещё</button></section><section id="gBook" hidden></section>');
    $("gSearch").value=initial.author||"";
    const selected=b=>!$("gSource").value||source(b)===$("gSource").value;
    function draw(){
      const words=$("gSearch").value.toLowerCase().replace(/ё/g,"е").trim().split(/\s+/);
      const sub=$("gSubject").value;
      const matches=catalog.map((b,i)=>({b,i})).filter(({b})=>selected(b)&&(!grade||b[1]===grade)&&(!sub||b[2]===sub)&&words.every(w=>[b[2],b[3],b[4],source(b)].join(" ").toLowerCase().replace(/ё/g,"е").includes(w)));
      matches.sort((a,b)=>Number(extra(a.b))-Number(extra(b.b))||a.b[2].localeCompare(b.b[2],"ru")||Number(!a.b[4].startsWith("Учебник"))-Number(!b.b[4].startsWith("Учебник")));
      $("gCount").textContent=matches.length?"Найдено изданий · "+matches.length:"Нет совпадений. Попробуй другую фамилию или выбери все классы.";
      html($("gList"),matches.slice(0,limit).map(({b,i})=>'<button class="volume" data-gbook="'+i+'"><span class="spine"></span><span class="volumeText"><small>'+b[1]+' кл. · '+esc(b[2])+'</small><b>'+esc(b[3])+'</b><span>'+esc(b[4])+'</span><span>'+source(b)+' ›</span></span></button>').join(""));
      $("gMore").hidden=matches.length<=limit;
    }
    function grades(){
      html($("gGrades"),Array.from({length:12},(_,i)=>'<button data-grade="'+i+'" aria-pressed="'+(grade===i)+'">'+(i||"Все")+'</button>').join(""));
      const prev=$("gSubject").value;
      const subs=[...new Set(catalog.filter(b=>selected(b)&&(!grade||b[1]===grade)).map(b=>b[2]))].sort((a,b)=>a.localeCompare(b,"ru"));
      html($("gSubject"),'<option value="">Все предметы</option>'+subs.map(s=>'<option>'+esc(s)+'</option>').join(""));
      if(subs.includes(prev))$("gSubject").value=prev;
      limit=24;draw();
    }
    $("gGrades").onclick=e=>{if(e.target.dataset.grade!=null){grade=+e.target.dataset.grade;grades()}};
    $("gSource").onchange=grades;
    $("gSubject").onchange=$("gSearch").oninput=()=>{limit=24;draw()};
    $("gMore").onclick=()=>{limit+=24;draw()};
    $("gList").onclick=e=>{
      const btn=e.target.closest("[data-gbook]");
      if(btn)openBook(catalog[btn.dataset.gbook],initial.number||"",btn);
    };
    grades();
  }
  async function openBook(b,num,btn){
    const box=$("gBook"),home=$("gHome"),y=window.scrollY;
    home.hidden=true;box.hidden=false;window.scrollTo(0,0);
    html(box,'<button class="back" id="gBack">‹ К списку ГДЗ</button><p class="fine">'+b[1]+' класс · '+esc(b[2])+'</p><h2>'+esc(b[3])+'</h2><p>'+esc(b[4])+'</p>'+
      '<a class="gOriginal" href="'+esc(url(b))+'"'+link+'>Оглавление · '+source(b)+' ↗</a>'+
      '<div id="gTabs" class="tabs"></div><input id="gNum" type="search" maxlength="60" aria-label="Номер или раздел" placeholder="Введи номер, например 42 или 1.1">'+
      '<p class="fine" id="gStatus" role="status"></p><div id="gHits"></div><button class="soft" id="gNext" hidden>Ещё номера</button>');
    const input=$("gNum");
    $("gBack").onclick=()=>{box.hidden=true;home.hidden=false;btn.focus({preventScroll:true});window.scrollTo(0,y)};
    let items=local(b[5]),kind=items.length&&!items.some(x=>!x[3])?1:0,limit=60,pending=true,partial=true,changed=false;
    function draw(){
      const q=norm(input.value),list=items.filter(x=>x[3]===kind);
      const exact=q?list.filter(x=>norm(x[0])===q):[];
      const hits=exact.length||/^\d/.test(q)?exact:list.filter(x=>!q||norm(x[0]).startsWith(q)||norm(x[2]).includes(q)&&!(/^\d/.test(q)));
      html($("gTabs"),["Задания","Страницы"].map((s,k)=>(!k||items.some(x=>x[3]===k))?'<button data-kindnum="'+k+'" class="'+(k===kind?"on":"")+'">'+s+'</button>':"").join(""));
      $("gStatus").textContent=(pending?"Обновляю оглавление… ":partial?"Доступна часть указателя. ":"")+
        (hits.length?"Найдено · "+hits.length+"  /  "+source(b):pending?"":items.length?"Совпадений нет. Проверь раздел или открой оглавление.":"Открой оглавление по ссылке выше и выбери номер на сайте источника.");
      html($("gHits"),hits.slice(0,limit).map(([n,slug,note])=>'<button data-exercise="'+esc(slug)+'"><b>'+(kind?"Стр. ":"№ ")+esc(n)+'</b>'+(note?'<small>'+esc(note)+'</small>':"")+'</button>').join(""));
      if(!pending&&!hits.length&&!kind&&/^\d{1,6}(?:\.\d{1,5})?[а-яa-z]?$/.test(q)){
        $("gStatus").textContent="Проверю учебник и поищу условие в интернете. Если найду, ИИ решит задание.";
        html($("gHits"),'<button data-lookup="'+esc(q)+'"><b>Найти и решить № '+esc(q)+'</b><small>Без фото</small></button>');
      }
      $("gNext").hidden=hits.length<=limit;
    }
    $("gHits").onclick=e=>{
      const lookup=e.target.closest("[data-lookup]")?.dataset.lookup;
      if(lookup&&!$("gViewer"))return viewSolution(b,[lookup,"","",0]);
      const slug=e.target.closest("[data-exercise]")?.dataset.exercise;
      const rows=items.filter(x=>x[3]===kind);
      const row=rows.find(x=>x[1]===slug);
      if(row&&!$("gViewer"))viewSolution(b,row);
    };
    input.value=num;
    input.oninput=()=>{limit=60;draw()};
    input.onkeydown=e=>{
      if(e.key==="Enter"&&/^\d/.test(norm(input.value))&&$("gHits").childElementCount===1){
        e.preventDefault();
        $("gHits").firstChild.click();
      }
    };
    $("gTabs").onclick=e=>{if(e.target.dataset.kindnum!=null){kind=+e.target.dataset.kindnum;changed=true;limit=60;draw()}};
    $("gNext").onclick=()=>{limit+=60;draw()};
    draw();
    const data=await request("gdz?book="+encodeURIComponent(b[0])).catch(()=>null);
    if($("gNum")!==input||box.hidden)return;
    pending=false;
    if(data?.rows?.length){
      const seen=new Set(data.rows.map(row=>row[1]));
      items=data.rows.concat(items.filter(x=>!seen.has(x[1])));
      partial=false;
      if(!changed)kind=items.some(x=>!x[3])?0:1;
    }
    draw();
  }
  return {show,solveLocal(b,x){
    if(!$("gViewer"))viewSolution(["",b.grades[0],b.title,b.authors,b.pub],[x.num,"","",0],x.task);
  },lookup(grade,author,number){preset={grade,author,number};navigate("gdz")}};
})();
