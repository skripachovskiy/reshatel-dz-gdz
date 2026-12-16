import {api} from "./api.js";

export default {
  async fetch(req,env){
    const url=new URL(req.url);
    if(url.pathname==="/gdz")return Response.redirect(url.origin+"/",302);
    if(!url.pathname.startsWith("/api/"))return new Response("Не найдено",{status:404});
    if(req.method==="POST" && req.headers.has("Origin") && req.headers.get("Origin")!==url.origin)
      return new Response(null,{status:403});
    try{return await api(req,env)}
    catch{return Response.json({error:"Не удалось выполнить запрос. Попробуй ещё раз."},{status:500})}
  },
};
