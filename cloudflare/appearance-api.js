// Files are split into 768 KiB blocks. Only the authenticated owner can read them.
const hex=/^[a-f0-9]{64}$/;
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const bad=()=>reply({error:"Не удалось проверить оформление. Проверь файлы и настройки."},400);
const conflict=()=>reply({error:"Оформление уже изменено на другом устройстве. Обнови страницу перед сохранением."},409);
const fields={theme:11,wall:19,font:5,shade:90,badge:2,hero:2,radius:32,size:22,opacity:100,position:100,vertical:100,blur:16};
function validate(s){
  if(!s||typeof s!=="object"||JSON.stringify(s).length>24000)return;
  for(const [key,max] of Object.entries(fields))
    if(!Number.isInteger(s[key])||s[key]<0||s[key]>max)return;
  if(s.size<14||s.opacity<65||s.shade<35||typeof s.dense!=="boolean")return;
  for(const color of [s.tint,s.logoColor])if(typeof color!=="string"||!/^($|#[0-9a-f]{6}$)/i.test(color))return;
  if(typeof s.letters!=="string"||s.letters.length>3||typeof s.brandName!=="string"||s.brandName.length>24)return;
  if(!["file","made","letters"].includes(s.logo)&&!(Number.isInteger(s.logo)&&s.logo>=0&&s.logo<12))return;
  if(s.logo==="made"&&(!Number.isSafeInteger(s.seed)||s.seed<0))return;
  if(!Array.isArray(s.photos)||s.photos.length>8||!Number.isInteger(s.picture)||s.picture< -1||s.picture>=s.photos.length)return;
  if((s.wall===7&&s.picture<0)||(s.font===5&&!s.face)||(s.logo==="file"&&!s.logoFile))return;
  const ids=new Set();
  for(const file of [...s.photos,s.face,s.logoFile]){
    if(file===null)continue;
    if(!file||!Array.isArray(file.parts)||!file.parts.length||file.parts.length>(file===s.face?7:16))return;
    if(file!==s.face&&!["image/png","image/jpeg","image/webp"].includes(file.type))return;
    for(const id of file.parts){
      if(typeof id!=="string"||!hex.test(id))return;
      ids.add(id);
    }
  }
  if(s.photos.includes(null)||(s.face!==null&&s.face.type!=="application/octet-stream"))return;
  return JSON.stringify([...ids]);
}
export async function appearance({uid,path,post,input,db,sql,one,run}){
  if(path==="appearance"&&!post){
    const row=await one("SELECT revision,settings FROM appearance WHERE uid=?",uid);
    return reply(row?{revision:row.revision,settings:JSON.parse(row.settings)}:{revision:0});
  }
  if(path.startsWith("appearance/part/")&&!post){
    const digest=path.slice("appearance/part/".length);
    if(!hex.test(digest))return bad();
    const row=await one("SELECT payload FROM appearance_parts WHERE uid=? AND digest=?",uid,digest);
    return row?reply(row):reply({error:"Файл обновился. Перезагрузи страницу."},404);
  }
  if(path==="appearance/part"&&post){
    const {digest,payload}=input;
    if(typeof digest!=="string"||!hex.test(digest)||typeof payload!=="string"||!payload.length||payload.length>1048576)return bad();
    let raw;
    try{raw=atob(payload)}catch{return bad()}
    const bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    if(actual!==digest)return bad();
    // Discard abandoned uploads, never parts referenced by a current profile.
    await run("DELETE FROM appearance_parts WHERE touched < unixepoch()-86400 AND touched>0");
    const result=await run(
      "INSERT INTO appearance_parts(uid,digest,payload,bytes,touched) SELECT ?,?,?,?,unixepoch() "+
      "WHERE (SELECT coalesce(sum(bytes),0) FROM appearance_parts WHERE uid=?)+?<=44040192 "+
      "AND (SELECT coalesce(sum(bytes),0) FROM appearance_parts INDEXED BY appearance_size)+?<=335544320 "+
      "ON CONFLICT(uid,digest) DO UPDATE SET touched=CASE WHEN touched=0 THEN 0 ELSE unixepoch() END",
      uid,digest,payload,payload.length,uid,payload.length,payload.length);
    if(!result.meta.changes)return reply({error:"Недостаточно места в базе. Попробуй файл меньшего размера."},413);
    return reply({ok:true});
  }
  if(path!=="appearance"||!post)return bad();
  const ids=validate(input.settings),rev=input.revision;
  if(!ids||!Number.isSafeInteger(rev)||rev<0)return bad();
  // A single atomic batch prevents a stale tab or failed upload replacing the active set.
  const body=JSON.stringify(input.settings);
  const statement="INSERT INTO appearance(uid,revision,settings) SELECT ?,?,? "+
    "WHERE coalesce((SELECT revision FROM appearance WHERE uid=?),0)=? "+
    "AND NOT EXISTS(SELECT value FROM json_each(?) EXCEPT SELECT digest FROM appearance_parts WHERE uid=?) "+
    "ON CONFLICT(uid) DO UPDATE SET revision=excluded.revision,settings=excluded.settings";
  const guard="uid=? AND EXISTS(SELECT 1 FROM appearance WHERE uid=? AND revision=? AND settings=?)";
  const args=[uid,uid,rev+1,body,ids];
  const [write]=await db.batch([
    sql(statement,uid,rev+1,body,uid,rev,ids,uid),
    sql("UPDATE appearance_parts SET touched=0 WHERE "+guard+" AND touched>0 AND digest IN (SELECT value FROM json_each(?))",...args),
    sql("DELETE FROM appearance_parts WHERE "+guard+" AND touched=0 AND digest NOT IN (SELECT value FROM json_each(?))",...args)
  ]);
  if(!write.meta.changes)return conflict();
  return reply({revision:rev+1});
}
