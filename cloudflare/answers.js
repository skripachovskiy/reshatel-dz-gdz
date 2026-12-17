import rach from "../portal/library/rach.json";
const key=s=>s.trim().replace(/\s+/g," ");
const collection=new Map(rach.filter(x=>x.solutionText).map(x=>[key(x.task),x]));

// No private feed rows are used for shared matches.
export async function inLibrary(all,task){
  const found=await all("SELECT solutionText FROM exercises WHERE task=? AND length(trim(solutionText))>0 LIMIT 2",task);
  if(found.length===1)return {answer:found[0].solutionText,source:"Школьная база"};
  const item=collection.get(key(task));
  if(item)return {answer:"Ответ: "+item.solutionText,source:"Рачинский · № "+item.num};
}

// A small exact integer calculator. Leave fractions and unsupported syntax to the model.
export function calculate(task){
  const s=task.replace(/^(?:вычисли(?:те)?|сколько будет|реши(?:те)?)\s*:?\s*/i,"")
    .replace(/[=?]\s*$/,"").replace(/[×·]/g,"*").replace(/[÷:]/g,"/").replace(/−/g,"-");
  if(s.length>160||!/^[0-9+*/()\s-]+$/.test(s)||/\d\s+\d/.test(s))return;
  const tokens=s.match(/\d+|[()+*/-]/g)||[],steps=[];
  let i=0;
  const safe=x=>{if(!Number.isSafeInteger(x))throw Error();return x};
  function term(){
    const t=tokens[i++];
    if(t==="-")return -term();
    if(t==="("){
      const x=sum();
      if(tokens[i++]!==")")throw Error();
      return x;
    }
    return safe(Number(t));
  }
  function operation(left,op,right){
    const value=safe(op==="+"?left+right:op==="-"?left-right:op==="*"?left*right:left/right);
    steps.push(left+" "+({"*":"×","/":"÷"}[op]||op)+" "+(right<0?"("+right+")":right)+" = "+value);
    return value;
  }
  function product(){
    let x=term();
    while(["*","/"].includes(tokens[i]))x=operation(x,tokens[i++],term());
    return x;
  }
  function sum(){
    let x=product();
    while(["+","-"].includes(tokens[i]))x=operation(x,tokens[i++],product());
    return x;
  }
  try{
    const x=sum();
    if(i===tokens.length&&steps.length)return {answer:steps.join("\n")+"\n\nОтвет: "+x,source:"Встроенный калькулятор"};
  }catch{}
}
