window.appearance=(()=>{
  // name, background, highlight, wallpaper, typography, plane hue rotation
  const presets=[
    ["Полёт","#07090e","#79a6ff",0,0,0],
    ["Тайга","#061811","#68e3ad",1,1,-65],
    ["Закат","#221011","#ff9968",2,2,162],
    ["Орбита","#061721","#65dff6",3,0,-28],
    ["Карбон","#0c0d0e","#e8e9ea",4,3,0],
    ["Сакура","#210f19","#ff93b9",5,0,125],
    ["Дюны","#211510","#ffc489",8,1,170],
    ["Фьорд","#051c20","#65e1d8",9,2,-40],
    ["Иней","#101830","#b8d5ff",10,0,0],
    ["Неон","#07162b","#4de3ff",11,3,-30],
    ["Киото","#201214","#ff7f77",12,0,145],
    ["Янтарь","#191609","#ffda62",14,2,-175]
  ];
  const fonts=["Manrope","Georgia","Trebuchet MS","Consolas","Arial","LocalStudent"];
  const walls=["Сетка","Горы","Солнце","Звёзды","Линии","Волны","Без рисунка","Свои обои","Дюны","Фьорд","Иней","Ночной город","Киото","Кольца","Спираль","Прибой","Глубина","Метеоры","Точки","Лучи"];
  const defaults=()=>({theme:0,wall:0,font:0,shade:55,tint:"",picture:null,face:null,photos:[],logo:0,logoFile:null,logoColor:"",badge:0,letters:"",brandName:"",hero:0,radius:20,size:16,dense:false,opacity:100,position:50,vertical:50,blur:0});
  const get=id=>document.getElementById(id);
  let db,uid,saved=defaults(),draft,dialog,photoUrl,loadedFace,revision=0;
  function storage(mode,value){
    return new Promise((resolve,reject)=>{
      const req=db.transaction("looks",mode);
      const table=req.objectStore("looks");
      const action=value?table.put(value,uid):table.get(uid);
      req.oncomplete=()=>resolve(action.result);
      req.onabort=()=>reject(req.error);
    });
  }
  // IndexedDB is a fast local copy, D1 is the shared source of truth.
  let cloudRevision=null,manifest=null,legacy=null,syncing=false,writing=false;
  const refs=new WeakMap();
  const partSize=768*1024;
  const remote=(route="",data)=>request("appearance"+route+"?account="+encodeURIComponent(uid),data);
  const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
  function encode(bytes){
    let binary="";
    for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }
  async function compact(file){
    if(file.size<=1048576)return file;
    const image=await createImageBitmap(file);
    try{
      const canvas=document.createElement("canvas");
      let scale=Math.min(1,3200/Math.max(image.width,image.height));
      for(let i=0;i<6;i++){
        canvas.width=Math.max(1,Math.round(image.width*scale));
        canvas.height=Math.max(1,Math.round(image.height*scale));
        canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",.9-i*.06));
        if(blob&&blob.size<=1048576)return blob;
        scale*=.78;
      }
      throw Error("Изображение слишком большое. Попробуй другое.");
    }finally{image.close()}
  }
  function files(s){return s?[...s.photos,s.face,s.logoFile].filter(Boolean):[]}
  function remember(state,meta){
    if(!meta)return;
    const descriptions=files(meta);
    files(state).forEach((f,i)=>refs.set(f,descriptions[i]));
  }
  async function cache(){
    if(!db)return;
    try{await storage("readwrite",{state:saved,meta:manifest,rev:cloudRevision,legacy})}catch{}
  }
  async function saveAccount(next){
    if(cloudRevision===null){
      const current=await remote();
      if(current.revision)throw Error("Сначала обнови страницу, чтобы получить оформление аккаунта.");
      cloudRevision=0;
    }
    const have=new Set(files(manifest).flatMap(f=>f.parts));
    const {photos,picture,face,logoFile,...settings}=next;
    const total=files(next).length;
    let count=0;
    async function uploadFile(original,isFont=false){
      if(!original)return null;
      get("lookSave").textContent="Файл "+(++count)+" из "+total;
      const existing=refs.get(original);
      if(existing&&existing.parts.every(k=>have.has(k)))return existing;
      const file=isFont?original:await compact(original);
      const parts=[];
      for(let i=0;i<file.size;i+=partSize){
        const bytes=new Uint8Array(await file.slice(i,i+partSize).arrayBuffer());
        const id=await digest(bytes);
        if(!have.has(id)){
          await remote("/part",{digest:id,payload:encode(bytes)});
          have.add(id);
        }
        parts.push(id);
      }
      return {type:isFont?"application/octet-stream":file.type,parts};
    }
    settings.picture=photos.indexOf(picture);
    settings.photos=[];
    for(const f of photos)settings.photos.push(await uploadFile(f));
    settings.face=await uploadFile(face,true);
    settings.logoFile=await uploadFile(logoFile);
    get("lookSave").textContent="Сохраняю…";
    const result=await remote("",{settings,revision:cloudRevision});
    cloudRevision=result.revision;manifest=settings;saved=next;legacy=null;
    remember(saved,manifest);
    await cache();
  }
  async function sync(){
    if(syncing||writing||dialog?.open)return;
    syncing=true;
    const before=cloudRevision;
    try{
      const data=await remote();
      if(data.revision===cloudRevision)return;
      if(!data.revision){
        cloudRevision=0;
        if(legacy)toast("Открой «Оформление» и нажми «Сохранить» для переноса в аккаунт.");
        return;
      }
      const meta=data.settings;
      if(files(meta).length)toast("Загружаю оформление аккаунта…");
      const available=new Map(files(saved).filter(f=>refs.has(f)).map(f=>[refs.get(f).parts.join(),f]));
      async function loadFile(file){
        if(!file)return null;
        const old=available.get(file.parts.join());
        if(old)return old;
        const chunks=[];
        for(const key of file.parts){
          const {payload}=await remote("/part/"+key);
          const bytes=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
          if(await digest(bytes)!==key)throw Error("Повреждён файл оформления.");
          chunks.push(bytes);
        }
        return new Blob(chunks,{type:file.type});
      }
      const next={...defaults(),...meta,photos:[]};
      const jobs=[...meta.photos.map((f,i)=>async()=>{next.photos[i]=await loadFile(f)}),
        async()=>{next.face=await loadFile(meta.face)},async()=>{next.logoFile=await loadFile(meta.logoFile)}];
      await Promise.all(Array.from({length:3},async()=>{while(jobs.length)await jobs.shift()()}));
      next.picture=next.photos[meta.picture]||null;
      if(dialog?.open||writing||before!==cloudRevision)return;
      await apply(next);
      saved=next;manifest=meta;cloudRevision=data.revision;
      remember(saved,manifest);
      await cache();
      if(legacy)toast("Старое оформление с устройства доступно в настройках.");
      else if(files(meta).length)toast("Оформление аккаунта загружено");
    }catch{
      toast("Не удалось обновить оформление. Оставлена локальная версия.");
    }finally{syncing=false}
  }
  function landscape(i,c){
    const repeat=(n,fn)=>Array.from({length:n},(_,k)=>fn(k)).join("");
    const path=(d,fill)=>'<path d="'+d+'" fill="'+fill+'"/>';
    const sky=(a,b)=>'<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="'+a+'"/><stop offset="1" stop-color="'+b+'"/></linearGradient></defs><rect width="1600" height="900" fill="url(#s)"/>';
    const stars=repeat(160,k=>'<circle cx="'+k*619%1600+'" cy="'+k*k*53%600+'" r="'+(k%3+1)*.8+'" fill="#fff" opacity=".7"/>');
    if(i===0)return '<pattern id="grid" width="72" height="72" patternUnits="userSpaceOnUse"><path d="M72 0H0V72" stroke="'+c+'" opacity=".27" fill="none" stroke-width="2"/></pattern><rect width="1600" height="900" fill="url(#grid)"/>';
    if(i===8||i===9||i===10){
      const palette=[["#143450","#ff9571","#633846","#361e31","#181425"],["#021a2a","#53ccc5","#196571","#0e4248","#061d2a"],["#0c1530","#769fe8","#435581","#243554","#111b35"]][i-8];
      const hills=repeat(3,j=>{
        let d="M0 900";
        for(let x=0;x<=1600;x+=20)d+=" L"+x+" "+Math.round(390+124*j+Math.sin(x/190+j*5)*95+Math.sin(x/65+j)*21+(i===10?Math.sin(x/21)*15:0));
        return path(d+" V900Z",palette[j+2]);
      });
      return sky(...palette)+(i!==8?stars:"")+'<circle cx="970" cy="320" r="118" fill="#fff1cd"/>'+hills;
    }
    if(i===11||i===12)return sky(i===11?"#031525":"#281628",i===11?"#146693":"#dc6451")+stars+
      repeat(70,k=>{const h=95+k*k*7%350;return '<g transform="translate('+k*25+' '+(900-h)+')"><rect width="27" height="'+h+'" fill="#071125"/>'+repeat(Math.floor(h/28),n=>'<path d="M5 '+(10+n*25)+'h12" stroke="'+(n%3===0?"#ffe68f":c)+'" stroke-width="6" opacity="'+((k+n)%5/5)+'"/>')+'</g>'});
    if(i===13||i===14)return repeat(35,k=>'<ellipse cx="800" cy="460" rx="'+(240+13*k)+'" ry="'+(95+k*10)+'" transform="rotate('+(i===13?16:6*k)+' 800 460)" fill="none" stroke="'+c+'" stroke-width="3" opacity=".6"/>');
    if(i===15||i===16)return sky(i===15?"#034244":"#122343",i===15?"#061418":"#131334")+repeat(13,k=>path("M0 "+(120+60*k)+" q250 "+(-190+k*9)+" 620 0t980 0V900H0Z",k%2?c+"40":"#01061965"));
    if(i===17)return sky("#12233c","#071323")+stars+repeat(32,k=>'<path d="M'+(k*163%1900)+' '+(k*k*29%890)+'l-180 115" stroke="'+c+'" opacity=".6" stroke-width="3"/>');
    if(i===18)return '<pattern id="p" width="60" height="60" patternUnits="userSpaceOnUse"><circle cx="30" cy="30" r="5" fill="'+c+'"/></pattern><rect width="1600" height="900" fill="url(#p)"/>';
    if(i===19)return sky("#0a1c30","#513841")+repeat(26,k=>'<path d="M0 900L'+(k*100-500)+' 0H'+(k*100-452)+'Z" fill="'+c+'" opacity=".22"/>');
    return "";
  }
  const glyphs=[
    ["Самолёт","M5 30 59 6 45 58 26 41 16 49 18 35 48 16 23 38 41 51 51 16 16 33Z"],
    ["Молния","M36 3 10 36H28L23 61 55 25H36L43 3Z"],
    ["Книга","M5 12Q18 8 29 16V54Q17 46 5 49ZM59 12Q46 8 35 16V54Q47 46 59 49Z"],
    ["Пик","M3 53 24 11 34 31 43 16 62 53H49L42 39 34 52 24 32 14 53Z"],
    ["Искра","M32 2Q35 29 62 32 35 35 32 62 29 35 2 32 29 29 32 2Z"],
    ["Куб","M32 3 59 18 32 32 5 18ZM5 24 29 37V61L5 47ZM59 24 35 37V61L59 47Z"],
    ["Рост","M6 57V38H19V57ZM26 57V23H39V57ZM46 57V7H59V57Z"],
    ["Лист","M8 53Q-2 9 58 6 60 61 17 56L49 16Z"],
    ["Код","M22 10 2 32 22 54 29 47 15 32 29 17ZM42 10 62 32 42 54 35 47 49 32 35 17Z"],
    ["Корона","M4 13 20 27 32 6 44 27 60 13 55 45H9ZM10 50H54V58H10Z"],
    ["Сердце","M32 57 9 34C-7 11 18-2 32 16 46-2 71 11 55 34Z"],
    ["Звезда","M32 2 41 22 63 24 46 39 51 61 32 49 13 61 18 39 1 24 23 22Z"]
  ];
  let logoURL,logoFile;
  function emblem(state,accent){
    if(logoFile!==state.logoFile){
      if(logoURL)URL.revokeObjectURL(logoURL);
      logoFile=state.logoFile;
      logoURL=logoFile?URL.createObjectURL(logoFile):null;
    }
    if(state.logo==="file"&&logoURL)return logoURL;
    const ink=state.logoColor||accent;
    let mark;
    if(state.logo==="letters"){
      const text=(state.letters||"ДЗ").replace(/[^а-яёa-z0-9]/gi,"").slice(0,3).toUpperCase();
      mark='<text x="32" y="43" font-family="Arial" font-weight="bold" font-size="'+(text.length>2?24:32)+'" text-anchor="middle" fill="'+ink+'">'+(text||"ДЗ")+'</text>';
    }else if(state.logo==="made"){
      const count=3+state.seed%9,angle=(state.seed>>4)%70,width=4+(state.seed>>8)%10;
      mark=Array.from({length:count},(_,i)=>'<g transform="rotate('+(i*360/count)+' 32 32)"><rect x="30" y="6" rx="'+(state.seed%6)+'" width="'+width+'" height="21" transform="rotate('+angle+' 32 19)" fill="'+ink+'"/></g>').join("");
    }else mark='<path d="'+(glyphs[state.logo]||glyphs[0])[1]+'" fill="'+ink+'"/>';
    const plate=state.badge?'<rect width="64" height="64" rx="'+(state.badge===1?16:32)+'" fill="#101825"/>':"";
    return 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'+plate+'<g transform="'+(state.badge?'translate(6 6) scale(.8125)':'')+'">'+mark+'</g></svg>');
  }
  function randomLogo(){
    const seed=crypto.getRandomValues(new Uint32Array(1))[0]>>>1;
    return {seed,logo:"made",badge:seed%3,logoColor:presets[(seed>>6)%presets.length][2]};
  }
  function paintBrand(state,accent){
    const brand=document.querySelector(".brand");
    const src=emblem(state,accent);
    const original=state.logo===0&&!state.logoColor&&!state.badge;
    brand.querySelector("svg").style.display=original?"":"none";
    const icon=get("brandLogo");
    icon.hidden=original;icon.src=src;
    get("brandName").textContent=state.brandName.trim()||"Решатель ДЗ";
    const hero=document.querySelector(".workspace img:not(#heroLogo)");
    hero.hidden=state.hero!==0;
    get("heroLogo").hidden=state.hero!==1;
    get("heroLogo").src=src;
    if(dialog){
      get("demoLogo").src=src;
      get("demoName").textContent=get("brandName").textContent;
    }
  }
  function pattern(i,color){
    let shape=landscape(i,color);
    if(i===1){
      for(let j=0;j<4;j++){
        let path="M0 900";
        for(let x=0;x<=1600;x+=16)path+=" L"+x+" "+Math.round(265+j*90+92*Math.sin(x/170+j*3)+30*Math.sin(x/52)+14*Math.sin(x/13+j));
        shape+='<path d="'+path+' V900Z" fill="'+color+'" opacity=".14"/>';
      }
    }
    if(i===2)shape='<circle cx="1150" cy="340" r="220" fill="'+color+'" opacity=".74"/><path d="M0 450 Q360 320 850 456 T1600 382V900H0Z" fill="#250f11"/>'+Array.from({length:18},(_,j)=>'<path d="M0 '+(475+j*24)+' Q450 '+(360+j*28)+' 900 '+(500+j*25)+' T1600 '+(420+j*28)+'" fill="none" stroke="'+color+'" opacity=".42" stroke-width="2"/>').join("");
    if(i===3)for(let j=0;j<520;j++)shape+='<circle cx="'+((j*971)%1600)+'" cy="'+(Math.round(450+450*Math.sin(j*j)))+'" r="'+(j%8===0?2:1)+'" fill="white"/>';
    if(i===4||i===5)for(let j=0;j<56;j++)shape+='<path d="M-50 '+(190+j*18)+' C590 '+(i===4?190+j*18:920-j*7)+' 910 '+(-350+j*28)+' 1660 '+(100+j*20)+'" stroke="'+color+'" opacity=".52" fill="none" stroke-width="1.7"/>';
    if(!shape)return "none";
    return 'url("data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">'+shape+'</svg>')+'")';
  }
  const art=new Map();
  function paper(i,color){
    const key=i+color;
    if(art.size>72)art.clear();
    if(!art.has(key))art.set(key,pattern(i,color));
    return art.get(key);
  }
  async function apply(state){
    const token=++revision,root=document.documentElement;
    const [,base,accent,,,hue]=presets[state.theme],tint=state.tint||accent;
    const selected=state.wall===7?state.picture:null;
    if(apply.selected!==selected){
      if(photoUrl)URL.revokeObjectURL(photoUrl);
      photoUrl=selected?URL.createObjectURL(selected):null;
      apply.selected=selected;
    }
    const bg=photoUrl?'url("'+photoUrl+'")':paper(state.wall,accent);
    const rgb=tint.match(/[a-f0-9]{2}/gi).map(x=>parseInt(x,16));
    const bright=rgb[0]*.21+rgb[1]*.72+rgb[2]*.07;
    const vars={lift:Math.max(14,Math.ceil(100*(145-bright)/(256-bright)))+"%",ground:base,highlight:tint,art:bg,shade:state.shade/100,turn:hue+"deg",type:'"'+fonts[state.font]+'",Manrope,sans-serif'};
    for(const [k,v] of Object.entries(vars))root.style.setProperty("--look-"+k,v);
    root.style.setProperty("--look-pos",state.position+"% "+state.vertical+"%");
    for(const k of ["size","radius","blur"])root.style.setProperty("--look-"+k,state[k]+"px");
    root.style.setProperty("--look-opacity",state.opacity+"%");
    root.dataset.compact=state.dense?"yes":"no";
    paintBrand(state,tint);
    root.dataset.look=state.theme;
    root.dataset.wall=state.wall;
    if(loadedFace&&state.font!==5){document.fonts.delete(loadedFace);loadedFace=null}
    if(state.font===5&&state.face&&(!loadedFace||apply.face!==state.face)){
      const face=await new FontFace("LocalStudent",await state.face.arrayBuffer()).load();
      if(token!==revision)return;
      if(loadedFace)document.fonts.delete(loadedFace);
      document.fonts.add(face);loadedFace=face;apply.face=state.face;
    }
  }
  function update(){
    dialog.querySelectorAll("[data-preset]").forEach((el,i)=>el.setAttribute("aria-pressed",i===draft.theme&&!draft.tint));
    get("wallChoice").options[7].hidden=!draft.picture;
    get("fontChoice").options[5].hidden=!draft.face;
    get("wallChoice").value=draft.wall;
    get("fontChoice").value=draft.font;
    get("colorLook").value=draft.tint||presets[draft.theme][2];
    get("picRemove").hidden=!draft.picture;
    get("typeRemove").hidden=!draft.face;
    get("lookError").textContent="";
    refreshExtras();
    apply(draft).catch(()=>get("lookError").textContent="Не удалось применить шрифт.");
  }
  let miniURLs=[],previousPhotos,previousAccent;
  function refreshExtras(){
    get("myLogo").hidden=get("logoRemove").hidden=!draft.logoFile;
    get("picRemove").hidden=!draft.picture||draft.wall!==7;
    const accent=draft.tint||presets[draft.theme][2];
    get("logoTint").value=draft.logoColor||accent;
    get("logoTint").disabled=draft.logo==="file";
    get("badgeLook").disabled=draft.logo==="file";
    get("badgeLook").value=draft.badge;
    get("heroLook").value=draft.hero;
    get("nameLook").value=draft.brandName;
    get("lettersLook").value=draft.letters;
    get("denseLook").checked=draft.dense;
    for(const [key,,,,,unit] of sliders){
      get("set-"+key).value=draft[key];get("out-"+key).textContent=draft[key]+unit;
    }
    dialog.querySelectorAll("[data-glyph]").forEach((el,i)=>{
      el.setAttribute("aria-pressed",i===draft.logo);
      el.firstChild.src=emblem({...draft,logo:i,badge:0},accent);
    });
    dialog.querySelectorAll("[data-wall-id]").forEach(el=>{
      const i=+el.dataset.wallId;
      if(previousAccent!==accent)el.style.background=paper(i,accent)+" center/cover, var(--look-ground)";
      el.setAttribute("aria-pressed",draft.wall===i);
    });
    previousAccent=accent;
    if(previousPhotos!==draft.photos){
      miniURLs.forEach(u=>URL.revokeObjectURL(u));
      miniURLs=draft.photos.map(f=>URL.createObjectURL(f));
      get("myWalls").replaceChildren(...miniURLs.map((u,i)=>{
        const btn=document.createElement("button");
        btn.style.background='url("'+u+'") center/cover';btn.setAttribute("aria-label","Свои обои "+(i+1));
        btn.onclick=()=>{draft.wall=7;draft.picture=draft.photos[i];update()};
        return btn;
      }));
      previousPhotos=draft.photos;
    }
    Array.from(get("myWalls").children).forEach((el,i)=>el.setAttribute("aria-pressed",draft.wall===7&&draft.picture===draft.photos[i]));
  }
  async function upload(input,name){
    const files=Array.from(input.files);input.value="";
    if(!files.length)return;
    const session=draft;
    get("lookSave").disabled=true;
    try{
      if(name==="pic"&&draft.photos.length+files.length>8)throw Error("Можно хранить до 8 обоев. Удали лишние или выбери меньше файлов.");
      for(const file of files){
        if(name==="type"){
          if(file.size>5*1024*1024||!/\.(woff2?|otf|ttf)$/i.test(file.name))throw Error("Выбери TTF, OTF, WOFF или WOFF2 до 5 МБ.");
          await new FontFace("LookTest",await file.arrayBuffer()).load();
        }else{
          if(file.size>12*1024*1024||!/^image\/(jpeg|png|webp)$/.test(file.type))throw Error("Выбери JPG, PNG или WebP до 12 МБ.");
          const bitmap=await createImageBitmap(file);
          bitmap.close();
        }
      }
      if(session!==draft||!dialog.open)return;
      if(name==="type"){draft.face=files[0];draft.font=5}
      if(name==="logo"){draft.logoFile=files[0];draft.logo="file"}
      if(name==="pic"){draft.photos=[...draft.photos,...files];draft.picture=files[0];draft.wall=7}
      update();
    }catch(e){get("lookError").textContent=e.name==="Error"?e.message:"Не удалось прочитать файл. Выбери другой."}
    finally{get("lookSave").disabled=false}
  }
  const sliders=[
    ["shade","Затемнение",35,90,5,"%"],["blur","Размытие",0,16,1," px"],
    ["position","Положение по горизонтали",0,100,5,"%"],["vertical","Положение по вертикали",0,100,5,"%"],
    ["radius","Скругление",0,32,2," px"],["opacity","Плотность карточек",65,100,5,"%"],
    ["size","Размер текста",14,22,1," px"]
  ];
  function slider(id){
    const [,label,min,max,step]=sliders.find(a=>a[0]===id);
    return '<label class="lookSlide">'+label+'<output id="out-'+id+'"></output><input type="range" min="'+min+'" max="'+max+'" step="'+step+'" id="set-'+id+'"></label>';
  }
  function options(list){
    return list.map((name,i)=>'<option value="'+i+'">'+name+'</option>').join("");
  }
  function setPage(i){
    dialog.querySelectorAll("[data-tablook]").forEach((el,k)=>el.setAttribute("aria-pressed",k===i));
    dialog.querySelectorAll(".lookSection").forEach((el,k)=>el.hidden=k!==i);
    dialog.querySelector(".stylesMain").scrollTop=0;
  }
  function build(){
    dialog=document.createElement("dialog");dialog.id="stylesPanel";
    dialog.setAttribute("aria-labelledby","stylesTitle");
    dialog.innerHTML='<div class="stylesHead"><h2 id="stylesTitle">Оформление</h2><button id="lookClose" aria-label="Отменить и закрыть">×</button></div>'+
      '<div class="lookTabs">'+["Темы","Обои","Лого","Стиль"].map((t,i)=>'<button data-tablook="'+i+'">'+t+'</button>').join("")+'</div>'+
      '<div class="stylesMain"><button class="soft wide" id="importLook" hidden>Вернуть старую тему с устройства</button><div id="lookDemo"><img id="demoLogo" alt=""><b id="demoName"></b><small>Аа Бб Вв · 123</small></div>'+
      '<div class="lookSection"><h3>Готовые темы</h3><div id="looks">'+presets.map((a,k)=>'<button data-preset="'+k+'"><span></span>'+a[0]+'</button>').join("")+'</div>'+
      '<label class="lookRow">Цвет акцента<input id="colorLook" type="color"></label></div>'+
      '<div class="lookSection"><h3>Мои обои</h3><div class="fileRow"><select id="wallChoice" aria-label="Обои">'+options(walls)+'</select><button id="picPick">Загрузить</button><input id="picLook" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden></div>'+
      '<p class="fine">До 8 картинок JPG, PNG или WebP, до 12 МБ каждая.</p><div id="myWalls"></div><button class="lookRemove" id="picRemove">Удалить выбранные обои</button>'+
      slider("shade")+slider("blur")+slider("position")+slider("vertical")+'<h3>Коллекция</h3><div id="wallTiles"></div></div>'+
      '<div class="lookSection"><h3>Логотип</h3><button class="soft wide" id="makeLogo">Сгенерировать значок</button>'+
      '<div id="logoTiles"></div><div class="fileRow"><button id="logoPick">Загрузить логотип</button><input id="logoLook" type="file" accept="image/png,image/jpeg,image/webp" hidden><button id="myLogo">Мой файл</button></div><button class="lookRemove" id="logoRemove">Удалить логотип</button><button id="logoSavePNG">Скачать PNG</button>'+
      '<label>Название в шапке<input id="nameLook" maxlength="24" placeholder="Решатель ДЗ"></label>'+
      '<div class="fileRow"><input id="lettersLook" maxlength="3" placeholder="ДЗ" aria-label="Инициалы"><button id="monogram">Инициалы</button></div>'+
      '<label class="lookRow">Цвет значка<input id="logoTint" type="color"></label>'+
      '<label>Форма значка<select id="badgeLook">'+options(["Без фона","Квадрат","Круг"])+'</select></label>'+
      '<label>Иллюстрация на главной<select id="heroLook">'+options(["Самолёт","Мой логотип","Скрыть"])+'</select></label></div>'+
      '<div class="lookSection"><h3>Шрифт</h3><div class="fileRow"><select id="fontChoice" aria-label="Шрифт">'+options(fonts.map((s,i)=>i===5?"Свой шрифт":s))+'</select><button id="typePick">Загрузить</button><input id="typeLook" type="file" accept=".ttf,.otf,.woff,.woff2" hidden></div>'+
      '<button class="lookRemove" id="typeRemove">Удалить свой шрифт</button><p class="fine">TTF, OTF, WOFF или WOFF2 до 5 МБ.</p>'+
      slider("size")+slider("radius")+slider("opacity")+'<label class="lookRow">Компактный режим<input type="checkbox" id="denseLook"></label></div>'+
      '<p class="fine">При сохранении настройки, все обои, логотип и шрифт загружаются в твой аккаунт. Большие изображения сжимаются.</p></div>'+
      '<div id="lookError" role="alert"></div><div class="stylesFoot"><button id="lookReset">Сбросить</button><button class="primary" id="lookSave">Сохранить</button></div>';
    document.body.append(dialog);
    dialog.querySelectorAll("[data-tablook]").forEach((el,i)=>el.onclick=()=>setPage(i));
    dialog.querySelectorAll("[data-preset]").forEach((el,i)=>{
      const [,base,c,wall,font]=presets[i];
      el.style.setProperty("--sample",c);
      el.firstChild.style.background=paper(wall,c)+" center/cover,radial-gradient(ellipse at 70% 20%,"+c+"66,transparent 70%),"+base;
      el.onclick=()=>{Object.assign(draft,{theme:i,wall,font,tint:"",shade:55,blur:0,radius:i===4?4:i===5?30:20});update()};
    });
    walls.forEach((name,i)=>{
      if(i===7)return;
      const btn=document.createElement("button");btn.title=name;btn.setAttribute("aria-label",name);
      btn.dataset.wallId=i;
      btn.onclick=()=>{draft.wall=i;update()};
      get("wallTiles").append(btn);
    });
    glyphs.forEach(([name],i)=>{
      const btn=document.createElement("button");btn.title=name;btn.setAttribute("aria-label",name);
      btn.dataset.glyph=i;btn.append(new Image());
      btn.onclick=()=>{draft.logo=i;draft.badge=0;draft.logoColor="";update()};
      get("logoTiles").append(btn);
    });
    for(const [id,key] of [["wallChoice","wall"],["fontChoice","font"],["badgeLook","badge"],["heroLook","hero"]])
      get(id).onchange=e=>{draft[key]=+e.target.value;update()};
    for(const [id,key] of [["colorLook","tint"],["logoTint","logoColor"],["nameLook","brandName"],["lettersLook","letters"]])
      get(id).oninput=e=>{draft[key]=e.target.value;if(key==="letters")draft.logo="letters";if(key==="logoColor"&&draft.logo==="file")draft.logo=4;update()};
    for(const [key] of sliders)get("set-"+key).oninput=e=>{draft[key]=+e.target.value;update()};
    get("denseLook").onchange=e=>{draft.dense=e.target.checked;update()};
    get("logoSavePNG").onclick=async()=>{
      try{
        const img=new Image();
        img.src=get("demoLogo").src;
        await img.decode();
        const canvas=document.createElement("canvas");
        canvas.width=canvas.height=1024;
        const scale=1024/Math.max(img.naturalWidth,img.naturalHeight);
        const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
        canvas.getContext("2d").drawImage(img,(1024-w)/2,(1024-h)/2,w,h);
        const link=document.createElement("a");
        link.href=canvas.toDataURL();link.download="logo.png";link.click();
      }catch{get("lookError").textContent="Не получилось сохранить значок."}
    };
    get("makeLogo").onclick=()=>{Object.assign(draft,randomLogo());update()};
    get("monogram").onclick=()=>{draft.logo="letters";draft.badge=2;update()};
    get("myLogo").onclick=()=>{draft.logo="file";update()};
    for(const name of ["pic","type","logo"]){
      get(name+"Pick").onclick=()=>get(name+"Look").click();
      get(name+"Look").onchange=e=>upload(e.target,name);
      get(name+"Remove").onclick=()=>{
        if(name==="pic"){
          draft.photos=draft.photos.filter(f=>f!==draft.picture);
          draft.picture=draft.photos[0]||null;draft.wall=draft.picture?7:0;
        }else if(name==="logo"){draft.logoFile=null;draft.logo=0}
        else{draft.face=null;draft.font=0}
        update();
      };
    }
    get("lookReset").onclick=()=>{
      const {picture,photos,face,logoFile}=draft;
      draft={...defaults(),picture,photos,face,logoFile};
      update();
    };

    get("lookClose").onclick=()=>dialog.close();
    dialog.onclose=()=>{draft=null;apply(saved)};
    get("importLook").onclick=()=>{draft={...legacy};update()};
    dialog.oncancel=e=>{if(writing)e.preventDefault()};
    get("lookSave").onclick=async()=>{
      if(writing)return;
      writing=true;
      const btn=get("lookSave");
      const lock=on=>{
        for(const node of dialog.querySelectorAll(".stylesMain,.lookTabs,#lookReset,#lookClose"))node.inert=on;
        btn.disabled=on;
      };
      try{
        lock(true);
        get("lookError").textContent="";
        btn.textContent="Сохраняю…";
        await saveAccount({...draft});
        dialog.close();toast("Оформление сохранено в аккаунте");
      }catch(error){get("lookError").textContent=error.message||"Не удалось сохранить оформление."}
      finally{writing=false;lock(false);btn.textContent="Сохранить"}
    };
  }
  return {async init(id){
    uid=id;
    try{
      db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open("reshaiAppearance",1);
        req.onupgradeneeded=()=>req.result.createObjectStore("looks");
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      const stored=await storage("readonly");
      if(stored?.state){
        saved={...defaults(),...stored.state};manifest=stored.meta;cloudRevision=stored.rev;legacy=stored.legacy;
        remember(saved,manifest);
      }else if(stored){
        saved={...defaults(),...stored};
        if(saved.picture&&!saved.photos.length)saved.photos=[saved.picture];
        legacy=saved;
      }
    }catch{}
    await apply(saved).catch(()=>{saved=defaults();cloudRevision=null;manifest=null;apply(saved)});
    await sync();
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync()});
    get("styleOpen").hidden=false;
    get("styleOpen").onclick=()=>{
      if(!dialog)build();
      get("importLook").hidden=!legacy||!cloudRevision;
      draft={...saved};setPage(0);update();dialog.showModal();dialog.querySelector(".stylesMain").scrollTop=0;
    };
  }};
})();
