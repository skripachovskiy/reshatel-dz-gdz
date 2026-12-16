import catalogue from "../portal/library/gdz.json";
const allowed=new Set(catalogue.map(row=>row[0]));
const clean=s=>s.replace(/\s+/g," ").replace(/&nbsp;/g," ").trim().slice(0,90);

// Only public table-of-contents labels and relative links. No answer pages or user data.
export async function contents(path,origin,refresh=false){
  if(!allowed.has(path))return Response.json({error:"Нет такого издания"},{status:404});
  const second=path.startsWith("uchebniki/");
  const base=(second?"https://reshalka.com/":"https://gdz.top/")+path;
  const key=new Request(origin+"/menu-v2/"+path);
  const cache=caches.default;
  const cached=!refresh&&await cache.match(key);
  if(cached)return cached;
  const rows=[],seen=new Set(),sections=[];
  let context="";
  const reader=new HTMLRewriter();
  // Each anchor is relative to a single allowlisted book. Preserve duplicate numbers in different sections.
  function watch(selector,done){
    let label="",attrs;
    reader.on(selector,{
      element(el){
        label="";
        attrs=Object.fromEntries(el.attributes);
        el.onEndTag(()=>done(attrs,clean(label)));
      },
      text(t){if(label.length<140)label+=t.text}
    });
  }
  if(second){
    watch(".task_structure .chapter",(a,t)=>{
      const level=Number(a.class?.match(/level-(\d+)/)?.[1]||0);
      if(level<12){sections.length=level;sections.push(t);context=""}
    });
    watch(".task_structure .second",(_,t)=>context=t);
  }else{
    watch("summary",(a,t)=>{context=t});
    watch("span.title",(_,t)=>context=t);
  }
  watch(second?".task_structure a[href]":"a[data-page]",(a,t)=>{
    let href=(a.href||"").split("#")[0];
    const start="/"+path+"/";
    if(!href.startsWith(start))return;
    const slug=href.slice(start.length);
    if(!/^[a-zA-Z0-9._-]{1,80}$/.test(slug)||slug.startsWith(".")||seen.has(slug)||rows.length>=12000)return;
    const isPage=!second&&slug.startsWith("page-");
    const number=clean((isPage?a["data-page"]:a["data-task"])||t);
    if(!number)return;
    const part=slug.match(/^page-(\d+)-/);
    const note=second?[...sections.slice(-2),context].filter(Boolean).join(" · "):
      isPage?(part?"Часть "+part[1]:""):[a["data-page"]?"Стр. "+a["data-page"]:"",context].filter(Boolean).join(" · ");
    seen.add(slug);
    rows.push([number,slug,note,Number(isPage)]);
  });
  try{
    const response=await fetch(base,{redirect:"manual",signal:AbortSignal.timeout(10000)});
    if(response.ok&&response.headers.get("content-type")?.includes("text/html")){
      await reader.transform(response).body.pipeTo(new WritableStream());
    }
  }catch{return Response.json({rows:[]})}
  const result=Response.json({rows},{headers:{"Cache-Control":"public,max-age=86400"}});
  if(rows.length)await cache.put(key,result.clone()).catch(()=>{});
  return result;
}

