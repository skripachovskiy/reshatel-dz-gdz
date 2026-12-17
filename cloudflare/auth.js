const encoder=new TextEncoder();
const bytes=s=>encoder.encode(s);
const random=()=>crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,"0")).join("");
const hash=async s=>hex(await crypto.subtle.digest("SHA-256",bytes(s)));
// Browser retention is separate from server-side revocation.
const cookieLifetime=400*86400;
const untilLogout=-1;
const error=(msg,status=400)=>Response.json({error:msg},{status,headers:{"Cache-Control":"no-store"}});
const reply=(obj,cookie)=>{
  const headers=new Headers({"Cache-Control":"no-store"});
  if(cookie!==undefined)headers.set("Set-Cookie","__Host-reshai="+cookie+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+(cookie?cookieLifetime:0));
  return Response.json(obj,{headers});
};
async function derive(password,salt=random()){
  // Workerd caps a single WebCrypto derivation at 100k iterations.
  let material=bytes(password);
  for(let n=0;n<6;n++){
    const key=await crypto.subtle.importKey("raw",material,"PBKDF2",false,["deriveBits"]);
    material=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",iterations:100000,salt:bytes(salt+":"+n)},key,256);
  }
  return "v1$"+salt+"$"+hex(material);
}
async function matches(password,stored,login,envSalt){
  if(stored?.startsWith("render$")){
    password=await hash(envSalt+login.toLowerCase()+":"+password);
    stored=stored.slice(7);
  }
  const actual=await derive(password,stored?.split("$")[1]);
  return !!stored&&crypto.subtle.timingSafeEqual(bytes(actual),bytes(stored));
}
const valid=p=>typeof p==="string"&&p.length>=8&&p.length<=256&&p.trim().length>=8;
export async function authenticate(ctx){
 const {req,env,sql,one,run,config,input,field,post,path,device,now}=ctx;
 const timestamp=Math.floor(Date.now()/1000);
 const cookie=req.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-reshai=([a-f0-9]{64})(?:;|$)/)?.[1];
 const digest=cookie?await hash(cookie):"";
 const session=digest?await one("SELECT u.*,s.expires AS sessionExpires FROM users u JOIN sessions s ON s.uid=u.uid WHERE s.digest=? AND (s.expires=? OR s.expires>?)",digest,untilLogout,timestamp):null;
 if(path==="public/config"){
   const c=await config();
   return reply({requireHwid:!!c.locked,banner:c.banner,signedIn:!!session},cookie&&!session?"":undefined);
 }
 if(post&&path==="auth/logout"){
   if(digest)await run("DELETE FROM sessions WHERE digest=?",digest);
   return reply({ok:true},"");
 }
 const localRegister=post&&path==="auth/register";
 const login=post&&path==="auth/login";

 let user=session;
 const name=field("login",30).toLowerCase();
 const db=env.DB;
 async function rateLimit(key,max){
   const bucket=await hash(key);
   const item=await one("INSERT INTO auth_limits(bucket,hits,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN expires<=? THEN 1 ELSE hits+1 END, expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING hits",bucket,timestamp+600,timestamp,timestamp);
   return item.hits>max;
 }
 if(localRegister||login){
   if(!/^[a-zа-яё0-9._-]{3,24}$/i.test(name))return error("Логин должен содержать 3–24 буквы, цифры, точки, дефисы или подчёркивания.");
   if(!valid(input.password))return error("Пароль должен содержать от 8 до 256 символов.");
   if(!device)return error("Разреши хранение данных сайта в браузере.");
   if(await rateLimit("name/"+name,12)||await rateLimit("device/"+device,30))return error("Слишком много попыток. Повтори через 10 минут.",429);
   if(login){
     user=await one("SELECT * FROM users WHERE login=?",name);
     if(!await matches(input.password,user?.password_hash,name,env.LEGACY_SALT))return error("Логин или пароль неверный.",401);
     if(user.password_hash.startsWith("render$")){
       await run("UPDATE users SET password_hash=? WHERE uid=? AND password_hash=?",await derive(input.password),user.uid,user.password_hash);
     }
   }else user=null;
 }else if(!session)return error("Войди в аккаунт.",401);

 if(!user&&localRegister){
   const admin=false;
   const username=admin?"admin":name,grade=admin?"":field("grade",3);
   if(!admin&&(!/^[a-zа-яё0-9._-]{3,24}$/i.test(username)||username==="admin"||!/^(?:[1-9]|10|11)$/.test(grade)))return error("Укажи свободный логин из 3–24 символов и выбери класс.");
   if(!device)return error("Разреши хранение данных сайта.");
   if(await one("SELECT uid FROM users WHERE login=?",username))return error("Логин уже занят. Выбери другой или войди в существующий профиль.");
   const identity="portal:"+crypto.randomUUID();
   const data=[identity,username,admin?"admin":"user",grade,device,now(),now(),await derive(input.password)];
   const insert="INSERT INTO users(identity,login,role,grade,hwid,created_at,last_seen,password_hash) SELECT ?,?,?,?,?,?,?,?";
   try{
     if((await config()).locked&&!admin){
       const key=field("licenseKey").toUpperCase();
       await db.batch([sql(insert+" WHERE EXISTS(SELECT 1 FROM invites WHERE key_code=? AND used_by_login IS NULL AND (hwid='' OR hwid=?))",...data,key,device),
         sql("UPDATE invites SET used_by_login=? WHERE key_code=? AND used_by_login IS NULL AND EXISTS(SELECT 1 FROM users WHERE identity=? AND login=?)",username,key,identity,username)]);
     }else await run(insert,...data);
   }catch{return error("Не получилось создать профиль. Проверь логин и повтори попытку.");}
   user=await one("SELECT * FROM users WHERE identity=?",identity);
   if(!user)return error("Проверь ключ регистрации и ID браузера.");
 }
 if(!user)return path==="auth/me"?reply({registration:true}):error("Создай профиль.",401);
 const uid=user.uid;
 if(user.banned)return error("Аккаунт заблокирован администратором.",403);
 const owner=user.role==="admin";
 if(!owner&&(await config()).locked){
   if(!device||user.hwid&&user.hwid!==device)return error("Вход привязан к другому браузеру. Попроси администратора сбросить привязку.",403);
   if(!user.hwid)await run("UPDATE users SET hwid=? WHERE uid=? AND hwid=''",device,uid);
 }
 if((path==="auth/password"||path==="password")&&post){
   if(!valid(input.new))return error("Новый пароль должен содержать от 8 до 256 символов.");
   if(user.password_hash){
     if(await rateLimit("change/"+uid,10))return error("Повтори через 10 минут.",429);
     if(!valid(input.old)||!await matches(input.old,user.password_hash,user.login,env.LEGACY_SALT))return error("Текущий пароль неверный.");
   }else return error("Невозможно сменить пароль.",403);
   await db.batch([sql("UPDATE users SET password_hash=? WHERE uid=?",await derive(input.new),uid),sql("DELETE FROM sessions WHERE uid=? AND digest<>?",uid,digest)]);
   return reply({ok:true});
 }
 if(path==="auth/me"||path==="auth/register"||login){
   const actions=[];
   if(post&&device)actions.push(sql("UPDATE users SET last_seen=? WHERE uid=?",now(),uid),sql("INSERT OR IGNORE INTO devices(uid,device) VALUES(?,?)",uid,device));
   let token;
   if(login||localRegister){
     token=random();
     actions.push(sql("DELETE FROM sessions WHERE (expires<>? AND expires<=?) OR digest=?",untilLogout,timestamp,digest),sql("DELETE FROM auth_limits WHERE expires<=? OR bucket=?",timestamp,await hash("name/"+name)),sql("INSERT INTO sessions(digest,uid,expires) VALUES(?,?,?)",await hash(token),uid,untilLogout));
   }else if(path==="auth/me"){
     // Upgrade only still-valid legacy sessions after all account and device checks.
     if(session.sessionExpires!==untilLogout){
       const renewed=await run("UPDATE sessions SET expires=? WHERE digest=? AND uid=? AND (expires=? OR expires>?)",untilLogout,digest,uid,untilLogout,timestamp);
       if(!renewed.meta.changes)return error("Сеанс завершён. Войди снова.",401);
     }
     token=cookie;
   }
   if(actions.length)await db.batch(actions);
   return reply({user:{uid,login:user.login,grade:user.grade,role:owner?"admin":"user",hasPassword:!!user.password_hash,via:"password"}},token);
 }
 return {uid,owner};
}
