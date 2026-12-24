import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BASE = "https://api.arewasmart.com.ng/api/v1";
const ORIGINS = new Set(["https://eis-digital-services1.pages.dev","http://localhost:8788","http://127.0.0.1:8788"]);
const SERVICES: Record<string, any> = {
  "NIN Retrieval": { kind:"nin_retrieval", code:"V105", endpoint:"/nin/phone/v2", input:"phone_number", providerInput:"number", priceGroup:"verifications", async:false },
  "CAC Corporate Verification": { kind:"cac", code:"801", endpoint:"/tin/verify", input:"cac_number", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "TIN Individual Verification": { kind:"tin", code:"800", endpoint:"/tin/verify", input:"tin", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "TIN Corporate Verification": { kind:"tin_corporate", code:"801", endpoint:"/tin/verify", input:"tin", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "BVN Retrieval": { kind:"bvn_retrieval", code:"45", endpoint:"/bvn/phone-search", input:"phone_number", providerInput:"phone_number", priceGroup:"all", fieldCode:true, async:true, statusEndpoint:"/bvn/phone-search" },
  "NIN IPE Clearance": { kind:"nin_ipe", code:"002", endpoint:"/nin/ipe", input:"tracking_id", providerInput:"tracking_id", priceGroup:"ipe", fieldCode:true, async:true, statusEndpoint:"/nin/ipe" },
  "NIN Personalisation": { kind:"nin_personalisation", code:"005", endpoint:"/nin/personalisation", input:"tracking_id", providerInput:"tracking_id", priceGroup:"verifications", fieldCode:true, async:true, statusEndpoint:"/nin/personalisation" },
  "Regular NIN Slip (S701)": { kind:"nin_slip", code:"S701", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "Standard NIN Slip (S702)": { kind:"nin_slip", code:"S702", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "Premium NIN Slip (S703)": { kind:"nin_slip", code:"S703", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "VNIN Slip (S704)": { kind:"nin_slip", code:"S704", endpoint:"/slips/download", input:"nin", providerInput:"vnin", slip:true },
  "BVN Plastic ID (S705)": { kind:"bvn_slip", code:"S705", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN Standard Slip (S706)": { kind:"bvn_slip", code:"S706", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN Premium Slip (S707)": { kind:"bvn_slip", code:"S707", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN VIP Slip (S708)": { kind:"bvn_slip", code:"S708", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true }
};

function reply(data:Record<string,unknown>, status=200, origin="") {
  const headers = new Headers({"Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"});
  if (origin && ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin",origin);
    headers.set("Access-Control-Allow-Headers","authorization, apikey, content-type, x-client-info, idempotency-key");
    headers.set("Access-Control-Allow-Methods","POST, OPTIONS");
  }
  return new Response(JSON.stringify(data),{status,headers});
}
async function readJson(r:Response) { try { return await r.json(); } catch { return null; } }
function success(p:any) { return p?.status==="success" || p?.status===true || p?.success===true; }
function failed(p:any) { return p?.status==="failed" || p?.status==="error" || p?.status===false || p?.success===false || Boolean(p?.error); }
async function rest(path:string,key:string,method="GET",body?:unknown) {
  const url=String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"");
  return fetch(url+"/rest/v1/"+path,{method,headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=representation"},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function rpc(name:string,args:Record<string,unknown>,key:string) {
  const r=await rest("rpc/"+name,key,"POST",args); const p=await readJson(r);
  if(!r.ok) throw new Error(String(p?.message||p?.details||"Wallet operation failed."));
  return p;
}
async function hmac(secret:string,value:string) {
  const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sig=await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function base64Bytes(value:string):Uint8Array {
  const binary=atob(value);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
  return bytes;
}
async function uploadVerificationObject(path:string,bytes:Uint8Array,mime:string,key:string) {
  const encoded=path.split("/").map(encodeURIComponent).join("/");
  const response=await fetch(String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"")+"/storage/v1/object/verification-results/"+encoded,{
    method:"POST",
    headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":mime,"x-upsert":"true"},
    body:bytes,
    signal:AbortSignal.timeout(25000)
  });
  if(!response.ok) throw new Error("Could not securely save the verification result.");
}

function pdfSafeText(value:unknown,max=96):string {
  return String(value??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^\x20-\x7E]/g," ").replace(/\s+/g," ").trim().slice(0,max);
}
function pdfEscape(value:unknown):string {
  return pdfSafeText(value,110).replace(/\\/g,"\\\\").replace(/\(/g,"\\(").replace(/\)/g,"\\)");
}
function pdfText(x:number,y:number,size:number,value:unknown,font="F1",color="0.13 0.19 0.25"):string {
  return color+" rg BT /"+font+" "+size+" Tf "+x+" "+y+" Td ("+pdfEscape(value)+") Tj ET";
}
function bytesToBase64(bytes:Uint8Array):string {
  let binary="";
  for(let i=0;i<bytes.length;i+=0x8000) binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
  return btoa(binary);
}
function generateEisNinSlipPdf(data:any):string {
  const identity=data?.identity_data&&typeof data.identity_data==="object"?data.identity_data:{};
  const get=(keys:string[])=>{
    for(const key of keys){
      const value=identity?.[key]??data?.[key];
      if(value!==undefined&&value!==null&&String(value).trim()!=="") return pdfSafeText(value,100);
    }
    return "";
  };
  const nin=get(["nin","NIN"]);
  if(!/^\d{11}$/.test(nin)) throw new Error("Verified NIN is missing from the provider result.");
  const fullName=get(["full_name","fullName","name","fullname"]) ||
    [get(["firstName","firstname","first_name"]),get(["middleName","middlename","middle_name"]),get(["surname","lastName","lastname","last_name"])].filter(Boolean).join(" ");
  if(!fullName) throw new Error("Verified name is missing from the provider result.");
  const fields=[
    ["DATE OF BIRTH",get(["dateOfBirth","date_of_birth","birthdate","dob"])],
    ["GENDER",get(["gender","sex"])],
    ["STATE OF ORIGIN",get(["stateOfOrigin","state_of_origin","state"])],
    ["LGA OF ORIGIN",get(["lgaOfOrigin","lga_of_origin","lga"])],
    ["PHONE NUMBER",get(["phoneNumber","phone_number","phone"])],
    ["ISSUED BY","EIS Digital Services"]
  ].filter((item)=>item[1]);
  const reference=pdfSafeText(data?.eis_reference||data?.reference||data?.transaction_ref||"EIS customer copy",70);
  const content=[
    "q",
    "0.07 0.16 0.24 rg 0 760 595 82 re f",
    pdfText(42,808,17,"EIS DIGITAL SERVICES","F2","1 1 1"),
    pdfText(42,784,10,"IDENTITY VERIFICATION SERVICES","F1","0.82 0.91 0.91"),
    "0.09 0.52 0.47 rg 0 753 595 7 re f",
    pdfText(42,716,18,"NIN VERIFICATION SLIP","F2","0.08 0.17 0.25"),
    pdfText(42,695,9,"EIS-generated customer verification copy","F1","0.36 0.43 0.48"),
    "0.94 0.97 0.97 rg 34 578 527 88 re f",
    "0.09 0.52 0.47 rg 34 578 5 88 re f",
    pdfText(54,640,8,"NATIONAL IDENTIFICATION NUMBER","F2","0.30 0.39 0.43"),
    pdfText(54,605,23,nin,"F2","0.07 0.16 0.24"),
    pdfText(42,548,8,"FULL NAME","F2","0.36 0.43 0.48"),
    pdfText(42,525,15,fullName,"F2","0.10 0.18 0.24"),
    "0.82 0.87 0.88 RG 42 510 m 553 510 l S",
    ...fields.map((item,index)=>{
      const col=index%2, row=Math.floor(index/2), x=42+col*270, y=470-row*62;
      return pdfText(x,y,8,item[0],"F2","0.38 0.45 0.49")+"\n"+pdfText(x,y-20,11,item[1],"F2","0.12 0.19 0.25");
    }),
    "0.88 0.92 0.92 rg 34 112 527 76 re f",
    pdfText(46,166,8,"IMPORTANT","F2","0.09 0.35 0.32"),
    pdfText(46,148,8,"This document is an EIS-generated verification copy based on a successful identity check.","F1","0.25 0.32 0.36"),
    pdfText(46,133,8,"It is not an official NIMC-issued identity card or government-issued NIN slip.","F1","0.25 0.32 0.36"),
    pdfText(42,84,8,"EIS REFERENCE: "+reference,"F2","0.28 0.36 0.40"),
    pdfText(42,66,8,"Generated: "+new Date().toISOString().slice(0,10),"F1","0.42 0.48 0.51"),
    pdfText(42,36,7,"Keep this copy secure. It contains personal identity information.","F1","0.48 0.53 0.56"),
    "Q"
  ].join("\n");
  const encoder=new TextEncoder(), streamLength=encoder.encode(content).length;
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
    "<< /Length "+streamLength+" >>\nstream\n"+content+"\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"
  ];
  let pdf="%PDF-1.4\n";
  const offsets=[0];
  for(let i=0;i<objects.length;i++){
    offsets.push(encoder.encode(pdf).length);
    pdf+=(i+1)+" 0 obj\n"+objects[i]+"\nendobj\n";
  }
  const xrefOffset=encoder.encode(pdf).length;
  pdf+="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
  for(const offset of offsets.slice(1)) pdf+=String(offset).padStart(10,"0")+" 00000 n \n";
  pdf+="trailer\n<< /Size "+(objects.length+1)+" /Root 1 0 R >>\nstartxref\n"+xrefOffset+"\n%%EOF";
  return bytesToBase64(encoder.encode(pdf));
}

async function saveResultFiles(userId:string,requestId:string,data:any,token:string,key:string) {
  const root=userId+"/"+requestId;
  const cleanData=data&&typeof data==="object"?{...data}:{result:data};
  const encodedPdf=typeof cleanData.pdf_base64==="string"&&cleanData.pdf_base64.startsWith("JVBER")?cleanData.pdf_base64:"";
  delete cleanData.pdf_base64;
  const jsonBytes=new TextEncoder().encode(JSON.stringify(cleanData));
  if(jsonBytes.byteLength>8*1024*1024) throw new Error("Verification result is too large to store.");
  const dataPath=root+"/result.json";
  await uploadVerificationObject(dataPath,jsonBytes,"application/json",key);

  let pdfPath:string|null=null;
  let filename="EIS-verification-result.pdf";
  if(encodedPdf) {
    const bytes=base64Bytes(encodedPdf);
    if(bytes.byteLength>14*1024*1024) throw new Error("Provider PDF exceeds the allowed file size.");
    pdfPath=root+"/result.pdf";
    await uploadVerificationObject(pdfPath,bytes,"application/pdf",key);
    filename=String(data.filename||filename).replace(/[^a-zA-Z0-9._-]/g,"-").slice(0,120);
  } else {
    const remote=String(data?.file_url||data?.nin_slip_url||"").trim();
    if(remote) {
      const url=new URL(remote);
      const allowedHosts=new Set(["api.arewasmart.com.ng","arewasmart.com.ng","staff.arewasmart.com.ng"]);
      if(url.protocol!=="https:"||url.username||url.password||url.port||!allowedHosts.has(url.hostname.toLowerCase())) throw new Error("Provider returned an unsupported document host.");
      const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/pdf"},signal:AbortSignal.timeout(20000)});
      if(!response.ok) throw new Error("Provider document is not available yet.");
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(bytes.length<5||bytes[0]!==0x25||bytes[1]!==0x50||bytes[2]!==0x44||bytes[3]!==0x46||bytes[4]!==0x2d) throw new Error("Provider document is not a valid PDF.");
      if(bytes.byteLength>14*1024*1024) throw new Error("Provider PDF exceeds the allowed file size.");
      pdfPath=root+"/result.pdf";
      await uploadVerificationObject(pdfPath,bytes,"application/pdf",key);
    }
  }

  const patch:Record<string,unknown>={result_data_path:dataPath,progress_message:pdfPath?"Your verification and PDF are ready.":"Your verification is complete. Your result is saved securely."};
  if(pdfPath){patch.result_storage_path=pdfPath;patch.result_filename=filename;patch.result_mime_type="application/pdf";}
  const updated=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),key,"PATCH",patch);
  if(!updated.ok) throw new Error("Could not attach the saved result to your request.");
  return {dataPath,pdfPath,filename};
}
async function loadStoredResult(path:string,key:string) {
  const encoded=path.split("/").map(encodeURIComponent).join("/");
  const response=await fetch(String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"")+"/storage/v1/object/verification-results/"+encoded,{
    headers:{apikey:key,Authorization:"Bearer "+key},
    signal:AbortSignal.timeout(12000)
  });
  if(!response.ok) return null;
  try{return await response.json();}catch{return null;}
}
async function providerFetch(path:string,token:string,method="GET",body?:unknown) {
  const r=await fetch(BASE+path,{method,headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(18000)});
  return {response:r,payload:await readJson(r)};
}
async function providerSlipFetch(path:string,token:string,body:unknown) {
  const response=await fetch(BASE+path,{
    method:"POST",
    headers:{Authorization:"Bearer "+token,Accept:"application/pdf","Content-Type":"application/json"},
    body:JSON.stringify(body),
    signal:AbortSignal.timeout(25000)
  });
  const bytes=new Uint8Array(await response.arrayBuffer());
  const isPdf=bytes.length>=5 && bytes[0]===0x25 && bytes[1]===0x50 && bytes[2]===0x44 && bytes[3]===0x46 && bytes[4]===0x2d;
  if(isPdf) {
    let binary="";
    const chunk=0x8000;
    for(let i=0;i<bytes.length;i+=chunk) binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+chunk,bytes.length)));
    const charge=response.headers.get("X-Charge");
    return {response,payload:{status:"success",code:200,message:"Slip generated successfully.",charge:charge===null?undefined:Number(charge),transaction_ref:response.headers.get("X-Transaction-Ref")||"",pdf_base64:btoa(binary)}};
  }
  let payload:any=null;
  try { payload=JSON.parse(new TextDecoder().decode(bytes)); } catch {}
  return {response,payload};
}
function flattenRows(value:any):any[] {
  if(Array.isArray(value)) return value.flatMap(x=>[x,...flattenRows(x)]);
  if(value && typeof value==="object") return Object.entries(value).flatMap(([k,v])=>Array.isArray(v)?v.flatMap(x=>[x,...flattenRows(x)]):[]);
  return [];
}
async function getProviderPrice(config:any,token:string) {
  if(config.slip) {
    const {response,payload}=await providerFetch("/slips",token);
    if(!response.ok||!success(payload)) throw new Error("SLIP_PRICE_UNAVAILABLE");
    const rows=flattenRows(payload?.data ?? payload);
    const row=rows.find(x=>String(x?.field_code??x?.code??"")===config.code);
    const price=Number(row?.price);
    const active=row && (row.is_active===true || /available|active/i.test(String(row.status||"")));
    if(!row||!active||!Number.isFinite(price)||price<0) throw new Error("SLIP_PRICE_UNAVAILABLE");
    return price;
  }
  const {response,payload}=await providerFetch("/prices",token);
  if(!response.ok||!success(payload)) throw new Error("PROVIDER_PRICE_UNAVAILABLE");
  const rows=flattenRows(payload?.data ?? payload);
  const row=rows.find(x=>String(x?.code??x?.field_code??"")===config.code && (x.is_active===true || /available|active/i.test(String(x.status||""))));
  const price=Number(row?.price);
  if(!row||!Number.isFinite(price)||price<0) throw new Error("PROVIDER_PRICE_UNAVAILABLE");
  return price;
}
async function userFromRequest(req:Request) {
  const auth=req.headers.get("Authorization")||"";
  const token=auth.replace(/^Bearer\s+/i,"");
  if(!token||token===auth) return null;
  const url=Deno.env.get("SUPABASE_URL")!, anon=Deno.env.get("SUPABASE_ANON_KEY")!;
  const r=await fetch(url+"/auth/v1/user",{headers:{apikey:anon,Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000)});
  const u=await readJson(r); return r.ok&&u?.id?{user:u,token}:null;
}
Deno.serve(async(req:Request)=>{
  const origin=req.headers.get("Origin")||"";
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":origin||"https://eis-digital-services1.pages.dev","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, idempotency-key","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"}});
  if(req.method!=="POST") return reply({error:"Method not allowed."},405,origin);
  if(origin&&!ORIGINS.has(origin)) return reply({error:"Origin not allowed."},403);
  const token=Deno.env.get("AREWASMART_API_TOKEN"), serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!token||!serviceKey) return reply({error:"Identity service is not configured."},503,origin);
  try {
    const auth=await userFromRequest(req); if(!auth) return reply({error:"Please sign in again."},401,origin);
    const user=auth.user;
    let body:any; try{body=await req.json();}catch{return reply({error:"Invalid request body."},400,origin);}
    const action=String(body.action||"submit");
    if(action==="catalog") {
      const checked=await providerFetch("/prices",token);
      if(!checked.response.ok||!success(checked.payload)) return reply({error:"Arewa Smart service availability could not be confirmed."},503,origin);
      const rows=flattenRows(checked.payload?.data ?? checked.payload);
      const activeCodes=new Set(rows.filter(x=>x?.is_active===true||/available|active/i.test(String(x?.status||""))).map(x=>String(x?.code??x?.field_code??"")).filter(Boolean));
      const availability=Object.fromEntries(Object.entries(SERVICES).map(([name,config])=>{
        const required=config.code==="S701"||config.code==="S702"||config.code==="S703"
          ? ["610"]
          : config.code==="S704"
            ? ["S704","V606"]
            : config.kind==="bvn_slip"
              ? [config.code,"600"]
              : [config.code];
        return [name,required.every(code=>activeCodes.has(code))];
      }));
      return reply({success:true,availability,active_price_count:activeCodes.size},200,origin);
    }
    const idem=String(req.headers.get("Idempotency-Key")||body.idempotency_key||"");
    if(!/^[A-Za-z0-9._:-]{16,128}$/.test(idem)) return reply({error:"A valid request reference is required."},400,origin);

    if(action==="status") {
      const lookup=await rest("wallet_verification_requests?user_id=eq."+encodeURIComponent(user.id)+"&idempotency_key=eq."+encodeURIComponent(idem)+"&select=id,user_id,status,service_type,charged_amount,wallet_charged,provider_reference,service_id,created_at,updated_at,completed_at,progress_message,result_data_path,result_storage_path,result_filename,result_mime_type",serviceKey);
      const rows=await readJson(lookup); const row=Array.isArray(rows)?rows[0]:null;
      if(!lookup.ok||!row) return reply({error:"Request status could not be found."},404,origin);
      if(row.status==="succeeded") {
        const savedData=row.result_data_path?await loadStoredResult(String(row.result_data_path),serviceKey):null;
        return reply({
          success:true,verified:true,status:"succeeded",request_id:row.id,wallet_charged:row.wallet_charged!==false,
          progress_message:row.progress_message||"Your verification is ready.",
          result_data_path:row.result_data_path||null,
          result_storage_path:row.result_storage_path||null,
          result_filename:row.result_filename||null,
          result_mime_type:row.result_mime_type||null,
          data:savedData
        },200,origin);
      }
      if(row.status==="failed") return reply({success:false,refunded:true,status:"failed",wallet_charged:row.wallet_charged!==false},200,origin);
      const serviceLookup=await rest("services?id=eq."+encodeURIComponent(row.service_id)+"&select=name,price",serviceKey);
      const serviceRows=await readJson(serviceLookup); const service=Array.isArray(serviceRows)?serviceRows[0]:null;
      const config=service?SERVICES[String(service.name)]:null;
      const isLocalNinSlip=config?.kind==="nin_slip" && ["S701","S702","S703"].includes(config.code) && String(row.provider_reference||"").startsWith("EISLOCAL-");
      if(isLocalNinSlip && row.result_data_path && row.result_storage_path) {
        const savedData=await loadStoredResult(String(row.result_data_path),serviceKey);
        if(savedData?.eis_generated_slip===true) {
          try {
            const providerCost=await getProviderPrice({code:"610"},token);
            const settled=await rpc("wallet_complete_arewasmart_verification",{
              p_request_id:row.id,
              p_provider_reference:String(row.provider_reference),
              p_provider_cost:providerCost,
              p_safe_result:{provider:"Arewa Smart",service_name:service.name,status:"completed",result_data_path:row.result_data_path,has_pdf:true,slip_generated_by:"EIS"}
            },serviceKey);
            if(settled) return reply({success:true,verified:true,status:"succeeded",request_id:row.id,wallet_charged:row.wallet_charged!==false,progress_message:"Your NIN verification and PDF are ready.",result_data_path:row.result_data_path,result_storage_path:row.result_storage_path,result_filename:row.result_filename||"EIS-NIN-verification-slip.pdf",result_mime_type:"application/pdf",data:savedData},200,origin);
          } catch { /* Keep the request pending; the customer can safely check again. */ }
        }
        return reply({success:true,pending:true,status:"unknown",message:"Your verified NIN slip is saved. EIS is reconciling the final wallet status; check again shortly."},202,origin);
      }
      if(!config?.async||!row.provider_reference) return reply({success:true,pending:true,status:"unknown",message:"Your request is still being processed. Do not submit it again."},202,origin);
      const query=["nin_ipe","nin_personalisation"].includes(config.kind)?"?tracking_id=":"?reference=";
      const url=config.statusEndpoint+query+encodeURIComponent(String(row.provider_reference));
      let checked:any;
      try { checked=await providerFetch(url,token); }
      catch { return reply({success:true,pending:true,status:"unknown",message:"The provider status is temporarily unavailable. Do not submit again."},202,origin); }
      const p=checked.payload; const d=p?.data&&typeof p.data==="object"?p.data:p;
      if(!checked.response.ok||!success(p)) return reply({success:true,pending:true,status:"unknown",message:"The provider has not confirmed a final result yet. Do not submit again."},202,origin);
      const state=String(d.status??p.status??"").toLowerCase();
      if(["pending","processing","queued","in_progress","initiated","submitted","awaiting"].includes(state)) return reply({success:true,pending:true,status:"unknown",message:String(d.comment||p.message||"Your request is still processing.")},202,origin);
      if(["failed","rejected","error"].includes(state)) {
        await rpc("wallet_refund_verification",{p_request_id:row.id,p_failure_code:"arewasmart_async_failed"},serviceKey);
        return reply({success:false,refunded:true,status:"failed",message:String(d.comment||p.message||"The request failed and your wallet charge was reversed.")},200,origin);
      }
      if(["completed","success","successful","approved","resolved"].includes(state)) {
        let stored:any;
        try { stored=await saveResultFiles(String(row.user_id),String(row.id),d,token,serviceKey); }
        catch {
          await rest("wallet_verification_requests?id=eq."+encodeURIComponent(String(row.id)),serviceKey,"PATCH",{progress_message:"Arewa Smart completed the request. EIS is securely saving your result before releasing it."}).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",message:"The provider completed the request. EIS is saving your result securely; do not submit again."},202,origin);
        }
        const cost=await getProviderPrice(config,token);
        await rpc("wallet_complete_arewasmart_verification",{
          p_request_id:row.id,
          p_provider_reference:String(d.reference||row.provider_reference),
          p_provider_cost:cost,
          p_safe_result:{provider:"Arewa Smart",service_name:service.name,status:"completed",result_data_path:stored.dataPath,has_pdf:Boolean(stored.pdfPath)}
        },serviceKey);
        return reply({success:true,verified:true,status:"succeeded",data:d,result_data_path:stored.dataPath,result_storage_path:stored.pdfPath,result_filename:stored.filename},200,origin);
      }
      return reply({success:true,pending:true,status:"unknown",message:"The provider returned a non-final status. Do not submit again."},202,origin);
    }

    if(action!=="submit"||body.consent!==true) return reply({error:"Please confirm your authorisation before continuing."},400,origin);
    const serviceId=String(body.service_id||"");
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(serviceId)) return reply({error:"Select a valid service."},400,origin);
    const sr=await rest("services?id=eq."+encodeURIComponent(serviceId)+"&select=id,name,price",serviceKey);
    const srows=await readJson(sr); const service=Array.isArray(srows)?srows[0]:null; const config=service?SERVICES[String(service.name)]:null;
    if(!service||!config) return reply({error:"This service is not enabled."},403,origin);
    const retail=Number(service.price); if(!Number.isFinite(retail)||retail<=0) return reply({error:"The EIS retail price is not configured."},409,origin);
    const rawValue=String(body[config.input]||"").trim();
    const isCac=config.kind==="cac";
    const isTin=config.kind==="tin" || config.kind==="tin_corporate";
    const value=isCac?rawValue.toUpperCase().replace(/[\\s-]/g,""):rawValue;
    const isVnin=config.code==="S704";
    const isEisGeneratedNinSlip=config.kind==="nin_slip" && ["S701","S702","S703"].includes(config.code);
    const validCac=/^(?:[A-Z]{2,3}[0-9]{5,12}|[0-9]{5,12})$/.test(value);
    if(config.input==="tracking_id" ? !/^[A-Za-z0-9]{8,40}$/.test(value) : isCac ? !validCac : isTin ? !/^\\d{10}$/.test(value) : config.input==="phone_number" ? !/^\\d{10,11}$/.test(value) : isVnin ? !/^[A-Za-z0-9]{16,20}$/.test(value) : !/^\\d{11}$/.test(value)) return reply({error:config.input==="tracking_id"?"Enter a valid enrolment tracking ID (at least 8 letters or numbers).":isCac?"Enter a valid CAC registration number (for example RC123456) or TIN.":isTin?"Enter a valid 10-digit Tax Identification Number (TIN).":isVnin?"Enter a valid 16–20 character VNIN.":"Enter a valid 11-digit NIN or BVN."},400,origin);
    let reference="";
    let verificationCost=0;
    if(config.slip && ["nin_slip","bvn_slip"].includes(config.kind)) {
      const verificationConfig=config.kind==="nin_slip"
        ? {code:isVnin?"V606":"610",endpoint:isVnin?"/nin/v2":"/nin/verify",input:"nin"}
        : {code:"600",endpoint:"/bvn/verify",input:"bvn"};
      try { verificationCost=await getProviderPrice(verificationConfig,token); }
      catch { return reply({error:"Arewa Smart could not confirm the live identity verification price. No wallet debit was made."},409,origin); }
    }
    let providerCost:number;
    if(isEisGeneratedNinSlip) providerCost=0;
    else { try{providerCost=await getProviderPrice(config,token);}catch{return reply({error:"Arewa Smart has not confirmed an active provider price for this service. No wallet debit was made."},409,origin);} }
    const totalEstimatedCost=providerCost+verificationCost;
    if(totalEstimatedCost>retail) return reply({error:"This service is temporarily unavailable because its EIS price does not cover the current provider charges. No wallet debit was made."},409,origin);
    const reqHash=await hmac(token,user.id+"|"+serviceId+"|"+config.kind+"|"+value+"|"+reference);
    let reservation:any;
    try{reservation=await rpc("wallet_reserve_verification",{p_user_id:user.id,p_service_id:serviceId,p_service_type:config.kind,p_idempotency_key:idem,p_request_hash:reqHash,p_amount:retail},serviceKey);}
    catch(e){const m=String((e as Error)?.message||"");if(m.includes("INSUFFICIENT_WALLET_BALANCE"))return reply({error:"Your EIS wallet balance is insufficient."},402,origin);return reply({error:"Could not reserve your EIS wallet balance."},500,origin);}
    const requestId=String(reservation?.request_id||""); if(!requestId)return reply({error:"Wallet reservation could not be confirmed."},500,origin);
    if(reservation.existing) {
      if(reservation.status==="failed")return reply({success:false,refunded:true,status:"failed",message:"This request previously failed and its wallet charge was reversed. Start a new request to try again."},200,origin);
      return reply({success:true,verified:reservation.status==="succeeded",pending:reservation.status!=="succeeded",existing:true,status:reservation.status,charged_amount:Number(reservation.charged_amount),wallet_charged:reservation.wallet_charged!==false},200,origin);
    }
    let providerBody:any;
    if(config.slip) providerBody={field_code:config.code,reference,[config.providerInput]:value};
    else if(config.plainBody) providerBody={[config.providerInput]:value};
    else if(config.fieldCode) providerBody={field_code:config.code,[config.providerInput]:value,description:"EIS customer request EIS-"+requestId};
    else providerBody={[config.providerInput]:value,ref:"EIS-"+requestId};
    let upstream:any;
    let verificationPayload:any=null;
    if(config.slip && ["nin_slip","bvn_slip"].includes(config.kind)) {
      const isNinIdentitySlip=config.kind==="nin_slip";
      const verifyPath=isNinIdentitySlip?(isVnin?"/nin/v2":"/nin/verify"):"/bvn/verify";
      const identityField=isNinIdentitySlip?"nin":"bvn";
      const identityLabel=isNinIdentitySlip?"NIN":"BVN";
      let verified:any;
      try { verified=await providerFetch(verifyPath,token,"POST",{[identityField]:value,ref:"EIS-"+requestId+"-VERIFY"}); }
      catch { await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null); return reply({success:true,pending:true,status:"unknown",message:identityLabel+" verification response is uncertain. Do not submit again; contact support if the status does not update."},202,origin); }
      const vpRaw=verified.payload;
      const vpData=vpRaw?.data&&typeof vpRaw.data==="object"?vpRaw.data:{};
      const vd=vpData?.data&&typeof vpData.data==="object"?vpData.data:vpData;
      const providerStatus=String(vpRaw?.status??vpRaw?.success??vpData?.status??vpData?.success??"").toLowerCase();
      const returnedIdentity=String(vd?.[identityField]||vd?.[identityField.toUpperCase()]||"").trim();
      const hasIdentityData=Boolean(
        returnedIdentity &&
        (vd?.firstName||vd?.firstname||vd?.first_name||vd?.surname||vd?.lastName||vd?.last_name)
      );
      const confirmedStatus=["success","successful","completed","approved","true"].includes(providerStatus);
      const confirmedEnvelope=success(vpRaw)||success(vpData);
      const confirmedDocumentedPayload=Number(vpRaw?.code??vpData?.code)===200 && returnedIdentity===value && hasIdentityData;
      const identityMatches=isVnin || (returnedIdentity===value && hasIdentityData);
      const verificationConfirmed=verified.response.ok && Boolean(vpRaw) &&
        (confirmedEnvelope||confirmedStatus||confirmedDocumentedPayload) && identityMatches;
      const providerFailed=failed(vpRaw)||failed(vpData)||["failed","error","rejected","false"].includes(providerStatus);
      if(!verificationConfirmed) {
        if(providerFailed) {
          await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:identityField+"_verification_failed"},serviceKey);
          return reply({success:false,refunded:true,status:"failed",error:String(vpRaw?.message||vpData?.message||identityLabel+" verification failed. Your wallet charge was reversed.")},422,origin);
        }
        console.warn("Arewa Smart identity verification response was not conclusive",{
          identity_type:identityField,
          http_status:verified.response.status,
          provider_status:providerStatus||null,
          provider_code:vpRaw?.code??vpData?.code??null,
          payload_keys:vpRaw&&typeof vpRaw==="object"?Object.keys(vpRaw):[],
          data_keys:vd&&typeof vd==="object"?Object.keys(vd):[]
        });
        await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
        return reply({success:true,pending:true,status:"unknown",message:"Arewa Smart has not confirmed the "+identityLabel+" verification result. Do not submit again."},202,origin);
      }
      if(returnedIdentity && !isVnin && returnedIdentity!==value) {
        await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:identityField+"_identity_mismatch"},serviceKey);
        return reply({success:false,refunded:true,status:"failed",error:"The provider returned a different "+identityLabel+". No slip was generated and your wallet charge was reversed."},422,origin);
      }
      const providerReference=String(
        vd?.reference||vpData?.reference||vpRaw?.transaction_ref||vpRaw?.reference||""
      ).trim();
      if(isEisGeneratedNinSlip) {
        // EIS creates the S701-S703 PDF locally from the verified identity data.
        reference=/^[A-Za-z0-9_-]{6,80}$/.test(providerReference)
          ? providerReference
          : "EISLOCAL-"+requestId.replace(/-/g,"").slice(0,18);
      } else {
        if(!/^[A-Za-z0-9_-]{6,80}$/.test(providerReference)) {
          console.warn("Arewa Smart confirmed "+identityLabel+" verification without a usable reference",{
            http_status:verified.response.status,
            provider_status:providerStatus||null,
            payload_keys:vpRaw&&typeof vpRaw==="object"?Object.keys(vpRaw):[],
            data_keys:vd&&typeof vd==="object"?Object.keys(vd):[]
          });
          await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",message:identityLabel+" verification succeeded but no usable provider reference was returned. Contact support; do not submit again."},202,origin);
        }
        reference=providerReference;
      }
      verificationPayload={...vpRaw,data:vd};
      providerBody={field_code:config.code,reference,[config.providerInput]:value};
    }
    try{
      if(isEisGeneratedNinSlip) {
        const identity=verificationPayload?.data && typeof verificationPayload.data==="object" ? verificationPayload.data : {};
        upstream={response:{ok:true,status:200},payload:{status:"success",data:identity,transaction_ref:reference,charge:0}};
      } else {
        upstream=config.slip
          ? await providerSlipFetch(config.endpoint,token,providerBody)
          : await providerFetch(config.endpoint,token,"POST",providerBody);
      }
    }
    catch{await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",message:"The provider response is uncertain. Do not submit this request again."},202,origin);}
    const p=upstream.payload;
    if(!upstream.response.ok||!p||!success(p)) {
      if(upstream.response.status>=400&&upstream.response.status<500&&p&&failed(p)) {
        await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:String(p.code||"provider_rejected")},serviceKey);
        return reply({success:false,refunded:true,status:"failed",error:String(p.message||"The provider rejected the request. Your wallet charge was reversed.")},422,origin);
      }
      console.error("Arewa Smart slip/provider response not confirmed",{http_status:upstream.response.status,provider_status:p?.status,provider_success:p?.success,provider_code:p?.code,provider_message:typeof p?.message==="string"?p.message.slice(0,240):null,payload_keys:p&&typeof p==="object"?Object.keys(p):[],data_keys:p?.data&&typeof p.data==="object"?Object.keys(p.data):[]});
      if(config.slip && p && failed(p) && ![408,409,425,429].includes(upstream.response.status)) {
        await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:String(p?.code||"provider_slip_rejected")},serviceKey);
        return reply({success:false,refunded:true,status:"failed",error:String(p?.message||"Arewa Smart could not generate the slip. Your wallet charge was reversed.")},422,origin);
      }
      if(config.slip && upstream.response.status>=400 && upstream.response.status<500 && ![408,409,425,429].includes(upstream.response.status)) {
        await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:String(p?.code||"provider_slip_rejected")},serviceKey);
        return reply({success:false,refunded:true,status:"failed",error:String(p?.message||"Arewa Smart could not generate the slip. Your wallet charge was reversed.")},422,origin);
      }
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",message:"Arewa Smart could not confirm the result. Your request is under review. Do not submit it again."},202,origin);
    }
    const d=p.data&&typeof p.data==="object"?p.data:{};
    if(config.async && ["pending","processing","queued","in_progress"].includes(String(d.status||"").toLowerCase())) {
      const providerRef=String(["nin_ipe","nin_personalisation"].includes(config.kind)?(d.tracking_id||value):(d.reference||p.transaction_ref||""));
      if(!providerRef){await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",message:"The provider accepted the request but did not return a tracking reference. Do not submit again."},202,origin);}
      await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{provider_reference:providerRef,provider_name:"Arewa Smart"}).catch(()=>null);
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,charged_amount:retail,message:String(d.comment||p.message||"Your request has been accepted and is processing. Check status later; do not submit again.")},202,origin);
    }
    if(config.async && !["completed","success","successful","approved"].includes(String(d.status||"").toLowerCase())) {
      const providerRef=String(d.reference||p.transaction_ref||value);
      await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{provider_reference:providerRef,provider_name:"Arewa Smart"}).catch(()=>null);
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,charged_amount:retail,message:"Your request is accepted but awaiting final provider confirmation. Do not submit again."},202,origin);
    }
    const slipBase64=typeof p.pdf_base64==="string"?p.pdf_base64:"";
    if(config.slip && !isEisGeneratedNinSlip && (!slipBase64.startsWith("JVBER")||slipBase64.length<100)) {
      await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"provider_did_not_return_pdf"},serviceKey);
      return reply({success:false,refunded:true,status:"failed",error:"Arewa Smart did not return a downloadable PDF. Your wallet charge was reversed."},422,origin);
    }
    const reported=p.charge??d.charge;
    const slipActual=isEisGeneratedNinSlip?0:(reported===undefined||reported===null?providerCost:Number(reported));
    const verifyActual=verificationPayload?Number(verificationPayload.charge??verificationPayload.data?.charge??verificationCost):0;
    const actual=slipActual+verifyActual;
    if(!Number.isFinite(actual)||actual<0||actual>retail){await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",message:"Provider charge needs reconciliation. Do not submit again."},202,origin);}
    const ref=String(p.transaction_ref||d.reference||reference||"");
    const resultData=isEisGeneratedNinSlip
      ? {eis_generated_slip:true,slip_code:config.code,slip_name:service.name,identity_data:verificationPayload?.data||{},nin:value,reference,eis_reference:"EIS-"+requestId,transaction_ref:ref||reference}
      : config.slip?{pdf_base64:slipBase64,filename:String(p.filename||"EIS-identity-slip.pdf"),slip_name:String(p.slip_name||service.name),transaction_ref:ref}:d;
    if(isEisGeneratedNinSlip) {
      resultData.filename="EIS-"+config.code+"-NIN-verification-slip.pdf";
      resultData.pdf_base64=generateEisNinSlipPdf(resultData);
    }
    let stored:any;
    try { stored=await saveResultFiles(user.id,requestId,resultData,token,serviceKey); }
    catch {
      if(isEisGeneratedNinSlip) {
        try {
          await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"eis_nin_slip_pdf_generation_or_storage_failed"},serviceKey);
          return reply({success:false,refunded:true,status:"failed",error:"EIS could not create or securely save the NIN slip PDF. Your EIS wallet charge has been reversed."},422,origin);
        } catch {
          await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"The NIN verification succeeded, but PDF storage and wallet reconciliation need EIS support. Do not submit again."},202,origin);
        }
      }
      await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{provider_reference:ref||reference||null,provider_name:"Arewa Smart",progress_message:"Arewa Smart completed the request. EIS is saving the result securely before releasing it."}).catch(()=>null);
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,charged_amount:retail,message:"Your provider result is ready. EIS is saving it securely; do not submit again."},202,origin);
    }
    const settled=await rpc("wallet_complete_arewasmart_verification",{
      p_request_id:requestId,
      p_provider_reference:ref,
      p_provider_cost:actual,
      p_safe_result:{
        provider:"Arewa Smart",service_name:service.name,service_type:config.kind,
        verification_confirmed:Boolean(verificationPayload),
        slip_generated_by:isEisGeneratedNinSlip?"EIS":"provider",
        result_data_path:stored.dataPath,
        has_pdf:Boolean(stored.pdfPath)
      }
    },serviceKey).catch(()=>false);
    if(!settled){
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"The provider completed the request, but wallet settlement is under review."},202,origin);
    }
    return reply({
      success:true,verified:true,status:"succeeded",request_id:requestId,
      charged_amount:retail,wallet_charged:reservation.wallet_charged!==false,
      result_data_path:stored.dataPath,result_storage_path:stored.pdfPath,result_filename:stored.filename,
      data:resultData
    },200,origin);
  } catch(e) {
    console.error("Arewa Smart identity service error:",e instanceof Error?e.name:"unexpected_error");
    return reply({error:"An unexpected identity service error occurred."},500,origin);
  }
});