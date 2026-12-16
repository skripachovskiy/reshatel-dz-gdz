const gdz=(()=>{
  let catalog,preset;
  const norm=s=>s.toLowerCase().replace(/ё/g,"е").replace(/[,–-]/g,".").replace(/[№\s]/g,"");
  const source=b=>b[0].startsWith("uchebniki/")?"Решалка":"ГДЗ Топ";
  const url=b=>(source(b)==="Решалка"?"https://reshalka.com/":"https://gdz.top/")+b[0];
  const link=' target="_blank" rel="noopener noreferrer"';
  function viewSolution(b,row,rows){
    const dialog=document.createElement("dialog");
    dialog.id="gViewer";
    dialog.setAttribute("aria-labelledby","gHeading");
    html(dialog,'<div class="gBar"><div><small>'+esc(b[2])+' · '+b[1]+' класс · '+source(b)+'</small><strong id="gHeading"></strong></div><button id="gClose" aria-label="Закрыть" autofocus>×</button></div>'+
      '<div id="gCanvas"><span role="status">Загружаю решение…</span></div>'+
      '<div class="gBar"><button id="gPrev">‹ Назад</button><button id="gRetry">Обновить</button><button id="gForward">Далее ›</button></div>');
    $("gBook").append(dialog);
    let at=rows.indexOf(row),revision=0;
    async function render(){
      const token=++revision,[n,slug,,kind]=rows[at];
      $("gHeading").textContent=kind?"Страница "+n:"Решение № "+n;
      $("gPrev").disabled=at===0;
      $("gForward").disabled=at===rows.length-1;
      const canvas=$("gCanvas");
      html(canvas,'<span role="status">Загружаю решение…</span>');
      let anchor="task-snapshot";
      if(!b[0].startsWith("uchebniki/")){
        const data=await request("gdz/anchor?book="+encodeURIComponent(b[0])+"&slug="+encodeURIComponent(slug)).catch(()=>null);
        anchor=data?.anchor||"first_switcher";
      }
      if(!dialog.open||revision!==token)return;
      const frame=document.createElement("iframe");
      frame.title=$("gHeading").textContent+" · "+source(b);
      frame.referrerPolicy="no-referrer";
      frame.setAttribute("sandbox","allow-same-origin");
      frame.src=url(b)+"/"+slug+"#"+anchor;
      frame.onload=()=>frame.classList.add("ready");
      canvas.append(frame);
      setTimeout(()=>{
        if(dialog.open&&revision===token&&!frame.classList.contains("ready"))
          canvas.firstChild.textContent="Источник долго отвечает. Попробуй обновить решение.";
      },12000);
    }
    $("gClose").onclick=()=>dialog.close();
    $("gPrev").onclick=()=>{if(at>0){at--;render()}};
    $("gForward").onclick=()=>{if(at+1<rows.length){at++;render()}};
    $("gRetry").onclick=render;
    dialog.onclose=()=>{dialog.remove();$("gNum")?.focus({preventScroll:true})};
    dialog.showModal();
    render();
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
      catalog=await res.json();
    }
    if(version!==stamp)return;
    let grade=Number(initial.grade||me.grade)||0,limit=24;
    html(page,'<section id="gHome"><div class="bookHead"><h2>ГДЗ по номеру</h2><button class="soft" data-page="books">Все учебники</button></div>'+
      '<p class="fine">Выбери класс и издание. Нажми на номер, чтобы увидеть решение здесь.</p>'+
      '<div id="gGrades" role="group" aria-label="Класс"></div><div class="gFilters"><select aria-label="Предмет" id="gSubject"></select>'+
      '<input type="search" id="gSearch" aria-label="Поиск учебника" placeholder="Автор, учебник или год издания"></div>'+
      '<p class="fine" id="gCount" role="status"></p><div class="library" id="gList"></div><button id="gMore" class="soft">Показать ещё</button></section><section id="gBook" hidden></section>');
    $("gSearch").value=initial.author||"";
    function draw(){
      const words=$("gSearch").value.toLowerCase().replace(/ё/g,"е").trim().split(/\s+/);
      const sub=$("gSubject").value;
      const matches=catalog.map((b,i)=>({b,i})).filter(({b})=>(!grade||b[1]===grade)&&(!sub||b[2]===sub)&&words.every(w=>[b[2],b[3],b[4],source(b)].join(" ").toLowerCase().replace(/ё/g,"е").includes(w)));
      matches.sort((a,b)=>a.b[2].localeCompare(b.b[2],"ru")||Number(!a.b[4].startsWith("Учебник"))-Number(!b.b[4].startsWith("Учебник")));
      $("gCount").textContent=matches.length?"Найдено изданий · "+matches.length:"Нет совпадений. Попробуй другую фамилию или выбери все классы.";
      html($("gList"),matches.slice(0,limit).map(({b,i})=>'<button class="volume" data-gbook="'+i+'"><span class="spine"></span><span class="volumeText"><small>'+b[1]+' кл. · '+esc(b[2])+'</small><b>'+esc(b[3])+'</b><span>'+esc(b[4])+'</span><span>'+source(b)+' ›</span></span></button>').join(""));
      $("gMore").hidden=matches.length<=limit;
    }
    function grades(){
      html($("gGrades"),Array.from({length:12},(_,i)=>'<button data-grade="'+i+'" aria-pressed="'+(grade===i)+'">'+(i||"Все")+'</button>').join(""));
      const prev=$("gSubject").value;
      const subs=[...new Set(catalog.filter(b=>!grade||b[1]===grade).map(b=>b[2]))].sort((a,b)=>a.localeCompare(b,"ru"));
      html($("gSubject"),'<option value="">Все предметы</option>'+subs.map(s=>'<option>'+esc(s)+'</option>').join(""));
      if(subs.includes(prev))$("gSubject").value=prev;
      limit=24;draw();
    }
    $("gGrades").onclick=e=>{if(e.target.dataset.grade!=null){grade=+e.target.dataset.grade;grades()}};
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
    let items=local(b[5]),kind=items.some(x=>!x[3])?0:1,limit=60,pending=true,partial=true,changed=false;
    function draw(){
      const q=norm(input.value),list=items.filter(x=>x[3]===kind);
      const exact=q?list.filter(x=>norm(x[0])===q):[];
      const hits=exact.length||/^\d/.test(q)?exact:list.filter(x=>!q||norm(x[0]).startsWith(q)||norm(x[2]).includes(q)&&!(/^\d/.test(q)));
      html($("gTabs"),["Задания","Страницы"].map((s,k)=>items.some(x=>x[3]===k)?'<button data-kindnum="'+k+'" class="'+(k===kind?"on":"")+'">'+s+'</button>':"").join(""));
      $("gStatus").textContent=(pending?"Обновляю оглавление… ":partial?"Доступна часть указателя. ":"")+
        (hits.length?"Найдено · "+hits.length+"  /  "+source(b):pending?"":items.length?"Совпадений нет. Проверь раздел или открой оглавление.":"Открой оглавление по ссылке выше и выбери номер на сайте источника.");
      html($("gHits"),hits.slice(0,limit).map(([n,slug,note])=>'<button data-exercise="'+esc(slug)+'"><b>'+(kind?"Стр. ":"№ ")+esc(n)+'</b>'+(note?'<small>'+esc(note)+'</small>':"")+'</button>').join(""));
      $("gNext").hidden=hits.length<=limit;
    }
    $("gHits").onclick=e=>{
      const slug=e.target.closest("[data-exercise]")?.dataset.exercise;
      const rows=items.filter(x=>x[3]===kind);
      const row=rows.find(x=>x[1]===slug);
      if(row&&!$("gViewer"))viewSolution(b,row,rows);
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
      if(!changed&&items.some(x=>!x[3]))kind=0;
    }
    draw();
  }
  return {show,lookup(grade,author,number){preset={grade,author,number};navigate("gdz")}};
})();
