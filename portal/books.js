// Static bibliographic index and licensed open tasks. School additions live in D1.
const shelf=(()=>{
  let index, records=[],selected=null,limit=24,revision=0;
  let filters={query:"",grade:"",subject:"",source:""};
  const cache=new Map();
  const sources={line:"Серия учебников",fpu:"Перечень 2025",archive:"Архив",training:"Практика",rach:"Задачник",school:"Школьная база"};
  const norm=s=>String(s||"").toLowerCase().replace(/ё/g,"е").replace(/[^a-zа-я0-9]+/g," ").trim();
  const nums=/(?:№|#|§|номер(?:а)?|упр(?:ажнение)?\.?|задач[аи]?|задание)\s*[:.]?\s*(\d+(?:[.-]\d+)?[а-яa-z]?)/i;
  const grades=/(?:^|\s)(1[01]|[1-9])\s*(?:-?(?:й|ый)\s*)?(?:кл\.?|класс[аеу]?)(?=\s|$|[,;])/i;
  function parse(raw){
    let number=raw.match(nums)?.[1]||"",grade=raw.match(grades)?.[1]||"";
    let rest=raw.replace(nums," ").replace(grades," ")
      .replace(/(?:стр(?:аница|анице)?\.?|часть|ч\.)\s*\d+|\d+\s*(?:-я\s*)?часть|\b(?:19|20)\d\d\b/gi," ");
    if(!grade&&/[а-яa-z]/i.test(rest)){
      const m=rest.match(/(?:^|\s)(1[01]|[1-9])(?=\s|$)/);
      if(m){grade=m[1];rest=rest.replace(m[0]," ")}
    }
    if(!number&&/(?:^|\s)\d+[а-яa-z]?$/i.test(rest.trim())){
      number=rest.trim().split(/\s+/).pop();rest=rest.trim().slice(0,-number.length);
    }
    const words=norm(rest).split(" ").filter(t=>t.length>1&&!["гдз","учебник","класс","реши","по","из","для","под","ред","автор","мне","найди","год","часть","стр"].includes(t));
    return {number,grade,words};
  }
  const short=b=>b.title.split(/[:;]/)[0].slice(0,100);
  const caption=b=>[short(b),b.grades.length?b.grades.join(", ")+" кл.":"",b.authors].filter(Boolean).join(" · ");
  const opts=arr=>arr.map(([k,t])=>'<option value="'+esc(k)+'">'+esc(t)+'</option>').join("");
  async function load(name){
    if(!cache.has(name))cache.set(name,fetch("/library/"+name+".json").then(r=>{
      if(!r.ok)throw Error("Не удалось открыть каталог. Повтори попытку.");
      return r.json();
    }).catch(e=>{cache.delete(name);throw e}));
    return cache.get(name);
  }
  function prepare(b){
    b.key=norm([b.subject,b.title,b.authors,b.pub,b.ref].join(" "));
    return b;
  }
  async function list(){
    if(!index)index=(await load("catalog")).map(prepare);
    return index;
  }
  function rank(b,p){
    if(p.grade&&b.grades.length&&!b.grades.includes(Number(p.grade)))return -1;
    let score=0;
    for(const word of p.words){
      if(!b.key.includes(word))return -1;
      score+=norm(b.authors).includes(word)?6:2;
    }
    if(p.grade&&b.grades.length)score+=b.grades.length===1?10:4;
    return score+(b.source==="school"?9:b.source==="archive"?0:b.source==="fpu"?3:2);
  }
  const numberKey=x=>String(x||"").trim().replace(/^(?:№|#|§|упр\.?|задание|номер)\s*/i,"").trim().toLowerCase();
  const sourceLink=b=>b.source==="rach"?'<a href="https://ru.wikisource.org/wiki/1001_задача_для_умственного_счета_(Рачинский)" target="_blank" rel="noopener">С. А. Рачинский · Викитека</a>':b.ref?'<a href="https://www.garant.ru/products/ipo/prime/doc/412310704/" target="_blank" rel="noopener">Приказ № 495 · '+esc(b.ref)+'</a>':esc(sources[b.source]);
  function render(){
    const p=parse(filters.query);
    if(filters.grade)p.grade=filters.grade;
    const matches=records.filter(b=>(!filters.subject||filters.subject===b.subject)&&
       (!filters.source||(filters.source==="ready"?b.count:b.source===filters.source)))
      .map(b=>({b,score:rank(b,p)})).filter(x=>x.score>=0);
    if(p.words.length||p.grade||p.number)matches.sort((x,y)=>y.score-x.score);
    if(p.number)matches.sort((x,y)=>Number(!!y.b.count)-Number(!!x.b.count));
    const number=p.number;
    $("summaryBooks").textContent="Найдено: "+matches.length+(number?"  ·  № "+number+" — выбери издание":"");
    const rows=matches.slice(0,limit).map(({b})=>{
      const tag=b.count?(b.source==="training"?"Заданий":"С ответами")+" · "+b.count:sources[b.source];
      return '<button class="volume" data-book="'+b.id+'"><span class="spine"></span><span class="volumeText"><small>'+esc(tag)+(b.grades.length?"  /  "+b.grades.join(", ")+" кл.":"")+'</small><b>'+esc(b.source==="training"?"Практика · "+b.title:b.title)+'</b><span>'+esc(b.authors)+'</span></span><span class="arr">›</span></button>';
    });
    html($("volumes"),rows.join(""));
    $("moreBooks").hidden=matches.length<=limit;
    $("emptyBooks").hidden=!!rows.length;
  }
  async function show(data,stamp){
    const base=await list();
    if(stamp!==version)return;
    const own=data.bundle.books.map((b,i)=>prepare({...b,id:"own"+i,grades:[],source:"school",count:b.exercises.length}));
    records=[...own,...base];
    const subjects=[...new Set(records.map(b=>b.subject))].sort((a,b)=>a.localeCompare(b,"ru"));
    const form='<div class="bookHead"><h2>Учебники</h2><button class="soft" data-page="gdz">ГДЗ по номеру</button><button class="primary" data-photo-book>Решить по фото</button></div>'+
      '<div class="fine">Ищи по фамилии, классу и номеру. Если в каталоге есть только описание книги, добавь фото страницы или текст задания.</div>'+
      '<input type="search" id="search" aria-label="Учебник, автор или номер" placeholder="Например, Виленкин 5 класс № 123" maxlength="160">'+
      '<div class="selectors"><select aria-label="Класс" id="bookGrade"><option value="">Все классы</option>'+opts(Array.from({length:11},(_,i)=>[String(i+1),(i+1)+" класс"]))+'</select>'+
      '<select aria-label="Предмет" id="bookSubject"><option value="">Все предметы</option>'+opts(subjects.map(x=>[x,x]))+'</select>'+
      '<select aria-label="Источник" id="bookSource">'+opts([["","Все источники"],["ready","С заданиями"],["school","Школьная база"],["training","Практика"],["line","Серии"],["fpu","Перечень 2025"],["archive","Архив"]])+'</select>'+
      '<button class="soft" id="clearBooks">Сбросить</button></div><p class="fine" id="summaryBooks" aria-live="polite"></p>'+
      '<div id="volumes"></div><p id="emptyBooks" hidden>Такого издания не нашлось. Уточни автора или загрузи фото задания.</p><button class="soft" id="moreBooks">Показать ещё</button>'+
      '<p class="fine">Каталог изданий по <a href="https://www.garant.ru/products/ipo/prime/doc/412310704/" target="_blank" rel="noopener">приказу № 495 от 26.06.2025</a>, включая архив. В разделе «Практика» своя нумерация.</p>';
    html(page,'<div id="libraryHome">'+form+'</div><div id="volumeDetail" hidden></div>');
    for(const [id,key] of Object.entries({search:"query",bookSubject:"subject",bookGrade:"grade",bookSource:"source"})){
      $(id).value=filters[key];
      $(id).oninput=()=>{filters[key]=$(id).value;limit=24;render()};
    }
    $("clearBooks").onclick=()=>{for(const id of ["search","bookSubject","bookGrade","bookSource"])$(id).value="";filters={query:"",grade:"",subject:"",source:""};limit=24;render()};
    $("moreBooks").onclick=()=>{limit+=24;render()};
    render();
  }
  async function detail(b,number=""){
    const id=++revision,box=$("volumeDetail");
    $("libraryHome").hidden=true;box.hidden=false;
    html(box,'<button class="back" id="backBooks">‹ Все учебники</button><div class="fine">'+sourceLink(b)+'</div><h2>'+esc(b.title)+'</h2><p>'+esc(b.authors)+'</p><p class="fine">'+esc(b.pub||"")+'</p>'+
      '<div class="bookLine"><input id="bookNumber" type="search" placeholder="Номер задания" maxlength="30" aria-label="Номер задания"><button class="soft" id="toGdz">Найти ГДЗ</button><button class="primary" data-from-book="photo">По фото</button><button class="soft" data-from-book="text">Ввести текст</button></div>'+
      '<div id="bookRows" aria-live="polite">Загрузка…</div>');
    $("backBooks").onclick=()=>{revision++;box.hidden=true;$("libraryHome").hidden=false;$("search").focus()};
    $("bookNumber").value=number;
    $("toGdz").onclick=()=>gdz.lookup(b.grades[0],(b.authors||"").match(/[А-ЯЁ][а-яё-]{2,}/)?.[0]||"",$("bookNumber").value);
    box.querySelectorAll("[data-from-book]").forEach(el=>el.onclick=()=>begin(b,numberKey($("bookNumber").value),el.dataset.fromBook));
    window.scrollTo(0,0);
    try{
      const data=b.exercises|| (b.count?await load(b.id):[]);
      if(id!==revision||!box.isConnected)return;
      let max=24;
      const draw=()=>{
        const n=numberKey($("bookNumber").value);
        const tasks=data.filter(x=>!n||numberKey(x.num)===n);
        if(!tasks.length){
          html($("bookRows"),'<p class="card">'+(data.length?'Этого номера нет в базе. ':'Для этого издания есть только описание. ')+'Нажми «Найти ГДЗ» и выбери издание. Если готового ответа нет, ИИ попробует решить по найденному условию.</p>');
          return;
        }
        html($("bookRows"),tasks.slice(0,max).map((x,i)=>'<details class="card" '+(n&&tasks.length===1?"open":"")+'><summary>№ '+esc(x.num)+' · '+esc(x.topic||x.task.slice(0,72))+'</summary><p class="answer">'+esc(x.task)+'</p>'+(x.solutionText?'<p class="answer"><b>Ответ из сборника</b><br>'+format(x.solutionText)+'</p>':'')+'<button class="soft explain" data-ex="'+i+'">Разобрать с ИИ</button></details>').join("")+(tasks.length>max?'<button class="soft" id="moreTasks">Показать ещё</button>':""));
        if($("moreTasks"))$("moreTasks").onclick=()=>{max+=24;draw()};
        box.querySelectorAll("[data-ex]").forEach(el=>el.onclick=()=>{
          const x=tasks[Number(el.dataset.ex)];
          if(x.task&&!x.solutionText)return gdz.solveLocal(b,x);
          begin(b,x.num,"text",x.task);
        });
      };
      $("bookNumber").oninput=()=>{max=24;draw()};draw();
    }catch(e){if(id===revision&&box.isConnected)$("bookRows").textContent=e.message}
  }
  function begin(book,number,m,text=""){
    if(busy)return toast("Дождись решения текущего задания.");
    lesson=topic=null;
    selected=book?{book,number}:null;
    shot="";$("shot").removeAttribute("src");$("preview").hidden=true;$("drop").hidden=false;
    navigate("solve");setMode(m);
    if(text)$("query").value=text;
    if(m==="text")$("query").focus();
    document.querySelector(".composer").scrollIntoView({block:"nearest"});
  }
  function chip(){
    if(!selected||mode==="offline")return;
    $("chosen").hidden=false;
    html($("chosen"),'<button class="back" id="changeBook">‹ '+esc(caption(selected.book))+(selected.number?" · № "+esc(selected.number):"")+'</button><button aria-label="Убрать учебник" id="resetLesson">×</button>');
    $("changeBook").onclick=()=>open(selected.book.id,selected.number);
    $("resetLesson").onclick=()=>{if(!busy){selected=null;setMode(mode)}};
  }
  async function open(id,number){
    await navigate("books");
    if(current!=="books"||!$("libraryHome"))return;
    const book=records.find(b=>b.id===id);
    if(book)await detail(book,number);
  }
  document.addEventListener("click",e=>{
    const b=e.target.closest("button");if(!b)return;
    if(b.dataset.book)detail(records.find(x=>x.id===b.dataset.book),parse(filters.query).number);
    if("photoBook" in b.dataset)begin(null,"","photo");
    if("shelfSubject" in b.dataset){filters={query:"",subject:b.dataset.shelfSubject,grade:"",source:""};navigate("books")}
    if("recognized" in b.dataset)lookup(b.dataset.recognized);
  });
  async function lookup(q){
    filters={query:q,subject:"",grade:"",source:""};limit=24;
    await navigate("books");
    if(current!=="books"||!$("libraryHome"))return;
    const p=parse(q);
    const hits=records.filter(b=>rank(b,p)>=0&&b.source!=="archive");
    if(hits.length===1&&p.words.length)await detail(hits[0],p.number);
    else if(p.words.length&&hits.some(b=>b.source==="rach")&&p.words.some(t=>t.startsWith("рачинск")))await detail(records.find(b=>b.source==="rach"),p.number);
  }
  function reference(q){
    if(selected||mode!=="text"||q.length>110||/[=?+*/]/.test(q))return false;
    return /^(?:№|#|номер|упр\.?|задание)?\s*\d+[а-я]?$/i.test(q)||((nums.test(q)||grades.test(q))&&q.trim().split(/\s+/).length<=9&& !/\b\d+\s*[–-]\s*\d+\b/.test(q));
  }
  function suggest(item){
    if(mode!=="photo"||selected)return;
    const line=item.answer.split("\n")[0].replace(/[\x60*#]/g,"").trim();
    const q=/^Источник\s*:/i.test(line)?line.replace(/^Источник\s*:\s*/i,"").slice(0,135):"";
    const base=/не (вид|указ|определ)|неизвест/i.test(q)?"":q.split("№")[0].trim();
    const numbers=[...new Set(Array.from(item.answer.matchAll(/№\s*(\d+(?:[.-]\d+)?[а-яa-z]?)/gi),x=>x[1]))].slice(0,20);
    if(!base&&!numbers.length)return;
    const choices=numbers.length>1?numbers.map(n=>'<button class="soft" data-recognized="'+esc(base+" № "+n)+'">№ '+esc(n)+'</button>').join(""):"";
    const ref=numbers.length===1?base+" № "+numbers[0]:base;
    result.insertAdjacentHTML("afterbegin",'<div class="methods recognized"><button class="back" data-recognized="'+esc(ref)+'">'+(base?"Найти в учебниках":"Выбрать учебник")+(ref?" · "+esc(ref):"")+' ›</button>'+choices+'</div>');
  }
  return {show,chip,lookup,reference,suggest,fromPaste(){
    if($("volumeDetail")&&!$("volumeDetail").hidden)$("volumeDetail").querySelector('[data-from-book="photo"]').click();
    else begin(null,"","photo");
  },clear(){selected=null},
    key:()=>selected?selected.book.id+":"+selected.number:"",
    context:()=>selected&&mode!=="offline"?{title:caption(selected.book).slice(0,240),num:selected.number}:null};
})();
