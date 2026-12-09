import {makeChatMedia} from "./chat-media-service.mjs";
import {createMediaHandler} from "./chat-media-handler.mjs";

const project="https://imtxvyqiahgrnfjdnbma.supabase.co";
const origin="https://nr6ng89j9w-collab.github.io";
if(Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"")!==project)throw Error("Invalid media project");
const publishable=Deno.env.get("FLO_NEXT_PUBLISHABLE_KEY")!;
const beta=Deno.env.get("FLO_NEXT_BETA_USER_ID");
const store=makeChatMedia(project,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
async function authorize(token:string){
  const res=await fetch(project+"/auth/v1/user",{headers:{apikey:publishable,Authorization:"Bearer "+token},
    redirect:"error",signal:AbortSignal.timeout(8000)});
  if(!res.ok){await res.body?.cancel();return null}
  const user=await res.json();
  return beta&&user.id===beta&&user.email_confirmed_at&&!user.is_anonymous?user.id:null;
}
Deno.serve(createMediaHandler({origin,authorize,store}));
