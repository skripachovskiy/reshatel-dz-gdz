const $=id=>document.getElementById(id);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const format=value=>esc(value).replace(/\$([^$\n\\]+)\$/g,"$1").replace(/\*\*([^*\n]+)\*\*/g,"<b>$1</b>");
const formData=form=>Object.fromEntries(new FormData(form));
const html=(node,text)=>{node.innerHTML=text};
const page=$("page"), result=$("result");
let me=null,config={},register=false,current="solve",mode="photo",shot="",busy=false,tools=[],timer,version=0;
function browserId(){
  const create=()=>"WEB-"+Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>b.toString(16).padStart(2,"0")).join("").toUpperCase();
  try{
    const id=localStorage.getItem("portalDevice");
    if(/^WEB-[0-9A-F]{16}$/.test(id))return id;
    const fresh=create();
    localStorage.setItem("portalDevice",fresh);
    return fresh;
  }catch{
    $("storage-warning").hidden=false;
    return create();
  }
}
const device=browserId();
function toast(msg){
  $("toast").textContent=msg;$("toast").hidden=false;
  clearTimeout(timer);timer=setTimeout(()=>$("toast").hidden=true,4600);
}
function signOut(){
  location.reload();
}
async function request(path,data){
  const headers={"Content-Type":"application/json"};
  headers["X-Device"]=device;
  let r,d;
  const controller=new AbortController();
  const timeout=path==="solve"?155000:path.startsWith("gdz/condition?")?60000:path==="public/config"||path==="auth/me"?10000:30000;
  const alarm=setTimeout(()=>controller.abort(),timeout);
  try {
    r=await fetch("/api/"+path,{headers,signal:controller.signal,method:data?"POST":"GET",body:data?JSON.stringify(data):undefined,cache:"no-store"});
    d=await r.json();connection("Сервер подключён","online");
  }catch{
    connection("Нет связи с сервером","down");
    throw Error(controller.signal.aborted?"Сервер долго не отвечает. Повтори попытку.":"Нет связи с сервером. Проверь интернет и повтори попытку.");
  }finally{clearTimeout(alarm)}
  if(me && r.status===401) location.reload();
  if(path==="auth/me"&&r.status===401&&!me)throw Error("Не удалось сохранить вход. Разреши файлы cookie для этого сайта и войди снова.");
  if(!r.ok||d.error)throw Error(d.error||"Ошибка сервера");
  return d;
}
for(let n=1;n<=11;n++)$("grade").add(new Option(n+" класс",n,false,n===7));
let siteRegistration=false;
const guide=$("guide");
$("welcome").onclick=()=>guide.showModal();
guide.onclick=e=>{if(e.target===guide){
  const r=guide.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)guide.close();
}};
function showPassword(show){
  $("pw").type=show?"text":"password";
  $("reveal").setAttribute("aria-label",show?"Скрыть пароль":"Показать пароль");
}
$("reveal").onclick=()=>showPassword($("pw").type==="password");
const savedLogin=$("savedLogin");
const canPickPassword=!!(savedLogin&&window.isSecureContext&&window.PasswordCredential&&navigator.credentials?.get&&window.top===window);
function authTab(reg){
  showPassword(false);
  $("register").setAttribute("aria-pressed",String(reg));
  $("login").setAttribute("aria-pressed",String(!reg));
  register=reg;
  if(savedLogin)savedLogin.hidden=reg||!canPickPassword;
  $("auth-title").textContent=siteRegistration?"Твой профиль":reg?"Создай аккаунт":"Вход в аккаунт";
  $("enter").textContent=reg?"Создать профиль":"Войти";
  $("auth-tabs").hidden=$("password-box").hidden=$("pw").disabled=siteRegistration;
  $("login").classList.toggle("on",!reg);
  $("register").classList.toggle("on",reg);
  $("extra").hidden=!reg;
  if(document.activeElement!==$("pw"))$("pw").value="";
  $("pw").autocomplete=reg?"new-password":"current-password";
  $("pw").placeholder=reg?"От 8 символов":"Введи пароль";
  $("auth-error").textContent="";
  $("key-wrap").hidden=!config.requireHwid;
  $("device").textContent=reg&&config.requireHwid?"ID браузера · "+device:reg&&!siteRegistration?"Используй отдельный пароль для этого сайта.":"";
}
$("login").onclick=()=>authTab(false);
$("register").onclick=()=>authTab(true);
$("signup").onsubmit=e=>{
  e.preventDefault();
  submitLogin(false);
};
if(canPickPassword)savedLogin.onclick=()=>submitLogin(true);
async function submitLogin(pick){
  if(connecting||$("enter").disabled)return;
  if(pick&&(register||!canPickPassword))return;
  if(savedLogin)savedLogin.disabled=true;
  $("enter").disabled=$("login").disabled=$("register").disabled=true;
  $("auth-error").textContent="";
  try{
    $("progress").textContent=register?"Создаём профиль…":"Выполняется вход…";
    let body;
    if(pick){
      $("progress").textContent="Выбери аккаунт в браузере…";
      const credential=await navigator.credentials.get({password:true,mediation:"required"}).catch(()=>null);
      if(!credential?.id||!credential.password)throw Error("Пароль не выбран. Войди вручную и сохрани пароль, когда браузер предложит.");
      body={login:credential.id,password:credential.password,hwid:device};
      $("progress").textContent="Выполняется вход…";
    }else body={...formData($("signup")),hwid:device};
    const d=await request(register?"auth/register":"auth/login",body);
    if(!d.user)throw Error("Не удалось открыть профиль.");
    if(d.user.via==="password"){
      const check=await request("auth/me");
      if(!check.user||check.user.uid!==d.user.uid)throw Error("Разреши cookies для этого сайта и войди снова.");
    }
    if(!pick&&canPickPassword&&body.password){
      try{
        const credential=new PasswordCredential({id:d.user.login,password:body.password});
        navigator.credentials.store(credential).catch(()=>{});
      }catch{}
    }
    $("signup").reset();enter(d.user);
  }catch(err){$("auth-error").textContent=err.message}
  finally{
    $("progress").textContent="";
    $("enter").disabled=$("login").disabled=$("register").disabled=false;
    if(savedLogin)savedLogin.disabled=false;
  }
}
function enter(user){
  window.appearance?.init(user.uid);
  me=user;$("gate").hidden=$("welcome").hidden=true;
  $("nav").hidden=$("profile").hidden=$("portal").hidden=false;
  $("admin").hidden=me.role!=="admin";$("profile").textContent=me.login;$("profile").dataset.initial=me.login[0].toUpperCase();
  $("banner").textContent=config.banner||"";$("banner").hidden=!config.banner;
  navigate("solve");
}
function connection(label,state){$("status").textContent=label;$("status").className=state}
let connecting=false;
async function init(){
  if(connecting||me)return;
  connecting=true;
  $("retry").hidden=true;
  $("auth-error").textContent="";
  connection("Подключение…","");
  $("enter").disabled=true;
  try{
    config=await request("public/config");
    if(config.signedIn){
      const d=await request("auth/me");
      if(d.user)return enter(d.user);
      siteRegistration=!!d.registration;
    }
    if(siteRegistration)authTab(true);
    else {
      $("key-wrap").hidden=!config.requireHwid;
      if(register&&config.requireHwid)$("device").textContent="ID браузера · "+device;
    }
  }catch(e){
    $("auth-error").textContent=e.message;
    $("retry").hidden=false;
  }finally{
    connecting=false;
    $("enter").disabled=false;
    if(savedLogin)savedLogin.hidden=!canPickPassword||register||!!me;
  }
}
setInterval(async()=>{
  if(!me||document.hidden)return;
  try{await request("auth/me")}catch{}
},60000);
const labels={photo:"Фото",text:"Текст",offline:"Инструменты"};
let subjects=[], lesson=null, topic=null, catalogRequest;
const symbols=["Аа","±","x²","△","λ","H₂","En","01","XIX","N","ДНК","Я","§","☉","♫"];
const examples={percent:"15 200",average:"5 4 5 3",rect:"6 4",words:"Солнце светит ярко.",vowels:"тетрадь карандаш",speed:"120 2",binary:"42"};
async function getCatalog(){
  if(subjects.length)return;
  if(!catalogRequest)catalogRequest=request("tools").then(d=>{
    tools=d.subjects;subjects=d.lessons;
    $("subject").replaceChildren(...tools.map(s=>new Option(s.name,s.id)));
  }).finally(()=>{catalogRequest=null});
  await catalogRequest;
}
function drawSubjects(){
  const cards=subjects.map((s,i)=>{
    const extra=tools.find(t=>t.name===s.name);
    const topics=s.filters.concat(extra?.filters||[]).map(t=>t.name);
    return '<button class="lesson" data-lesson="'+s.id+'"><span class="glyph" aria-hidden="true">'+symbols[i]+'</span><span><b>'+esc(s.name)+'</b><span class="meta">Темы и инструменты · '+topics.length+'</span></span><span class="arr">›</span><span hidden>'+esc(topics.join(" "))+'</span></button>';
  });
  search("Найти предмет или тему",cards.join(""));
  $("rows").classList.add("library");
  page.insertAdjacentHTML("afterbegin","<h2>Предметы</h2>");
}
function drawLesson(s){
  const extra=tools.find(t=>t.name===s.name);
  function options(items,kind){
    return items.map(f=>'<button class="topic" data-kind="'+kind+'" data-topic="'+f.id+'"><span><b>'+esc(f.name)+'</b><span class="meta">'+esc(f.examples?.[0]||examples[f.id])+'</span></span><span class="arr">›</span></button>').join("");
  }
  html(page,'<button class="back" data-page="subjects">‹ Все предметы</button><h2>'+esc(s.name)+'</h2><div class="methods"><button class="primary" data-kind="photo">Решить по фото</button><button class="soft" data-kind="text">Ввести условие</button></div><h3>Темы с ИИ</h3><div class="library">'+options(s.filters,"text")+'</div>'+(extra?'<h3>Инструменты без лимита ИИ</h3><div class="library">'+options(extra.filters,"offline")+'</div>':""));
  page.querySelector(".methods").insertAdjacentHTML("beforeend",'<button class="soft" data-shelf-subject="'+esc(s.name==='Музыка и ОБЖ'?'ОБЖ и Музыка':s.name)+'">Учебники</button>');
  page.dataset.lesson=s.id;
  window.scrollTo(0,0);
}
function displayLesson(){
  const active=lesson&&mode!=="offline";
  $("chosen").hidden=!active;
  html($("chosen"),active?'<button class="back" data-lesson="'+lesson.id+'">‹ '+esc(lesson.name)+(topic?" · "+esc(topic.name):"")+'</button><button id="resetLesson" aria-label="Сбросить предмет">×</button>':"");
  if(active)$("resetLesson").onclick=()=>{if(!busy){lesson=topic=null;setMode(mode)}};
  shelf.chip();
  let list=[];
  if(mode==="text"&&topic){
    $("query").placeholder=topic.placeholder;
    list=topic.examples;
  }
  if(mode==="offline"&&examples[$("filter").value])list=[examples[$("filter").value]];
  $("samples").hidden=!list.length;
  $("samples").replaceChildren();
  if(list.length)$("samples").append("Примеры");
  for(const value of list){
    const button=document.createElement("button");
    button.textContent=value;
    button.onclick=()=>{if(!busy){$("query").value=value;$("query").focus()}};
    $("samples").append(button);
  }
}
function selectMethod(kind,id){
  if(busy)return toast("Дождись решения текущего задания.");
  if(shot){shot="";$("shot").removeAttribute("src");$("preview").hidden=true;$("drop").hidden=false}
  shelf.clear();
  lesson=subjects.find(s=>s.id===page.dataset.lesson);
  topic=lesson.filters.find(f=>f.id===id)||null;
  if(kind==="offline"){
    $("subject").value=tools.find(t=>t.name===lesson.name).id;
    $("subject").onchange();
    $("filter").value=id;
  }
  navigate("solve");
  setMode(kind);
  if(kind!=="photo")$("query").focus({preventScroll:true});
  document.querySelector(".composer").scrollIntoView({block:"nearest"});
}