// Read one requested public exercise. Only structured text, image references
// and same-book exercise choices leave the parser. Never serve upstream HTML.
export async function solution(url){
  const book=url.searchParams.get("book"),slug=url.searchParams.get("slug");
  if(!allowed.has(book)||!slug||!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,79}$/.test(slug))
    return Response.json({error:"Нет такого задания"},{status:404});
  const second=book.startsWith("uchebniki/");
  const origin=second?"https://reshalka.com":"https://gdz.top";
  const parts=[],images=[],choices=new Map();
  let active=second,label="",skip=0,part,volume=0;
  const parser=new HTMLRewriter();
  if(!second){
    parser.on("details.solution",{
      element(el){active=false;el.onEndTag(()=>active=false)}
    }).on("details.solution > summary",{
      element(el){label="";el.onEndTag(()=>active=/решени|ответ|разбор/i.test(label))},
      text(t){if(label.length<200)label+=t.text}
    }).on("details.solution .images img",{
      element(el){if(active&&images.length<20)addImage(el,images)}
    });
    let choice="";
    parser.on(".bookpage-task-buttons a[href]",{
      element(el){
        choice="";
        const path=el.getAttribute("href").split("#")[0],prefix="/"+book+"/";
        if(!path.startsWith(prefix))return;
        const id=path.slice(prefix.length);
        if(/^[\w-][\w.-]{0,79}$/.test(id)&&!id.startsWith("page-")&&choices.size<100)
          el.onEndTag(()=>choices.set(id,clean(choice)));
      },
      text(t){if(choice.length<100)choice+=t.text}
    });
  }
  function addImage(el,out){
    try{
      const src=new URL(el.getAttribute("data-src")||el.getAttribute("src"),origin);
      if(src.origin===origin&&/^\/(media|uploads|images)\//.test(src.pathname)&&!src.username&&!src.password)
        out.push(["img",src.href]);
    }catch{}
  }
  const root=second?"#task-snapshot .markdown":"details.solution .exercisetool";
  const tags=new Set("strong b i em u sup sub ol ul li table thead tbody tr th td code".split(" "));
  const ignore=new Set(["script","style","iframe","button","form","noscript","svg","video","audio"]);
  parser.on(root,{
    element(el){
      if(!active)return;
      part=[];parts.push(part);
      el.onEndTag(()=>{part=null;skip=0});
    },
    text(t){
      if(!part||skip||!t.text)return;
      volume+=t.text.length;
      if(volume>120000)throw Error("size");
      const last=part.at(-1);
      if(last?.[0]==="text")last[1]+=t.text;
      else part.push(["text",t.text]);
    }
  }).on(root+" *",{
    element(el){
      if(!part||skip)return;
      const tag=el.tagName;
      if(ignore.has(tag)){skip++;el.onEndTag(()=>skip--);return}
      if(tag==="img")return addImage(el,part);
      if(tag==="br"){part.push(["line"]);return}
      if(tag==="p"||tag==="div"){el.onEndTag(()=>part?.push(["line"]));return}
      if(tags.has(tag)){part.push(["open",tag]);el.onEndTag(()=>part?.push(["close",tag]))}
    }
  });
  const reply=data=>Response.json(data,{headers:{"Cache-Control":"private, no-store"}});
  try{
    const r=await fetch(origin+"/"+book+"/"+slug,{redirect:"manual",signal:AbortSignal.timeout(10000)});
    if(!r.ok||!r.headers.get("content-type")?.includes("text/html"))throw Error("source");
    await parser.transform(r).body.pipeTo(new WritableStream());
  }catch{return reply({error:"Не удалось загрузить решение. Попробуй ещё раз позже."})}
  const good=parts.filter(p=>p.some(([k,v])=>k==="img"||k==="text"&&v.trim()));
  const tokens=second?good.flat():good[0]||images;
  if(tokens.length)return reply({tokens});
  if(choices.size)return reply({choices:[...choices]});
  return reply({error:"Для этого номера пока нет доступного решения."});
}

