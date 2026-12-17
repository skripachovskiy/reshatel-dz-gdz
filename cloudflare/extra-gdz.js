import menus from "./raketa-menus.json";
import books from "../portal/library/extra-gdz.json";
export const extraBooks=new Map(books.map(b=>[b[0],b]));

export async function extraContents(path,origin){
  if(!extraBooks.has(path))return Response.json({error:"Нет такого издания"},{status:404});
  // Ranges include only consecutive links seen in the public table of contents.
  // Non-numeric links keep their original slug and label.
  if(menus[path]){
    const rows=[];
    for(const [prefix,note,page,first,last] of menus[path]){
      if(last===null)rows.push([first,prefix,note,page]);
      else for(let n=first;n<=last;n++)rows.push([String(n),prefix+n+"/",note,page]);
    }
    return Response.json({rows});
  }
  if(!path.startsWith("ru/"))return Response.json({rows:[]});
  const base="https://gdz.ru/"+path.slice(3)+"/";
  const cache=caches.default,key=new Request(origin+"/extra-menu-v1/"+path);
  const cached=await cache.match(key);
  if(cached)return cached;
  const rows=[],seen=new Set();
  try{
    const res=await fetch(base,{redirect:"manual",signal:AbortSignal.timeout(12000)});
    if(!res.ok)return Response.json({rows:[]});
    const reader=new HTMLRewriter();
    let section="";
    function watch(selector,done){
      let text="";
      reader.on(selector,{
        element(el){
          const href=el.getAttribute("href");
          text="";
          el.onEndTag(()=>done(text.replace(/\s+/g," ").trim(),href));
        },
        text(t){if(text.length<150)text+=t.text}
      });
    }
    for(const tag of ["h2","h3"])watch(tag,t=>section=t.slice(0,80));
    watch("a.task__button[href]",(label,href)=>{
      const url=URL.parse(href,base);
      if(!url?.href.startsWith(base))return;
      const slug=url.href.slice(base.length).split(/[?#]/)[0];
      if(!/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?$/i.test(slug)||seen.has(slug)||rows.length>=10000)return;
      const n=label.replace(/^(?:№|стр\.?|номер|страница)\s*/i,"");
      if(!n||n.length>32)return;
      seen.add(slug);
      rows.push([n,slug,section,Number(/(?:^|[-/])(?:stranica|stranitsa|stranitza|page|str)-|^стр/i.test(slug)||/^стр/i.test(label))]);
    });
    await reader.transform(res).body.pipeTo(new WritableStream());
  }catch{return Response.json({rows:[]})}
  const out=Response.json({rows},{headers:{"Cache-Control":rows.length?"public,max-age=86400":"no-store"}});
  if(rows.length)await cache.put(key,out.clone()).catch(()=>{});
  return out;
}