const drafts=new Map();
let draftKey="photo";
function switchDraft(){
  const next=mode==="offline"?"offline:"+$("filter").value:[mode,lesson?.id,topic?.id,shelf.key()].join(":");
  if(next===draftKey)return;
  drafts.set(draftKey,$("query").value);
  $("query").value=drafts.get(next)||"";
  draftKey=next;
}
function setMode(m){
  if(busy)return;
  mode=m;switchDraft();result.hidden=true;
  document.querySelectorAll("[data-mode]").forEach(b=>b.classList.toggle("on",b.dataset.mode===m));
  $("photo").hidden=m!=="photo";$("tools").hidden=m!=="offline";
  $("send").hidden=m==="photo"&&!shot;
  $("heading").textContent={photo:"по фото.",text:"по тексту.",offline:"по шагам."}[m];
  $("query").placeholder=m==="photo"?"Уточнение до загрузки, например «Только № 3»":"Введи условие или автора, класс и № задания";
  $("aiBackup").hidden=m==="offline";
  $("notice").textContent={photo:"Сначала проверим историю. Новые снимки обрабатывает Cloudflare AI. Убери личные данные перед загрузкой.",text:"Сначала проверим историю, базу заданий и калькулятор. Для остальных задач используем Cloudflare AI.",offline:"Встроенные алгоритмы сервера. Лимит ИИ не расходуется."}[m];
  displayLesson();
  if(m==="offline")loadTools().catch(e=>toast(e.message));
}
async function loadTools(){
  await getCatalog();
  if(mode!=="offline")return;
  if(!$("filter").options.length)$("subject").onchange();
  else $("filter").onchange();
}
$("subject").onchange=()=>{
  const s=tools[$("subject").selectedIndex];
  $("filter").replaceChildren();
  s.filters.forEach(f=>$("filter").add(new Option(f.name,f.id)));
  $("filter").onchange();
};
$("filter").onchange=()=>{
  if(mode==="offline"){switchDraft();displayLesson();result.hidden=true}
  if(mode==="offline")$("query").placeholder=tools[$("subject").selectedIndex].filters[$("filter").selectedIndex].placeholder||"Введи задание";
};
$("drop").onclick=()=>$("file").click();
$("file").onchange=e=>{attach(e.target.files[0]);e.target.value=""};
$("clear").onclick=()=>{
  if(busy)return;
  shot="";$("query").value="";$("shot").removeAttribute("src");$("preview").hidden=true;$("drop").hidden=false;setMode("photo");
};
function allowPhoto(){return me && current==="solve" && mode==="photo" && !busy}
document.addEventListener("paste",e=>{
  if(me&&current==="books"&&!busy&&Array.from(e.clipboardData.files).some(f=>f.type.startsWith("image/")))shelf.fromPaste();
  if(!allowPhoto())return;
  const file=Array.from(e.clipboardData.files).find(f=>f.type.startsWith("image/"));
  if(file){e.preventDefault();attach(file)}
});
document.ondragover=e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();if(allowPhoto())document.body.classList.add("drag")}};
document.ondragleave=()=>document.body.classList.remove("drag");
document.ondrop=e=>{
  e.preventDefault();document.ondragleave();
  const file=e.dataTransfer.files[0];
  if(me&&current==="books"&&!busy&&file?.type.startsWith("image/"))shelf.fromPaste();
  if(allowPhoto())attach(file);
};
async function attach(file){
  if(!allowPhoto()||!file)return; if(shot&&!shelf.context())$("query").value="";
  busy=true;
  try{
    shot=await prepareImage(file);$("shot").src=shot;
    $("preview").hidden=$("send").hidden=false;$("drop").hidden=true;
  }catch(e){toast(e.message);return}
  finally{busy=false}
  await run();
}
function textSheet(text){
  const canvas=document.createElement("canvas");canvas.width=920;canvas.height=120;
  const ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,920,120);
  ctx.fillStyle="black";ctx.font="30px Arial";ctx.fillText(text.split("\n")[0].slice(0,48),24,72,870);
  return canvas.toDataURL("image/jpeg",.92);
}
function answer(item){
  return '<div class="answer">'+format(item.answer)+'</div>';
}
async function run(){
  if(busy)return;
  const query=$("query").value.trim();
  if(shelf.reference(query))return shelf.lookup(query);
  if(mode==="photo"&&!shot)return $("file").click();
  if(mode!=="photo"&&!query)return toast("Введи условие задания.");
  busy=true;result.hidden=false;
  for(const id of ["send","clear","query","filter","subject"])$(id).disabled=true;
  html(result,'<h3 class="busy">Решаю задание…</h3><p class="fine">Можно открыть историю, пока готовится ответ.</p>');
  result.scrollIntoView({block:"nearest",behavior:"smooth"});
  try{
    const d=await request("solve",{kind:mode,backup:$("backup").checked,book:shelf.context(),query,image:mode==="photo"?shot:mode==="text"&&$("backup").checked?textSheet(query):"",subject:mode==="offline"?$("subject").value:lesson?.id||"",tool:mode==="offline"?$("filter").value:topic?.id||""});
    html(result,'<div class="row"><small>'+(d.cached?"Из истории":esc(d.source||"Готово"))+'</small><button id="copy">Копировать</button></div>'+answer(d.item));
    shelf.suggest(d.item);
    $("copy").onclick=()=>navigator.clipboard.writeText(d.item.answer).then(()=>toast("Ответ скопирован")).catch(()=>toast("Выдели текст и нажми Ctrl+C"));
    if(current!=="solve")toast("Ответ сохранён в истории.");
  }catch(e){html(result,'<p class="bad">'+esc(e.message)+'</p>')}
  finally{
    busy=false;for(const id of ["send","clear","query","filter","subject"])$(id).disabled=false;
    if(current==="solve")result.scrollIntoView({block:"nearest",behavior:"smooth"});
  }
}
$("send").onclick=run;
$("query").onkeydown=e=>{if(e.ctrlKey&&e.key==="Enter")run()};
setMode("photo");

