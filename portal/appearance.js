window.appearance=(()=>{
  // name, background, highlight, wallpaper, typography, plane hue rotation
  const presets=[
    ["Полёт","#07090e","#79a6ff",0,0,0],
    ["Тайга","#061811","#68e3ad",1,1,-65],
    ["Закат","#221011","#ff9968",2,2,162],
    ["Орбита","#061721","#65dff6",3,0,-28],
    ["Карбон","#0c0d0e","#e8e9ea",4,3,0],
    ["Сакура","#210f19","#ff93b9",5,0,125]
  ];
  const fonts=["Manrope","Georgia","Trebuchet MS","Consolas","Arial","LocalStudent"];
  const walls=["Сетка","Горы","Солнце","Звёзды","Линии","Волны","Без рисунка","Свои обои"];
  const defaults=()=>({theme:0,wall:0,font:0,shade:55,tint:"",picture:null,face:null});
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
  function pattern(i,color){
    let shape="";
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
    if(!art.has(key))art.set(key,pattern(i,color));
    return art.get(key);
  }
  async function apply(state){
    const token=++revision,root=document.documentElement;
    const [,base,accent,,,hue]=presets[state.theme],tint=state.tint||accent;
    if(photoUrl){URL.revokeObjectURL(photoUrl);photoUrl=null}
    if(state.wall===7&&state.picture)photoUrl=URL.createObjectURL(state.picture);
    const bg=photoUrl?'url("'+photoUrl+'")':paper(state.wall,accent);
    const rgb=tint.match(/[a-f0-9]{2}/gi).map(x=>parseInt(x,16));
    const bright=rgb[0]*.21+rgb[1]*.72+rgb[2]*.07;
    const vars={lift:Math.max(14,Math.ceil(100*(145-bright)/(256-bright)))+"%",ground:base,highlight:tint,art:bg,shade:state.shade/100,turn:hue+"deg",type:'"'+fonts[state.font]+'",Manrope,sans-serif'};
    for(const [k,v] of Object.entries(vars))root.style.setProperty("--look-"+k,v);
    root.dataset.look=state.theme;
    root.dataset.wall=state.wall;
    if(loadedFace&&state.font!==5){document.fonts.delete(loadedFace);loadedFace=null}
    if(state.font===5&&state.face){
      const face=await new FontFace("LocalStudent",await state.face.arrayBuffer()).load();
      if(token!==revision)return;
      if(loadedFace)document.fonts.delete(loadedFace);
      document.fonts.add(face);loadedFace=face;
    }
  }
  function update(){
    dialog.querySelectorAll("[data-preset]").forEach((el,i)=>el.setAttribute("aria-pressed",i===draft.theme&&!draft.tint));
    get("wallChoice").options[7].hidden=!draft.picture;
    get("fontChoice").options[5].hidden=!draft.face;
    get("wallChoice").value=draft.wall;
    get("fontChoice").value=draft.font;
    get("dimLook").value=draft.shade;
    get("dimValue").textContent=draft.shade+"%";
    get("colorLook").value=draft.tint||presets[draft.theme][2];
    get("picRemove").hidden=!draft.picture;
    get("typeRemove").hidden=!draft.face;
    get("lookError").textContent="";
    apply(draft).catch(()=>get("lookError").textContent="Не удалось применить шрифт.");
  }
  async function upload(input,font){
    const file=input.files[0];input.value="";
    if(!file)return;
    const session=draft;
    get("lookSave").disabled=true;
    try{
      if(file.size> (font?5:12)*1024*1024)throw Error(font?"Шрифт должен быть до 5 МБ.":"Выбери изображение до 12 МБ.");
      if(font){
        if(!/\.(woff2?|otf|ttf)$/i.test(file.name))throw Error("Подойдут TTF, OTF, WOFF и WOFF2.");
        await new FontFace("LookTest",await file.arrayBuffer()).load();
      }else{
        if(!/^image\/(jpeg|png|webp)$/.test(file.type))throw Error("Подойдут JPG, PNG и WebP.");
        const bitmap=await createImageBitmap(file);
        bitmap.close();
      }
      if(session!==draft||!dialog.open)return;
      if(font){draft.face=file;draft.font=5}
      else{draft.picture=file;draft.wall=7}
      update();
    }catch(e){get("lookError").textContent=e.name==="Error"?e.message:"Не удалось прочитать файл. Выбери другой."}
    finally{get("lookSave").disabled=false}
  }
  function build(){
    dialog=document.createElement("dialog");dialog.id="stylesPanel";
    dialog.setAttribute("aria-labelledby","stylesTitle");
    dialog.innerHTML='<div class="stylesHead"><h2 id="stylesTitle">Оформление</h2><button id="lookClose" aria-label="Отменить и закрыть">×</button></div>'+
      '<div class="stylesMain"><div id="lookDemo"><b>Решай ДЗ <em>по фото.</em></b><small>Аа Бб Вв · 123</small></div>'+
      '<h3>Готовые темы</h3><div id="looks">'+presets.map(([title,bg,color,i],k)=>'<button data-preset="'+k+'"><span></span>'+title+'</button>').join("")+'</div>'+
      '<label class="lookRow">Цвет акцента<input id="colorLook" type="color"></label>'+
      '<h3>Обои</h3><div class="fileRow"><select id="wallChoice" aria-label="Обои">'+walls.map((s,i)=>'<option value="'+i+'">'+s+'</option>').join("")+'</select><button id="picPick">Загрузить</button><input id="picLook" type="file" accept="image/png,image/jpeg,image/webp" hidden></div>'+
      '<button class="lookRemove" id="picRemove">Удалить свои обои</button>'+
      '<label class="lookRow">Затемнение <input id="dimLook" type="range" min="35" max="90" step="5"><output id="dimValue"></output></label>'+
      '<h3>Шрифт</h3><div class="fileRow"><select id="fontChoice" aria-label="Шрифт">'+fonts.map((s,i)=>'<option value="'+i+'">'+(i===5?"Свой шрифт":s)+'</option>').join("")+'</select><button id="typePick">Загрузить</button><input id="typeLook" type="file" accept=".ttf,.otf,.woff,.woff2" hidden></div>'+
      '<button class="lookRemove" id="typeRemove">Удалить свой шрифт</button><p class="fine">TTF, OTF, WOFF или WOFF2 до 5 МБ. Обои до 12 МБ. Настройки и файлы сохраняются в этом браузере для твоего профиля.</p></div>'+
      '<div id="lookError" role="alert"></div><div class="stylesFoot"><button id="lookReset">Сбросить</button><button class="primary" id="lookSave">Сохранить</button></div>';
    document.body.append(dialog);
    dialog.querySelectorAll("[data-preset]").forEach((el,i)=>{
      const [,base,c,wall,font]=presets[i];
      el.style.setProperty("--sample",c);
      el.firstChild.style.background=paper(wall,c)+" center/cover,radial-gradient(ellipse at 70% 20%,"+c+"66,transparent 70%),"+base;
      el.onclick=()=>{Object.assign(draft,{theme:i,wall,font,tint:"",shade:55});update()};
    });
    for(const [id,key] of [["wallChoice","wall"],["fontChoice","font"]])get(id).onchange=e=>{draft[key]=+e.target.value;update()};
    get("colorLook").oninput=e=>{draft.tint=e.target.value;update()};
    get("dimLook").oninput=e=>{draft.shade=+e.target.value;get("dimValue").textContent=draft.shade+"%";document.documentElement.style.setProperty("--look-shade",draft.shade/100)};
    for(const name of ["pic","type"]){
      get(name+"Pick").onclick=()=>get(name+"Look").click();
      get(name+"Look").onchange=e=>upload(e.target,name==="type");
      get(name+"Remove").onclick=()=>{
        if(name==="pic"){draft.picture=null;draft.wall=0}else{draft.face=null;draft.font=0}
        update();
      };
    }
    get("lookReset").onclick=()=>{draft=defaults();update()};
    get("lookClose").onclick=()=>dialog.close();
    dialog.onclose=()=>{draft=null;apply(saved)};
    get("lookSave").onclick=async()=>{
      const next={...draft};
      try{
        get("lookSave").disabled=true;
        await storage("readwrite",next);
        saved=next;dialog.close();toast("Оформление сохранено");
      }catch{get("lookError").textContent="Браузер не сохранил настройки. Проверь доступ к хранилищу."}
      finally{get("lookSave").disabled=false}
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
      saved=await storage("readonly")||defaults();
    }catch{}
    await apply(saved).catch(()=>{saved=defaults();apply(saved)});
    get("styleOpen").hidden=false;
    get("styleOpen").onclick=()=>{
      if(!dialog)build();
      draft={...saved};update();dialog.showModal();dialog.querySelector(".stylesMain").scrollTop=0;
    };
  }};
})();