// Resolve the printed exercise in this exact edition. Reshalka IDs are not printed numbers.
const normal=s=>String(s||"").replace(/[№\s]/g,"").replace(/[,-]/g,".").toLowerCase();
const missing="Не удалось подтвердить условие в этом издании. Проверь номер, часть и раздел.";
export async function condition(url){
  const book=url.searchParams.get("book"),number=normal(url.searchParams.get("number"));
  let slug=url.searchParams.get("slug");
  const reply=body=>Response.json(body,{headers:{"Cache-Control":"private, no-store"}});
  if(!allowed.has(book)||!number||number.length>90)return reply({error:missing});
  const second=book.startsWith("uchebniki/");
  let matched=false;
  if(!slug){
    const {rows}=await (await contents(book,url.origin,true)).json();
    const found=rows.filter(([n,,,page])=>!page&&normal(n)===number);
    if(found.length>1)return reply({options:found});
    if(found.length){slug=found[0][1];matched=true}
    else if(!second&&/^\d{1,5}(?:\.\d{1,5})?$/.test(number))slug=number.replace(".","-");
    else return reply({error:missing});
  }
  if(!/^[\w-][\w.-]{0,79}$/.test(slug)||slug.startsWith("page-"))return reply({error:missing});
  const origin=second?"https://reshalka.com":"https://gdz.top";
  const base=origin+"/"+book+"/"+slug;
  let heading="",label="",active=second,text="",done=false,table=false;
  const images=[],embedded=[];
  function image(el,list){
    const path=el.getAttribute("data-src")||el.getAttribute("src");
    if(!path)return;
    const src=new URL(path,base);
    if(src.origin===origin&&/^\/(media|uploads|images)\//.test(src.pathname)&&!src.username&&!src.password&&!list.includes(src.href))list.push(src.href);
  }
  const reader=new HTMLRewriter().on("h1",{element(){heading+=" "},text(t){if(heading.length<500)heading+=t.text}});
  if(!second){
    reader.on("details.solution > summary",{
      element(el){label="";active=false;el.onEndTag(()=>active=!done&&/^\s*условие/i.test(label))},
      text(t){label+=t.text}
    }).on("details.solution .images img",{element(el){if(active)image(el,images)}});
  }
  const root=second?".task-block > .markdown":"details.solution .exercisetool";
  let reading=false;
  reader.on(root,{
    element(el){reading=active&&!done;el.onEndTag(()=>{if(reading)done=true;reading=false})},
    text(t){if(reading&&text.length<10000)text+=t.text}
  }).on(root+" *",{
    element(el){
      if(!reading)return;
      if(el.tagName==="img")image(el,embedded);
      if(el.tagName==="table")table=true;
      if(["td","th"].includes(el.tagName))text+=" | ";
      if(["p","br","li","tr"].includes(el.tagName))text+="\n";
      if(el.tagName==="sup")text+="^";
      if(el.tagName==="sub")text+="_";
    }
  });
  try{
    const r=await fetch(base,{redirect:"manual",signal:AbortSignal.timeout(9000)});
    if(!r.ok||!r.headers.get("content-type")?.includes("text/html"))return reply({error:missing});
    await reader.transform(r).body.pipeTo(new WritableStream());
    const printed=heading.match(/(?:номер\s*№?|упражнение\s*№?|задание\s*№?|задача\s*№?)\s*(\d+(?:[.-]\d+)*[а-яa-z]?)/i)?.[1];
    if(printed&&/^\d/.test(number)&&normal(printed)!==number)return reply({error:missing});
    if(!matched&&!printed){
      const {rows}=await (await contents(book,url.origin)).json();
      if(!rows.some(([n,id,,page])=>!page&&slug===id&&normal(n)===number))return reply({error:missing});
    }
    text=text.replace(/&nbsp;|\u00a0/g," ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/\n\s*\n/g,"\n").trim();
    const pics=embedded.length?embedded:(!text||table||/рисунк|рис\.|черт[её]ж|схем[аеу]|таблиц/i.test(text))?images:[];
    if(text.length>5900||pics.length>5||(!pics.length&&text.length<3))return reply({error:missing});
    const pictures=[];
    let size=0;
    for(const src of pics){
      const response=await fetch(src,{redirect:"manual",signal:AbortSignal.timeout(7000)});
      const type=response.headers.get("content-type")?.split(";")[0];
      if(!response.ok||!/^image\/(jpeg|png|webp)$/.test(type)||Number(response.headers.get("content-length"))>5000000)throw Error();
      const bytes=new Uint8Array(await response.arrayBuffer());
      size+=bytes.length;
      if(size>6000000)throw Error();
      let binary="";
      for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      pictures.push("data:"+type+";base64,"+btoa(binary));
    }
    return reply({text,pictures,slug});
  }catch{return reply({error:"Не получилось загрузить условие целиком. Попробуй ещё раз позже."})}
}
