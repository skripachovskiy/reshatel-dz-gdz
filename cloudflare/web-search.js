import {extraBooks} from "./extra-gdz.js";
import books from "../portal/library/gdz.json";
import routes from "./web-books.json";

const fold=s=>String(s||"").toLowerCase().replace(/ё/g,"е").replace(/\s+/g," ").trim();
const years=s=>s.match(/(?:19|20)\d{2}/g)?.map(Number)||[];
const exercises=/(?:номер(?: задания)?|задание|упр(?:ажнение)?\.?|задача|№)\s*№?\s*(\d+(?:[.-]\d+)*[а-яa-z]?)/i;
const sources=["otvetkin.info","shpargach.ru","pro-schools.ru","budu5.com","gdz.ru","uchim.org","gdzii.ru","www.euroki.org","reshak.ru","znaija.ru","reshator.com","gdzkit.com"];
const clean=s=>s.replace(/&nbsp;|\u00a0/g," ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/\s*\n\s*/g,"\n").replace(/  +/g," ").trim();
const notFound="Не нашёл подтверждённого условия в интернете. Проверь издание, часть и номер задания.";
const reply=data=>Response.json(data,{headers:{"Cache-Control":"no-store"}});
function metadata(b,n){
  const [,grade,subject,title,info]=b;
  const author=info?title.split(",")[0].trim():title.split(/класс/i).pop().match(/[А-ЯЁ][а-яё-]{2,}/)?.[0];
  const root=subject==="Русская литература"?"русская литератур":subject.split(" ")[0].replace(/(?:ий|ая|ое|ие|а|я)$/i,"");
  const edition=years(info||title);
  return {n,grade,subject,author,root:fold(root),edition,
    part:(title+" "+info).match(/часть\s*(\d+)/i)?.[1],
    workbook:/тетрад|контрольн|дидактич|сборник|тесты/i.test(title+" "+info)};
}
function matches(s,m){
  s=fold(s);
  return s.includes(fold(m.author))&&s.includes(m.root)&&
    new RegExp("(?:^|\\D)"+m.grade+"(?:-й)?\\s*класс").test(s)&&
    /контрольн|дидактич|сборник|тетрад|тесты/i.test(s)===m.workbook;
}
async function html(url,parser){
  const r=await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(6000)});
  if(!r.ok||!r.headers.get("content-type")?.includes("text/html"))throw Error("unavailable");
  await parser.transform(r).body.pipeTo(new WritableStream());
}
// The public search providers receive only catalogue fields and a numeric exercise.
async function search(m){
  const q=encodeURIComponent([m.author,m.grade,"класс",m.subject,"номер",m.n].join(" "));
  const results=await Promise.allSettled([
    "https://freeserp.ai/api.php?index=web&size=20&q="+q,
    "https://api.mwmbl.org/api/v2/search/?q="+q
  ].map(async url=>{
    const r=await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(8500),cf:{cacheTtl:3600,cacheEverything:true}});
    if(!r.ok)throw Error();
    return (await r.json()).results||[];
  }));
  const urls=[],excerpts=[];
  for(const entry of results){
    if(entry.status!=="fulfilled"||!Array.isArray(entry.value))continue;
    for(const result of entry.value.slice(0,20)){
      try{
        const u=new URL(result.url);
        if(u.protocol!=="https:"||u.port||u.username||u.password)continue;
        const title=Array.isArray(result.title)?result.title.map(x=>x.value).join(""):result.title;
        if(!matches(title,m)||fold(title).match(exercises)?.[1]?.replace("-",".")!==m.n)continue;
        // Outside supported parsers, never fetch a search-supplied URL.
        // Only offer a bounded statement when both ends are present in the index.
        const snippet=result.snippet||result.extract;
        const text=clean(Array.isArray(snippet)?snippet.map(x=>x.value).join(""):String(snippet||""))
          .match(/(?:^|\s)условие(?: задания)?\s*[:.]\s*(.{12,750}?)\s+(?:решение|ответ)\s*[:.]/i)?.[1];
        const yr=years(title)[0];
        if(text&&!/…|\.{3}|рисунк|таблиц|https?:|[<>]|инструкци/i.test(text)&&
           (!yr||!m.edition.length||(yr>=m.edition[0]&&yr<=m.edition.at(-1))))
          excerpts.push({text,year:yr,source:u.hostname,exact:false});
        if(sources.includes(u.host)){u.hash="";urls.push(u.href)}
      }catch{}
    }
  }
  return {urls:urls.slice(0,4),excerpts,online:results.some(x=>x.status==="fulfilled")};
}
// Some search indexes list only the textbook. Resolve the number in its public contents.
async function catalogueUrls(m){
  const hits=routes.filter(([path,title])=>path.includes("/"+m.grade+"-klass/")&&matches(title,m)).slice(0,4);
  const urls=[];
  await Promise.allSettled(hits.map(async ([path])=>{
    if(path.startsWith("uchebniki/")){
      urls.push("https://shpargach.ru/"+path+"/zadanie/"+m.n);
      return;
    }
    const parser=new HTMLRewriter().on("a[data-value][href]",{element(el){
      const href=el.getAttribute("href").split("#")[0];
      if(el.getAttribute("data-value")===m.n&&href.startsWith("/"+path+"/")&&/^[a-z0-9/_.-]+$/i.test(href))
        urls.push("https://otvetkin.info"+href);
    }});
    await html("https://otvetkin.info/"+path,parser);
  }));
  return urls;
}
async function readTask(url,m){
  const source=new URL(url).hostname;
  let title="",label="",year,block;
  const blocks=[];
  const parser=new HTMLRewriter().on("title",{text(t){if(title.length<500)title+=t.text}})
    .on("h2",{element(el){label="";el.onEndTag(()=>{year=/условие/i.test(label)?years(label)[0]:null})},text(t){label+=t.text}});
  const selector=source==="otvetkin.info"?".text-task":source==="shpargach.ru"?".problem-statement":
    source==="pro-schools.ru"?"article.gdz-solve p":'[itemprop="question"]';
  parser.on(selector,{
    element(el){
      if(source==="pro-schools.ru"&&blocks.length)return;
      block={text:"",year};blocks.push(block);
      el.onEndTag(()=>block=null);
    },
    text(t){if(block&&block.text.length<6000)block.text+=t.text}
  }).on(selector+" *",{element(el){
    if(!block)return;
    if(["script","style","img","svg","iframe","video","table","math","form"].includes(el.tagName))block.incomplete=true;
    if(["p","br","li"].includes(el.tagName))block.text+="\n";
    if(el.tagName==="sup")block.text+="^";
    if(el.tagName==="sub")block.text+="_";
  }});
  await html(url,parser);
  title=fold(clean(title));
  if(!matches(title,m)||title.match(exercises)?.[1]?.replace("-",".")!==m.n)return [];
  const part=title.match(/часть\s*(\d+)/)?.[1];
  if(part&&m.part&&part!==m.part)return [];
  const found=[];
  for(const b of blocks){
    b.text=clean(b.text);
    if(b.incomplete||b.text.length<8||b.text.length>5800||/рисунк|рис\.|таблиц|черт[её]ж|по тексту|https?:|реклам|ответ:|решение:|инструкци[ию] (систем|модел)/i.test(b.text))continue;
    const yr=b.year||years(title)[0];
    if(yr&&m.edition.length&&(yr<m.edition[0]||yr>m.edition.at(-1)))continue;
    found.push({text:b.text,source,year:yr,exact:!!(yr&&m.edition.length&&(!m.part||m.part===part))});
  }
  return found;
}
export async function webCondition(url){
  const path=url.searchParams.get("book");
  const book=extraBooks.get(path)||books.find(b=>b[0]===path);
  const n=fold(url.searchParams.get("number")).replace(/[№\s]/g,"").replace(/[,-]/g,".");
  if(!book||!/^\d{1,5}(?:\.\d{1,5})?[а-яa-z]?$/.test(n))return reply({error:notFound});
  const m=metadata(book,n);
  if(!m.author)return reply({error:notFound});
  const [web,direct]=await Promise.all([search(m),catalogueUrls(m)]);
  const urls=[...new Set([...web.urls,...direct])].slice(0,7);
  const reads=await Promise.allSettled(urls.map(url=>readTask(url,m)));
  const candidates=reads.flatMap(r=>r.status==="fulfilled"?r.value:[]);
  candidates.push(...web.excerpts);
  const unique=new Map();
  for(const task of candidates.sort((a,b)=>Number(b.exact)-Number(a.exact))){
    const key=fold(task.text).replace(/[–−]/g,"-").replace(/\s+/g,"");
    if(!unique.has(key))unique.set(key,task);
  }
  const tasks=[...unique.values()];
  if(!extraBooks.has(path)&&tasks.filter(c=>c.exact).length===1)return reply({...tasks[0],pictures:[]});
  if(tasks.length)return reply({candidates:tasks.slice(0,5)});
  return reply({error:web.online?notFound:"Поиск временно недоступен. Попробуй позже."});
}