async function prepareImage(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/i.test(file.type) || file.size > 20*1024*1024)
    throw new Error("Выберите PNG, JPEG или WebP до 20 МБ.");
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    const scale = Math.min(1,2400/Math.max(img.width,img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1,Math.round(img.width*scale));
    canvas.height = Math.max(1,Math.round(img.height*scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas.toDataURL("image/jpeg",.92);
  } catch {
    throw new Error("Не удалось прочитать изображение. Попробуйте другой файл.");
  } finally { URL.revokeObjectURL(url); }
}


const empty=text=>'<div class="card">'+esc(text)+'</div>';
function search(placeholder,rows){
  html(page,'<input id="search" placeholder="'+placeholder+'" aria-label="'+placeholder+'"><div id="rows">'+rows+'</div><p class="fine" id="none" hidden>Ничего не найдено</p>');
  $("search").oninput=()=>{
    const q=$("search").value.toLowerCase();let count=0;
    for(const node of $("rows").children){node.hidden=!node.textContent.toLowerCase().includes(q);if(!node.hidden)count++}
    $("none").hidden=count>0;
  };
}
function feedback(items,admin){
  return items.map(x=>'<article class="card"><small>'+esc(x.login||"Твоё обращение")+' · '+esc(x.created)+'</small><p class="answer">'+esc(x.message)+'</p>'+
    (x.reply?'<p class="answer"><b>Ответ администратора</b><br>'+esc(x.reply)+'</p>':'<p class="fine">Ожидает ответа</p>')+
    (admin?'<form data-post="admin/reply"><input type="hidden" name="id" value="'+x.id+'"><label>Ответ<textarea name="reply" required maxlength="2000">'+esc(x.reply)+'</textarea></label><button class="primary">Отправить</button></form>':'')+'</article>').join("");
}
async function navigate(name){
  if(!me)return;
  const stamp=++version;
  current=name;
  document.querySelectorAll("[data-page]").forEach(b=>b.classList.toggle("on",b.dataset.page===name));
  page.hidden=name==="solve";$("solve").hidden=!page.hidden;
  window.scrollTo(0,0);
  if(page.hidden)return;
  page.textContent="Загружаю…";
  const titles={feed:"История решений",support:"Поддержка",admin:"Управление",inbox:"Обращения",settings:"Доступ",profile:"Мой профиль",books:"Учебники"};
  const head='<h2>'+titles[name]+'</h2>';
  const switcher='<div class="tabs">'+[["admin","Участники"],["inbox","Обращения"],["settings","Доступ"]].map(([key,title])=>'<button data-page="'+key+'" class="'+(key===name?"on":"")+'">'+title+'</button>').join("")+'</div>';
  try{
    if(name==="gdz"){await gdz.show(stamp);return}
    if(name==="subjects"){await getCatalog();if(stamp===version)drawSubjects();return}
    if(name==="profile"){
      html(page,head+'<div class="grid"><article class="card"><small>UID '+me.uid+'</small><h2>'+esc(me.login)+'</h2><p>'+(me.role==="admin"?"Администратор":esc(me.grade)+" класс")+'</p><p class="fine">ID браузера · '+esc(device)+'</p><br><button class="soft" id="profileLook">Оформление</button> <button data-action="logout" class="soft">Выйти из аккаунта</button></article><form data-post="password" method="post" class="card"><h3>'+(me.hasPassword?"Сменить пароль":"Задать пароль для решателя")+'</h3><p class="fine">Для входа по логину '+esc(me.login)+' без ChatGPT.</p><input hidden autocomplete="username" value="'+esc(me.login)+'">'+(me.hasPassword?'<label>Текущий пароль<input name="old" required type="password" autocomplete="current-password" maxlength="256"></label>':'')+'<label>Новый пароль<input type="password" autocomplete="new-password" name="new" required minlength="12" maxlength="256" placeholder="От 12 символов"></label><button class="primary">Сохранить пароль</button></form></div>');
      return;
    }
    const route={feed:"feed",admin:"admin/users",support:"feedback",inbox:"admin/feedback",books:"data",settings:"admin/keys"}[name];
    const d=await request(route);
    if(stamp!==version)return;
    if(name==="feed"){
      const rows=d.items.map(x=>'<details class="card"><summary>'+esc(x.title)+'</summary><p class="fine">'+labels[x.kind]+' · '+esc(x.created)+'</p>'+(x.task?'<p class="answer">'+esc(x.task)+'</p>':'')+answer(x)+'<br><button data-action="delete" data-id="'+x.id+'">Удалить из истории</button></details>').join("");
      if(rows){search("Поиск по заданиям и ответам",rows);page.insertAdjacentHTML("afterbegin",head)}
      else html(page,head+empty("Здесь появятся твои решения. Другие ученики их не увидят."));
    }
    if(name==="books"){
      await shelf.show(d,stamp);if(stamp!==version)return;
      if(me.role==="admin")page.insertAdjacentHTML("beforeend",'<details class="card"><summary>Добавить задание в библиотеку</summary><form data-post="admin/exercises/add"><label>Предмет<input name="book_subject" required></label><label>Учебник<input name="book_title" required></label><label>Авторы<input name="book_authors" required></label><label>Номер<input name="num" required></label><label>Задание<textarea name="task" required></textarea></label><label>Ответ<textarea name="solutionText" required></textarea></label><button class="primary">Добавить</button></form></details>');
    }
    if(name==="support")html(page,head+'<form class="card" data-post="feedback"><label>Сообщение администратору<textarea required rows="4" name="message" maxlength="2000" placeholder="Что случилось или что стоит улучшить?"></textarea></label><button class="primary">Отправить</button></form>'+feedback(d.items,false));
    if(name==="inbox")html(page,head+switcher+(feedback(d.items,true)||empty("Обращений пока нет.")));
    if(name==="admin"){
      const rows=d.users.map(u=>'<article class="card"><div class="row"><div><small>UID '+u.uid+' · '+(u.role==="admin"?"Администратор":esc(u.grade)+" класс")+'</small><h3>'+esc(u.login)+'</h3></div><b class="'+(u.banned?"bad":"")+'">'+(u.banned?"Заблокирован":"Активен")+'</b><span>'+u.solves+' реш.</span>'+(u.role!=="admin"?'<button data-action="ban" data-id="'+u.uid+'" data-ban="'+(!u.banned)+'">'+(u.banned?"Разблокировать":"Заблокировать")+'</button>':'')+'</div><p class="fine">Регистрация · '+esc(u.created_at)+' &nbsp; / &nbsp; Последний вход · '+esc(u.last_seen)+'</p><details><summary>Устройства</summary><p class="answer">Привязка · '+esc(u.hwid||"Нет")+'<br>Входы · '+esc(u.devices||"Нет данных")+'</p>'+(u.role!=="admin"?'<button data-action="reset" data-id="'+u.uid+'">Сбросить привязку</button>':'')+'</details></article>').join("");
      search("Поиск по логину, UID или устройству",rows);
      page.insertAdjacentHTML("afterbegin",head+switcher+'<p class="fine">Аккаунтов · '+d.users.length+' &nbsp; / &nbsp; Заблокировано · '+d.users.filter(x=>x.banned).length+'</p>');
    }
    if(name==="settings"){
      config=await request("public/config");
      if(stamp!==version)return;
      html(page,head+switcher+'<div class="grid"><form class="card" data-post="admin/settings"><h3>Общие настройки</h3><label>Регистрация<select name="requireHwid"><option value="0">Открытая</option><option value="1" '+(config.requireHwid?"selected":"")+'>По ключу с привязкой к браузеру</option></select></label><label>Объявление для всех<input name="banner" maxlength="200" value="'+esc(config.banner)+'"></label><button class="primary">Сохранить</button></form><form class="card" data-post="admin/keys/create"><h3>Новый ключ регистрации</h3><label>ID браузера (необязательно)<input name="hwid"></label><label>Заметка<input name="note"></label><button class="primary">Создать</button></form></div>'+d.keys.map(k=>'<div class="card row"><b>'+esc(k.key_code)+'</b><span>'+esc(k.note)+'</span><span>'+esc(k.used_by_login||"Свободен")+'</span><button data-action="revoke" data-id="'+k.id+'">Отозвать</button></div>').join(""));
    }
  }catch(e){if(stamp===version)page.textContent=e.message}
}
document.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.id==="profileLook")return $("styleOpen").click();
  const {mode:m,page:name,action,id,ban}=b.dataset;
  if(b.dataset.lesson){
      if(current!=="subjects")await navigate("subjects");
      if(current==="subjects")drawLesson(subjects.find(s=>s.id===b.dataset.lesson));
      return;
    }
    if(b.dataset.kind)return selectMethod(b.dataset.kind,b.dataset.topic);
    if(name)return navigate(name);
  if(m)return setMode(m);
  if(!action)return;
  const tasks={ban:["admin/users/ban",{uid:id,banned:ban==="true"}],reset:["admin/users/reset-hwid",{uid:id}],delete:["feed/delete",{id}],logout:["auth/logout",{}],revoke:["admin/keys/revoke",{id}]};
  if(action!=="logout"&&!confirm(b.textContent+(action==="ban"?" пользователя #"+id:"")+"?"))return;
  b.disabled=true;
  try{
    await request(...tasks[action]);
    if(action==="logout")return signOut();
    await navigate(current);
  }catch(err){toast(err.message)}
  finally{b.disabled=false}
});
page.addEventListener("submit",async e=>{
  e.preventDefault();
  const form=e.target,data=formData(form);
  if("requireHwid" in data)data.requireHwid=data.requireHwid==="1";
  form.querySelector("button").disabled=true;
  try{
    await request(form.dataset.post,data);
    if(form.dataset.post==="password")me.hasPassword=true;
    if("banner" in data){$("banner").textContent=data.banner;$("banner").hidden=!data.banner}
    toast("Сохранено");await navigate(current);
  }catch(err){toast(err.message)}
  finally{form.querySelector("button").disabled=false}
});
$("retry").onclick=init;
window.addEventListener("online",()=>{if(!$("retry").hidden)init()});
$("boot-fallback").hidden=true;
init();
