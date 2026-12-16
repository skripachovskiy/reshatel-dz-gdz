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

// Resolve the fragment of the first solution, without storing or serving its contents.
export async function solutionAnchor(url){
  const book=url.searchParams.get("book"),slug=url.searchParams.get("slug");
  if(!allowed.has(book)||book.startsWith("uchebniki/")||!slug||!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,79}$/.test(slug))
    return Response.json({error:"Нет такого задания"},{status:404});
  const key=new Request(url.origin+"/anchor-v1/"+book+"/"+slug);
  const cached=await caches.default.match(key);
  if(cached)return cached;
  let anchor="",id="",label="";
  const parser=new HTMLRewriter().on("details.solution",{
    element(el){id=el.getAttribute("id")||""}
  }).on("details.solution > summary",{
    element(el){
      label="";
      el.onEndTag(()=>{
        if(!anchor&&/^solution_\d+$/.test(id)&&/решени|ответ/i.test(label))anchor=id;
      });
    },
    text(t){if(label.length<120)label+=t.text}
  });
  try{
    const r=await fetch("https://gdz.top/"+book+"/"+slug,{redirect:"manual",signal:AbortSignal.timeout(3500)});
    if(r.ok&&r.headers.get("content-type")?.includes("text/html"))
      await parser.transform(r).body.pipeTo(new WritableStream());
  }catch{}
  const response=Response.json({anchor:anchor||"first_switcher"},{headers:{"Cache-Control":"public,max-age=86400"}});
  if(anchor)await caches.default.put(key,response.clone()).catch(()=>{});
  return response;
}
