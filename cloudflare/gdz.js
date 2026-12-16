import catalogue from "../portal/library/gdz.json";
const allowed=new Set(catalogue.map(row=>row[0]));
const clean=s=>s.replace(/\s+/g," ").replace(/&nbsp;/g," ").trim().slice(0,90);

// Only public table-of-contents labels and relative links. No answer pages or user data.
export async function contents(path,origin){
  if(!allowed.has(path))return Response.json({error:"Нет такого издания"},{status:404});
  const second=path.startsWith("uchebniki/");
  const base=(second?"https://reshalka.com/":"https://gdz.top/")+path;
  const key=new Request(origin+"/menu-v2/"+path);
  const cache=caches.default;
  const cached=await cache.match(key);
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
