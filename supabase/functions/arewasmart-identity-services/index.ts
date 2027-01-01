import { resolveVerificationProviderCredentials } from "../_shared/verification-provider-config.ts";
import { executeVerificationWalletRpc } from "../_shared/verification-wallet-rpc.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { AREWASMART_IDENTITY_SERVICES, AREWASMART_VERIFICATION_SERVICES, AREWASMART_SLIP_PREREQUISITES, type IdentityServiceDefinition } from "../_shared/identity-service-registry.ts";
import { createVerificationProviderDispatcher, type VerificationProviderId } from "../_shared/verification-provider-dispatcher.ts";
import { resolveIdentityProviderRoute } from "../_shared/verification-provider-registry.ts";
import { resolveVerificationServiceModule } from "../_shared/verification-service-modules.ts";
import { classifyArewaStatus } from "../_shared/arewasmart-status.ts";
import { activeProviderPriceCodes, providerRowIsActive, resolveProviderPrice } from "../_shared/arewasmart-provider-pricing.ts";
import { jsPDF } from "npm:jspdf@2.5.2";
import { OCR_B_TTF_BASE64 } from "./ocr-b-font.ts";
import QRCode from "npm:qrcode@1.5.4";
import { editorPixelsToPdfPoints, resolveNinSlipPdfFontFamily, findNestedNinSlipValue, findNestedNinSlipDateValue, findNestedNinSlipPhoto, findNestedNinSlipPhotoCandidates, formatNinSlipDate, normalizeNinSlipApiDate, findNinSlipDobKeyPaths, formatNinSlipGender, formatNinSlipQrFullName, formatNinSlipNumber, resolveNinSlipTemplateDateValue, extractNinSlipDatesFromPdfText , enrichNinSlipIdentityWithPdfDates } from "./nin-slip-template.ts";

const providerDispatcher = createVerificationProviderDispatcher();
const ORIGINS = new Set(["https://eis-digital-services1.pages.dev","http://localhost:8788","http://127.0.0.1:8788"]);
const SERVICES: Record<string, IdentityServiceDefinition> = AREWASMART_IDENTITY_SERVICES;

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
function success(p:any) {
  const nestedOutcome=p?.data&&typeof p.data==="object"
    ? classifyArewaStatus(p.data).outcome
    : "unknown";
  // A top-level success can mean the API accepted an asynchronous request,
  // while data.status is still pending. Do not mistake that for failure.
  if(nestedOutcome==="failed") return false;
  return p?.status==="success" || p?.status===true || p?.success===true ||
    classifyArewaStatus(p).outcome==="success";
}
function failed(p:any) { return classifyArewaStatus(p).outcome==="failed" || Boolean(p?.error); }
async function rest(path:string,key:string,method="GET",body?:unknown) {
  const url=String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"");
  return fetch(url+"/rest/v1/"+path,{method,headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=representation"},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function rpc(name:string,args:Record<string,unknown>,key:string) {
  return executeVerificationWalletRpc(name,args,key,async (operation,operationArgs,serviceRoleKey) => {
    const r=await rest("rpc/"+operation,serviceRoleKey,"POST",operationArgs);
    const p=await readJson(r);
    if(!r.ok) throw new Error(String(p?.message||p?.details||"Wallet operation failed."));
    return p;
  });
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
  const url=String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"")+"/storage/v1/object/verification-results/"+encoded;
  let lastError:unknown=null;
  const bodyBuffer=new ArrayBuffer(bytes.byteLength);
  new Uint8Array(bodyBuffer).set(bytes);
  for(let attempt=0;attempt<3;attempt++) {
    let response:Response;
    try {
      response=await fetch(url,{
        method:"POST",
        headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":mime,"x-upsert":"true"},
        body:bodyBuffer,
        signal:AbortSignal.timeout(25000)
      });
    } catch(error) {
      lastError=error;
      if(attempt===2) break;
      await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
      continue;
    }
    if(response.ok) return;
    if(response.status<500||attempt===2) throw new Error("Could not securely save the verification result.");
    lastError=new Error("Temporary secure storage error.");
    await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
  }
  throw lastError instanceof Error?lastError:new Error("Could not securely save the verification result.");
}


function bytesToBase64(bytes:Uint8Array):string {
  let binary="";
  for(let index=0;index<bytes.length;index++) binary+=String.fromCharCode(bytes[index]);
  return btoa(binary);
}


function generateEisNinSlipPdf(data:any):string {
  const raw=data?.identity_data&&typeof data.identity_data==="object"?data.identity_data:data?.verification_data&&typeof data.verification_data==="object"?data.verification_data:data&&typeof data==="object"?data:{};
  const pick=(...keys:string[])=>{
    for(const key of keys){const value=raw[key];if(value!==undefined&&value!==null&&String(value).trim())return String(value).trim();}
    return "";
  };
  const code=String(data.slip_code||"S701").toUpperCase();
  const tier=code==="NIN-VERIFICATION"?"VERIFICATION":code==="S703"?"PREMIUM":code==="S702"?"STANDARD":"REGULAR";
  const navy:[number,number,number]=[20,39,78],teal:[number,number,number]=[22,133,122],pale:[number,number,number]=[244,247,249],ink:[number,number,number]=[34,45,59],muted:[number,number,number]=[103,115,128],line:[number,number,number]=[214,222,229];
  const surname=pick("surname","last_name","lastName");
  const firstName=pick("firstname","first_name","firstName","given_name");
  const middleName=pick("middlename","middle_name","middleName");
  const fullName=[surname,firstName,middleName].filter(Boolean).join(" ").toUpperCase()||"NAME NOT RETURNED";
  const nin=pick("nin","NIN")||String(data.nin||"NOT RETURNED");
  if(!/^\d{11}$/.test(nin)) throw new Error("Verified NIN is missing from the provider result.");
  const photo=pick("photo","photograph","image","picture","passport_photo");
  const photoData=photo?(photo.startsWith("data:image/")?photo:"data:image/jpeg;base64,"+photo):"";
  const personalFields=[
    ["DATE OF BIRTH",pick("birthdate","date_of_birth","dateOfBirth","dob","birthDate")],
    ["GENDER",pick("gender")],
    ["PHONE NUMBER",pick("telephoneno","phone_number","phoneNumber","phone")],
    ["STATE OF ORIGIN",pick("state_of_origin","stateOfOrigin","state")],
    ["LGA OF ORIGIN",pick("lga_of_origin","lgaOfOrigin")],
    ["RESIDENTIAL ADDRESS",pick("residential_address","address","residentialAddress")],
    ["NATIONALITY",pick("nationality")]
  ].filter(([,value])=>value);
  if(!fullName||fullName==="NAME NOT RETURNED") throw new Error("Verified name is missing from the provider result.");
  if(code==="S703"){
    const doc=new jsPDF({orientation:"landscape",unit:"mm",format:"a5"});
    const W=210;
    doc.setFillColor(255,255,255);doc.rect(0,0,W,148,"F");
    doc.setFillColor(...navy);doc.rect(0,0,W,29,"F");
    doc.setFillColor(...teal);doc.rect(0,29,W,2.2,"F");
    doc.setTextColor(255,255,255);doc.setFont("helvetica","bold");doc.setFontSize(14);doc.text("EIS DIGITAL SERVICES",12,13);
    doc.setFont("helvetica","normal");doc.setFontSize(7);doc.text("NATIONAL IDENTITY INFORMATION",12,20);
    doc.setFont("helvetica","bold");doc.setFontSize(9);doc.text("PREMIUM INFORMATION COPY",198,13,{align:"right"});
    doc.setFont("helvetica","normal");doc.setFontSize(7);doc.text("SERVICE CODE  S703",198,20,{align:"right"});
    doc.setFillColor(...pale);doc.roundedRect(9,37,192,39,2,2,"F");
    doc.setTextColor(...muted);doc.setFont("helvetica","bold");doc.setFontSize(6.5);doc.text("FULL NAME",48,46);
    doc.setTextColor(...navy);doc.setFontSize(13);doc.text(doc.splitTextToSize(fullName,143).slice(0,2),48,54);
    doc.setTextColor(...muted);doc.setFontSize(6.5);doc.text("NATIONAL IDENTIFICATION NUMBER",48,66);
    doc.setTextColor(...navy);doc.setFont("courier","bold");doc.setFontSize(16);doc.text(code==="S703"?formatNinSlipNumber(nin):nin,48,73);
    doc.setFillColor(255,255,255);doc.setDrawColor(...line);doc.roundedRect(15,40,25,31,1.5,1.5,"FD");
    if(photoData){try{doc.addImage(photoData,photoData.startsWith("data:image/png")?"PNG":"JPEG",16,41,23,29,undefined,"FAST");}catch(_){}}
    else{doc.setTextColor(...muted);doc.setFont("helvetica","normal");doc.setFontSize(5.5);doc.text("PHOTO NOT",27.5,55,{align:"center"});doc.text("PROVIDED",27.5,60,{align:"center"});}
    doc.setTextColor(...navy);doc.setFont("helvetica","bold");doc.setFontSize(8);doc.text("PERSONAL DETAILS",12,87);
    doc.setDrawColor(...teal);doc.setLineWidth(.6);doc.line(12,90,198,90);
    const positions=[[12,99],[76,99],[140,99],[12,117],[76,117],[140,117],[12,129]];
    personalFields.slice(0,7).forEach(([label,value],i)=>{
      const [x,y]=positions[i];doc.setTextColor(...muted);doc.setFont("helvetica","bold");doc.setFontSize(5.5);doc.text(label,x,y);
      doc.setTextColor(...ink);doc.setFont("helvetica","normal");doc.setFontSize(7.2);
      doc.text(doc.splitTextToSize(String(value),58).slice(0,2),x,y+5);
    });
    doc.setDrawColor(...line);doc.line(12,140,198,140);
    doc.setTextColor(150,60,52);doc.setFont("helvetica","bold");doc.setFontSize(5.8);
    doc.text("EIS-GENERATED INFORMATION COPY — NOT AN OFFICIAL NIMC DOCUMENT",105,140,{align:"center"});
    doc.setDrawColor(...teal);doc.setLineWidth(1);doc.roundedRect(5,5,200,138,2,2,"S");
    return bytesToBase64(new Uint8Array(doc.output("arraybuffer") as ArrayBuffer));
  }
  const fields=[
    ["NATIONAL IDENTIFICATION NUMBER",["S701","S703"].includes(code)?formatNinSlipNumber(nin):nin],["SURNAME",surname],["FIRST NAME",firstName],
    ["MIDDLE NAME",middleName],["DATE OF BIRTH",pick("birthdate","date_of_birth","dateOfBirth","dob","birthDate")],
    ["GENDER",pick("gender")],["TELEPHONE NUMBER",pick("telephoneno","phone_number","phoneNumber","phone")],
    ["STATE OF ORIGIN",pick("state_of_origin","stateOfOrigin","state")],["LGA OF ORIGIN",pick("lga_of_origin","lgaOfOrigin")],
    ["RESIDENTIAL ADDRESS",pick("residential_address","address","residentialAddress")],["NATIONALITY",pick("nationality")]
  ].filter(([,value])=>value);
  const doc=new jsPDF({orientation:"portrait",unit:"mm",format:"a4"});
  doc.setFillColor(255,255,255);doc.rect(0,0,210,297,"F");
  doc.setFillColor(...navy);doc.rect(0,0,210,34,"F");doc.setFillColor(...teal);doc.rect(0,34,210,2,"F");
  doc.setTextColor(255,255,255);doc.setFont("helvetica","bold");doc.setFontSize(15);doc.text("EIS DIGITAL SERVICES",14,15);
  doc.setFont("helvetica","normal");doc.setFontSize(8);doc.text("NATIONAL IDENTITY INFORMATION",14,22);
  doc.setFont("helvetica","bold");doc.setFontSize(9);doc.text(tier+" COPY  |  "+code,196,16,{align:"right"});
  doc.setFont("helvetica","normal");doc.setFontSize(7);doc.text("IDENTITY VERIFICATION RECORD",196,23,{align:"right"});
  doc.setDrawColor(...line);doc.setLineWidth(.35);doc.roundedRect(12,43,186,224,2,2,"S");
  doc.setFillColor(...pale);doc.roundedRect(16,47,178,38,1.5,1.5,"F");
  doc.setTextColor(...muted);doc.setFont("helvetica","bold");doc.setFontSize(7);doc.text("FULL NAME",21,55);
  doc.setTextColor(...navy);doc.setFontSize(11.5);doc.text(doc.splitTextToSize(fullName,128).slice(0,2),21,63);
  doc.setTextColor(...muted);doc.setFont("helvetica","bold");doc.setFontSize(6.5);doc.text("NATIONAL IDENTIFICATION NUMBER",21,74);
  doc.setTextColor(...navy);doc.setFont("courier","bold");doc.setFontSize(12);doc.text(nin,21,81);
  if(photoData){try{doc.addImage(photoData,photoData.startsWith("data:image/png")?"PNG":"JPEG",158,49,29,31,undefined,"FAST");doc.setDrawColor(...line);doc.rect(158,49,29,31);}catch(_){}}
  doc.setTextColor(...navy);doc.setFont("helvetica","bold");doc.setFontSize(9);doc.text("PERSONAL INFORMATION",20,97);
  doc.setDrawColor(...teal);doc.setLineWidth(.7);doc.line(20,100,190,100);
  const gridY=109,cellW=83,cellH=25;
  fields.forEach(([label,value],i)=>{
    const col=i%2,row=Math.floor(i/2),x=20+col*86,y=gridY+row*cellH;
    if(y>226)return;
    doc.setTextColor(...muted);doc.setFont("helvetica","bold");doc.setFontSize(6);doc.text(label,x,y);
    doc.setTextColor(...ink);doc.setFont(label==="NATIONAL IDENTIFICATION NUMBER"&&["S701","S703"].includes(code)?"courier":"helvetica",label==="NATIONAL IDENTIFICATION NUMBER"&&["S701","S703"].includes(code)?"bold":"normal");doc.setFontSize(8);
    doc.text(doc.splitTextToSize(String(value),cellW).slice(0,2),x,y+6);
  });
  doc.setFillColor(...pale);doc.roundedRect(18,244,174,15,1.5,1.5,"F");
  doc.setTextColor(...muted);doc.setFont("helvetica","bold");doc.setFontSize(6);doc.text("EIS TRANSACTION REFERENCE",22,250);
  doc.setTextColor(...ink);doc.setFont("helvetica","normal");doc.setFontSize(8);doc.text(String(data.reference||data.transaction_ref||"Not supplied").slice(0,70),22,256);
  doc.setTextColor(155,65,55);doc.setFont("helvetica","bold");doc.setFontSize(7);doc.text("EIS-GENERATED COPY — NOT AN OFFICIAL NIMC DOCUMENT",105,269,{align:"center"});
  doc.setTextColor(...muted);doc.setFont("helvetica","normal");doc.setFontSize(6.5);doc.text("For an official NIN slip, use NIMC-authorised channels.",105,275,{align:"center"});
  doc.setDrawColor(...line);doc.line(14,280,196,280);doc.setFontSize(7);doc.text("EIS Digital Services",14,286);doc.text("Generated: "+new Date().toLocaleDateString(),196,286,{align:"right"});
  if(code==="S702"){doc.setDrawColor(...teal);doc.setLineWidth(.5);doc.rect(10,10,190,277);}
  return bytesToBase64(new Uint8Array(doc.output("arraybuffer") as ArrayBuffer));
}


function formatNinSlipVerificationDate(value:unknown):string {
  const timestamp=typeof value==="string"||typeof value==="number"?new Date(value):new Date(NaN);
  if(!Number.isFinite(timestamp.getTime())) return "";
  const parts=new Intl.DateTimeFormat("en-GB",{
    timeZone:"Africa/Lagos",day:"2-digit",month:"short",year:"numeric"
  }).formatToParts(timestamp);
  const part=(type:string)=>parts.find(item=>item.type===type)?.value||"";
  const day=part("day"),month=part("month").toUpperCase(),year=part("year");
  return day&&month&&year?day+" "+month+" "+year:"";
}

async function generateEisTemplateNinSlipPdf(data:any,codeValue:string,key:string,verificationCreatedAt?:string):Promise<string> {
  const code=String(codeValue||"").toUpperCase();
  if(!["S701","S702","S703"].includes(code)) throw new Error("Unsupported EIS NIN template code.");
  const [profileResponse,libraryResponse]=await Promise.all([
    rest("site_settings?setting_key=eq.nin_slip_render_profiles&select=setting_value",key),
    rest("site_settings?setting_key=eq.nin_slip_template_library&select=setting_value",key)
  ]);
  if(!profileResponse.ok||!libraryResponse.ok) throw new Error("The approved EIS NIN template settings could not be loaded.");
  const profileRows=await readJson(profileResponse);
  const libraryRows=await readJson(libraryResponse);
  const profile=profileRows?.[0]?.setting_value?.[code];
  const template=libraryRows?.[0]?.setting_value?.[code];
  if(!profile||!template?.path||!profile.template) throw new Error("The approved EIS template or its layout profile is missing.");
  if(profile.template!==template.path) throw new Error("The approved EIS template changed after its layout was calibrated. Ask an administrator to review the layout before generating PDFs.");
  if(profile.units!=="normalized_percent"||!profile.fields||typeof profile.fields!=="object") throw new Error("The approved EIS template layout is incomplete.");
  const encodedPath=String(template.path).split("/").map((part:string)=>encodeURIComponent(part)).join("/");
  const storageUrl=String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"")+"/storage/v1/object/verification-templates/"+encodedPath;
  const templateResponse=await fetch(storageUrl,{
    headers:{apikey:key,Authorization:"Bearer "+key,Accept:"image/jpeg,image/png"},
    signal:AbortSignal.timeout(15000)
  });
  if(!templateResponse.ok) throw new Error("The approved EIS template image could not be loaded from private storage.");
  const mime=String(templateResponse.headers.get("content-type")||template.mimeType||"").split(";")[0].toLowerCase();
  if(!["image/jpeg","image/png"].includes(mime)) throw new Error("NIN slip PDF rendering requires the approved JPG or PNG background template.");
  const imageBytes=new Uint8Array(await templateResponse.arrayBuffer());
  if(imageBytes.length<16||imageBytes.length>15*1024*1024) throw new Error("The approved NIN template image has an invalid size.");
  const isJpeg=imageBytes[0]===0xff&&imageBytes[1]===0xd8&&imageBytes[2]===0xff;
  const isPng=imageBytes[0]===0x89&&imageBytes[1]===0x50&&imageBytes[2]===0x4e&&imageBytes[3]===0x47;
  if((mime==="image/jpeg"&&!isJpeg)||(mime==="image/png"&&!isPng)) throw new Error("The approved NIN template image failed its file-signature check.");
  const imageData="data:"+mime+";base64,"+bytesToBase64(imageBytes);
  const format=mime==="image/png"?"PNG":"JPEG";
  const probe=new jsPDF({unit:"mm",format:"a4"});
  const imageInfo=probe.getImageProperties(imageData);
  const imageWidth=Number(imageInfo.width),imageHeight=Number(imageInfo.height);
  if(!Number.isFinite(imageWidth)||!Number.isFinite(imageHeight)||imageWidth<1||imageHeight<1) throw new Error("The approved NIN template dimensions are invalid.");
  const actualOrientation=imageWidth>=imageHeight?"landscape":"portrait";
  const pageWidth=actualOrientation==="landscape"?297:210;
  const pageHeight=pageWidth*imageHeight/imageWidth;
  if(!Number.isFinite(pageHeight)||pageHeight<30||pageHeight>600) throw new Error("The approved NIN template dimensions are invalid.");
  if(profile.orientation&&String(profile.orientation)!==actualOrientation) throw new Error("The saved NIN template orientation does not match the uploaded artwork. Layout review is required.");
  const doc=new jsPDF({orientation:actualOrientation,unit:"mm",format:[pageWidth,pageHeight],compress:true});
  // Embed OCR-B in every generated PDF so customer devices never need the font installed.
  doc.addFileToVFS("OCR-B.ttf",OCR_B_TTF_BASE64);
  doc.addFont("OCR-B.ttf","OCR-B","normal");
  doc.addFont("OCR-B.ttf","OCR-B","bold");
  // OCR-B is a single-weight typeface. Simulate a heavier weight when Bold is requested.
  const drawTemplateText=(value:any,x:number,y:number,options:any,fontFamily:string,fontStyle:string)=>{
    doc.text(value,x,y,options);
    if(fontFamily==="ocrb"&&fontStyle==="bold")doc.text(value,x+0.07,y,options);
  };
  doc.addImage(imageData,format,0,0,pageWidth,pageHeight,undefined,"FAST");
  // Provider identity payloads are not consistent: some return the identity
  // fields directly, others wrap them several levels deep in data/result/identity.
  // Resolve approved field aliases recursively so valid DOB/issue-date values
  // are not silently omitted from the customer's EIS information copy.
  const roots:any[]=[data?.verification_data,data?.identity_data,data?.data,data?.result,data];
  const get=(keys:string[])=>findNestedNinSlipValue(roots,keys);
  const getPathValue=(path:string):unknown=>{
    const parts=String(path||"").split(".").filter(Boolean).slice(0,6);
    if(!parts.length||parts.some(part=>["__proto__","prototype","constructor"].includes(part)))return "";
    for(const root of roots){
      let value:any=root;
      for(const part of parts){if(!value||typeof value!=="object"||!Object.prototype.hasOwnProperty.call(value,part)){value=null;break;}value=value[part];}
      if(value!==undefined&&value!==null)return value;
    }
    return undefined;
  };
  const getPath=(path:string)=>{const value=getPathValue(path);return value!==undefined&&value!==null&&typeof value!=="object"?String(value).trim():"";};
  const photoCandidates=findNestedNinSlipPhotoCandidates(roots);
  const values:Record<string,string>={
    nin:get(["nin","NIN","nin_number","ninNumber"]),
    surname:get(["surname","last_name","lastName","family_name"]),
    firstName:get(["firstname","first_name","firstName","given_name","givenName"]),
    middleName:get(["middlename","middle_name","middleName"]),
    gender:formatNinSlipGender(get(["gender","sex"])),
    sex:formatNinSlipGender(get(["sex","gender"])),
    address:get(["residential_address","residentialAddress","address"]),
    trackingId:get(["tracking_id","trackingId","reference","transaction_ref","transaction_reference"]),
    dateOfBirth:normalizeNinSlipApiDate(findNestedNinSlipDateValue(roots,["birthdate","birth_date","birthDate","date_of_birth","dateOfBirth","dob","dateofbirth","date_of_birth_value","dob_value","birth_date_value","birth_date_formatted","birthDateFormatted","date_of_birth_formatted","dateOfBirthFormatted","dob_formatted","dobFormatted","birth_date_text","birthDateText","date_of_birth_text","dateOfBirthText"])),
    // Use the original verification request timestamp for the existing date slot.
    // Re-downloads and regenerations therefore retain the same date.
    issueDate:formatNinSlipVerificationDate(verificationCreatedAt),
    phoneNumber:get(["telephoneno","phone_number","phoneNumber","phone"]),
    email:get(["email","email_address","emailAddress"]),
    stateOfOrigin:get(["state_of_origin","stateOfOrigin","origin_state"]),
    lgaOfOrigin:get(["lga_of_origin","lgaOfOrigin","origin_lga"]),
    stateOfResidence:get(["state_of_residence","stateOfResidence","residence_state"]),
    lgaOfResidence:get(["lga_of_residence","lgaOfResidence","residence_lga"]),
    nationality:get(["nationality"]),
    reference:get(["reference","transaction_ref","transaction_reference","eis_reference"]),
    providerReference:get(["provider_reference","providerReference","provider_ref"]),
    status:get(["verification_status","status"]),
    photo:photoCandidates[0]||findNestedNinSlipPhoto(roots)
  };
  values.fullName=[values.firstName,values.middleName,values.surname].filter(Boolean).join(" ").toUpperCase();
  if(code==="S703"&&!values.dateOfBirth) throw new Error("The verified date of birth is missing. EIS will not generate a Premium slip without a confirmed DOB.");
  if(!values.issueDate) throw new Error("The verification request date is missing; EIS will not generate a slip with an invented date.");
  if(!/^\d{11}$/.test(values.nin)) throw new Error("The verified NIN is missing or invalid; EIS will not generate a slip with incomplete identity data.");
  if(!values.surname&&!values.firstName) throw new Error("The verified name is missing; EIS will not generate a slip with incomplete identity data.");
  for(const [fieldName,layout] of Object.entries(profile.fields as Record<string,any>)){
    if(!layout||layout.visible===false) continue;
    const x=Number(layout.x),y=Number(layout.y),width=Number(layout.width),height=Number(layout.height)||5;
    if(![x,y,width,height].every(Number.isFinite)||x<0||x>100||y<0||y>100||width<=0||width>100||height<=0||height>100||x+width>100||y+height>100) throw new Error("The saved EIS template element layout is invalid: "+fieldName);
    const px=pageWidth*x/100,py=pageHeight*y/100,pw=pageWidth*width/100,ph=pageHeight*height/100;
    const color=Array.isArray(layout.color)&&layout.color.length===3?layout.color.map((v:number)=>Math.max(0,Math.min(255,Number(v)||0))):[20,20,20];
    const fontStyle=String(layout.fontStyle||"normal")==="bold"?"bold":"normal";
    const kind=String(layout.kind||"field");
    if(kind==="photo"){
      const customPhotoValue=layout.sourceField?getPathValue(layout.sourceField):undefined;
      const candidates=[
        ...(customPhotoValue!==undefined?findNestedNinSlipPhotoCandidates(customPhotoValue):[]),
        ...(layout.source?[String(layout.source)]:[]),
        ...photoCandidates
      ].filter((value,index,array)=>Boolean(value)&&array.indexOf(value)===index);
      let photoRendered=false;
      let lastPhotoIssue="no_photo_candidate";
      for(const candidate of candidates){
        try{
          let photoBytes:Uint8Array|null=null;
          if(/^https?:\/\//i.test(candidate)){
            const photoUrl=new URL(candidate);
            const host=photoUrl.hostname.toLowerCase();
            const approvedHost=host==="arewasmart.com.ng"||host.endsWith(".arewasmart.com.ng")||host==="arewasmart.com"||host.endsWith(".arewasmart.com");
            if(photoUrl.protocol!=="https:"||photoUrl.username||photoUrl.password||photoUrl.port||!approvedHost)throw new Error("Photo host is not approved.");
            const response=await fetch(photoUrl,{headers:{Accept:"image/jpeg,image/png"},redirect:"error",signal:AbortSignal.timeout(10000)});
            if(!response.ok)throw new Error("Photo source is not available.");
            const responseMime=String(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
            const declaredLength=Number(response.headers.get("content-length")||0);
            if(!["image/jpeg","image/png"].includes(responseMime)||declaredLength>5*1024*1024)throw new Error("Photo format or size is unsupported.");
            if(!response.body)throw new Error("Photo response body is empty.");
            const reader=response.body.getReader(),chunks:Uint8Array[]=[];let total=0;
            while(true){const part=await reader.read();if(part.done)break;total+=part.value.length;if(total>5*1024*1024){await reader.cancel();throw new Error("Photo exceeds the size limit.");}chunks.push(part.value);}
            photoBytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){photoBytes.set(chunk,offset);offset+=chunk.length;}
          }else{
            const match=/^data:image\/(png|jpeg|jpg);base64,([a-z0-9+/=]+)$/i.exec(candidate);
            const encoded=(match?match[2]:candidate.replace(/^data:[^,]+;base64,/i,"")).replace(/\s+/g,"");
            if(!/^[a-z0-9+/]+={0,2}$/i.test(encoded)||encoded.length<32||encoded.length>7*1024*1024)throw new Error("Photo data is not valid base64.");
            const raw=atob(encoded);const decoded=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)decoded[i]=raw.charCodeAt(i);
            if(decoded.length>5*1024*1024)throw new Error("Photo exceeds the size limit.");
            photoBytes=decoded;
          }
          if(!photoBytes)throw new Error("Photo data is empty.");
          const isPng=photoBytes[0]===137&&photoBytes[1]===80&&photoBytes[2]===78&&photoBytes[3]===71;
          const isJpeg=photoBytes[0]===255&&photoBytes[1]===216&&photoBytes[2]===255;
          if(!isPng&&!isJpeg)throw new Error("Photo image signature is unsupported.");
          const photoData="data:image/"+(isPng?"png":"jpeg")+";base64,"+bytesToBase64(photoBytes);
          const photoInfo=doc.getImageProperties(photoData);
          // Premium full-photo treatment: use a softly muted, frame-filling
          // image layer behind the complete, uncropped source photograph.
          // The background prevents empty/white bars; the foreground preserves
          // every edge of the customer's original photo without distortion.
          const sourceWidth=Number(photoInfo.width);
          const sourceHeight=Number(photoInfo.height);
          if(!(sourceWidth>0&&sourceHeight>0))throw new Error("Customer photo dimensions are invalid.");
          const coverScale=Math.max(pw/sourceWidth,ph/sourceHeight);
          const coverWidth=sourceWidth*coverScale;
          const coverHeight=sourceHeight*coverScale;
          const coverX=px+(pw-coverWidth)/2;
          const coverY=py+(ph-coverHeight)/2;
          const containScale=Math.min(pw/sourceWidth,ph/sourceHeight);
          const containWidth=sourceWidth*containScale;
          const containHeight=sourceHeight*containScale;
          const containX=px+(pw-containWidth)/2;
          const containY=py+(ph-containHeight)/2;
          doc.saveGraphicsState();
          try{
            doc.rect(px,py,pw,ph,null);
            doc.clip();
            doc.discardPath();
            // The background is intentionally edge-cropped only as a fill layer.
            doc.addImage(photoData,isPng?"PNG":"JPEG",coverX,coverY,coverWidth,coverHeight,undefined,"FAST");
            // The foreground is the complete original image: no crop, no stretch.
            doc.addImage(photoData,isPng?"PNG":"JPEG",containX,containY,containWidth,containHeight,undefined,"FAST");
          }finally{
            doc.restoreGraphicsState();
          }
          doc.setDrawColor(210,218,216);doc.setLineWidth(.2);doc.rect(px,py,pw,ph,"S");
          photoRendered=true;break;
        }catch(error){lastPhotoIssue=error instanceof Error?error.message:"Photo candidate could not be rendered.";}
      }
      if(!photoRendered)console.warn("EIS NIN slip photo rendering did not find a usable image.",{candidate_count:candidates.length,reason:lastPhotoIssue,service_code:code});
      if(!photoRendered&&code==="S703")throw new Error("The verified identity response did not contain a usable customer photo. EIS did not publish an incomplete S703 PDF.");
      continue;
    }
    if(kind==="qr"){
      // The NIN slip QR is deliberately self-contained plain text. It must
      // never contain a website URL, lookup token, or online verification link.
      // Keep the payload aligned with the same verified values rendered on
      // the PDF so any standard phone scanner can display the identity fields
      // offline without opening a browser.
      const qrValue=(value:unknown)=>String(value??"").replace(/[\r\n\t\u0000-\u001f\u007f]+/g," ").replace(/\s+/g," ").trim();
      const normalizedGender=qrValue(values.gender||values.sex).toUpperCase()||"NOT AVAILABLE";
      const normalizedIssueDate=qrValue(values.issueDate).replace(/-/g,"/");
      const normalizedDob=qrValue(values.dateOfBirth).replace(/-/g,"/")||"NOT AVAILABLE";
      const content=[
        "FULL NAME: "+formatNinSlipQrFullName(values.firstName,values.middleName,values.surname),
        "NIN: "+qrValue(values.nin),
        "DATE OF BIRTH: "+normalizedDob,
        "GENDER: "+normalizedGender,
        "ISSUE DATE: "+(normalizedIssueDate||"NOT AVAILABLE")
      ].join("\n");
      if(!/^\d{11}$/.test(qrValue(values.nin))) throw new Error("The verified NIN is missing; EIS cannot create the identity QR code.");
      if(!qrValue(values.fullName)) throw new Error("The verified customer name is missing; EIS cannot create the identity QR code.");
      // Render QR modules directly as PDF vector cells for crisp printing.
      // A four-module quiet zone is retained for reliable scanner detection.
      const qr=QRCode.create(content,{errorCorrectionLevel:"M"});
      const moduleCount=Number(qr.modules.size);
      if(!Number.isInteger(moduleCount)||moduleCount<21||moduleCount>177) throw new Error("The EIS QR code matrix is invalid.");
      const quietZone=4;
      const qrCellCount=moduleCount+quietZone*2;
      const qrSize=Math.min(pw,ph);
      const cellSize=qrSize/qrCellCount;
      const qrX=px+(pw-qrSize)/2;
      const qrY=py+(ph-qrSize)/2;
      doc.setFillColor(255,255,255);doc.rect(qrX,qrY,qrSize,qrSize,"F");
      doc.setFillColor(0,0,0);
      for(let row=0;row<moduleCount;row++) {
        for(let col=0;col<moduleCount;col++) {
          if(qr.modules.get(row,col)) {
            doc.rect(qrX+(col+quietZone)*cellSize,qrY+(row+quietZone)*cellSize,cellSize+0.01,cellSize+0.01,"F");
          }
        }
      }
      continue;
    }
    if(kind==="text"){
      const text=String(layout.text||"").trim();
      if(!text) continue;
      const legacyFontUnits=Number(profile.version)<2;
      let size=editorPixelsToPdfPoints(layout.fontSize,imageWidth,pageWidth,legacyFontUnits);
      const minLines=Math.max(1,Math.min(5,Number(layout.maxLines)||1));
      let lines:string[]=[];
      const textFontFamily=resolveNinSlipPdfFontFamily(profile.fontFamilyVersion>=1?layout.pdfFontFamily:undefined,["S701","S703"].includes(code)?"ocrb":"helvetica");
      const textFontFace=textFontFamily==="ocrb"?"OCR-B":textFontFamily;
      do{
        doc.setFont(textFontFace,fontStyle);doc.setFontSize(size);
        lines=doc.splitTextToSize(text,Math.max(1,pw-1)).map((line:string)=>String(line));
        if((lines.length<=minLines&&lines.length*size*.352778*1.15<=ph)||size<=4)break;
        size=Math.max(4,size-.5);
      }while(size>=4);
      const lineHeight=size*.352778*1.15;
      lines=lines.slice(0,Math.max(1,Math.min(minLines,Math.floor(ph/Math.max(.1,lineHeight))||1)));
      const align=["left","center","right"].includes(String(layout.align))?layout.align:"left";
      const anchorX=align==="center"?px+pw/2:align==="right"?px+pw:px;
      const baselineY=py+Math.max(0,(ph-lines.length*lineHeight)/2)+size*.352778;
      doc.setTextColor(color[0],color[1],color[2]);doc.setFont(textFontFace,fontStyle);doc.setFontSize(size);
      drawTemplateText(lines,anchorX,baselineY,{align,maxWidth:Math.max(1,pw-1),lineHeightFactor:1.15},textFontFamily,fontStyle);
      continue;
    }
    const rawValue=(layout.sourceField?getPath(layout.sourceField):"")||resolveNinSlipTemplateDateValue(fieldName,values)||values[fieldName];
    const isGroupedNinField=String(fieldName||"").toLowerCase().replace(/[^a-z0-9]/g,"")==="nin"&&["S701","S703"].includes(code);
    const value=isGroupedNinField?formatNinSlipNumber(rawValue):rawValue;
    if(!value) continue;
    const renderFontFamily=resolveNinSlipPdfFontFamily(profile.fontFamilyVersion>=1?layout.pdfFontFamily:undefined,["S701","S703"].includes(code)?"ocrb":"helvetica");
    const renderFontFace=renderFontFamily==="ocrb"?"OCR-B":renderFontFamily;
    const renderFontStyle=isGroupedNinField?"bold":fontStyle;
    const maxWidth=pw;
    const legacyFontUnits=Number(profile.version)<2;
    const configuredSize=editorPixelsToPdfPoints(layout.fontSize,imageWidth,pageWidth,legacyFontUnits);
    const minimumSize=Math.max(4,Math.min(configuredSize,editorPixelsToPdfPoints(layout.minFontSize||layout.fontSize,imageWidth,pageWidth,legacyFontUnits)));
    const maxLines=Math.max(1,Math.min(5,Number(layout.maxLines)||1));
    let fontSize=configuredSize;
    let lines:string[]=[];
    do{
      doc.setFont(renderFontFace,renderFontStyle);doc.setFontSize(fontSize);
      lines=doc.splitTextToSize(value,Math.max(1,maxWidth-1)).map((line:string)=>String(line));
      const textHeight=lines.length*fontSize*.352778*1.15;
      if((lines.length<=maxLines&&textHeight<=ph)||fontSize<=minimumSize)break;
      fontSize=Math.max(minimumSize,fontSize-.5);
    }while(fontSize>=minimumSize);
    const lineHeight=fontSize*.352778*1.15;
    const allowedLines=Math.max(1,Math.min(maxLines,Math.floor(ph/Math.max(.1,lineHeight))||1));
    if(lines.length>allowedLines){
      lines=lines.slice(0,allowedLines);
      const last=lines.length-1;let clipped=lines[last];doc.setFontSize(fontSize);
      while(clipped.length>1&&doc.getTextWidth(clipped+"…")>maxWidth-1)clipped=clipped.slice(0,-1);
      lines[last]=clipped+"…";
    }
    const align=["left","center","right"].includes(String(layout.align))?layout.align:"left";
    const anchorX=align==="center"?px+pw/2:align==="right"?px+pw:px;
    const baselineY=py+Math.max(0,(ph-lines.length*lineHeight)/2)+fontSize*.352778;
    doc.setTextColor(color[0],color[1],color[2]);doc.setFont(renderFontFace,renderFontStyle);doc.setFontSize(fontSize);
    drawTemplateText(lines,anchorX,baselineY,{align,maxWidth:Math.max(1,maxWidth-1),lineHeightFactor:1.15},renderFontFamily,renderFontStyle);
  }
  // A visible EIS-only footer prevents the uploaded background from being mistaken for an official NIMC-issued slip.
  doc.setFillColor(255,255,255);
  doc.rect(0,pageHeight-10,pageWidth,10,"F");
  doc.setTextColor(135,35,35);
  doc.setFont("helvetica","bold");
  doc.setFontSize(8);
  doc.text("EIS INFORMATION COPY — NOT AN OFFICIAL NIMC DOCUMENT",pageWidth/2,pageHeight-3.6,{align:"center"});
  doc.setProperties({title:"EIS NIN "+code+" Slip",author:"EIS Digital Services",subject:"EIS-generated NIN information slip using the administrator-approved template"});
  return bytesToBase64(new Uint8Array(doc.output("arraybuffer") as ArrayBuffer));
}

function extractProviderPdf(data:any) {
  const sources:any[]=[];
  const add=(value:any,depth=0)=>{
    if(!value||typeof value!=="object"||depth>4||sources.includes(value)) return;
    sources.push(value);
    for(const key of ["data","result","document","file","response"]) if(value[key]&&typeof value[key]==="object") add(value[key],depth+1);
  };
  add(data);
  const base64Keys=["pdf_base64","file_base64","base64_pdf","document_base64","slip_base64","pdf"];
  const urlKeys=["file_url","nin_slip_url","pdf_url","download_url","document_url","slip_url","result_url","pdf"];
  let encoded="";
  for(const source of sources) {
    for(const key of base64Keys) {
      const value=source[key];
      if(typeof value!=="string"||!value.trim()) continue;
      if(/^https:\/\//i.test(value.trim())) continue;
      encoded=value.trim().replace(/^data:application\/pdf;base64,/i,"").replace(/\s+/g,"");
      break;
    }
    if(encoded) break;
  }
  let remote="";
  for(const source of sources) {
    for(const key of urlKeys) {
      const value=source[key];
      if(typeof value==="string"&&/^https:\/\//i.test(value.trim())) { remote=value.trim();break; }
    }
    if(remote) break;
  }
  if(encoded) {
    let bytes:Uint8Array;
    try { bytes=base64Bytes(encoded); } catch { throw new Error("PROVIDER_PDF_INVALID"); }
    if(bytes.length<5||bytes[0]!==0x25||bytes[1]!==0x50||bytes[2]!==0x44||bytes[3]!==0x46||bytes[4]!==0x2d) throw new Error("PROVIDER_PDF_INVALID");
    return {encoded,remote};
  }
  return {encoded:"",remote};
}
function stripProviderPdfTransport(value:any,remote:string):any {
  if(Array.isArray(value)) return value.map(item=>stripProviderPdfTransport(item,remote));
  if(!value||typeof value!=="object") return value;
  const out:any={};
  for(const [key,item] of Object.entries(value)) {
    if(/^(pdf_base64|file_base64|base64_pdf|document_base64|slip_base64)$/i.test(key)) continue;
    if(/^(file_url|nin_slip_url|pdf_url|download_url|document_url|slip_url|result_url)$/i.test(key)) continue;
    if(key.toLowerCase()==="pdf") continue;
    if(key.toLowerCase()==="provider_original_pdf_base64") continue;
    out[key]=stripProviderPdfTransport(item,remote);
  }
  return out;
}
async function saveResultFiles(userId:string,requestId:string,data:any,token:string,key:string,serviceType="") {
  const root=userId+"/"+requestId;
  const isIpe=serviceType==="nin_ipe";
  const pdf=extractProviderPdf(data);
  const cleanData=stripProviderPdfTransport(data&&typeof data==="object"?data:{result:data},pdf.remote);
  const encodedPdf=pdf.encoded;
  const providerOriginalEncoded=typeof data?.provider_original_pdf_base64==="string"
    ? data.provider_original_pdf_base64.replace(/\s+/g,"")
    : "";
  const jsonBytes=new TextEncoder().encode(JSON.stringify(cleanData));
  if(jsonBytes.byteLength>8*1024*1024) throw new Error("Verification result is too large to store.");
  const dataPath=root+"/result.json";
  await uploadVerificationObject(dataPath,jsonBytes,"application/json",key);
  // The EIS wallet request is the single source of truth for billing and
  // settlement. Keep the verified provider result attached before any PDF work.
  const dataAttached=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),key,"PATCH",{
    result_data_path:dataPath,
    progress_message:"The verified result is saved securely. EIS is preparing your document."
  });
  if(!dataAttached.ok) throw new Error("Could not attach the saved verification data to the request.");

  let pdfPath:string|null=null;
  let providerPdfPath:string|null=null;
  let filename=String(data?.filename||data?.file_name||"EIS-verification-result.pdf").replace(/[^a-zA-Z0-9._-]/g,"-").slice(0,120);
  const savePdf=async(bytes:Uint8Array)=>{
    if(bytes.length<5||bytes[0]!==0x25||bytes[1]!==0x50||bytes[2]!==0x44||bytes[3]!==0x46||bytes[4]!==0x2d) throw new Error("Provider document is not a valid PDF.");
    if(bytes.byteLength>14*1024*1024) throw new Error("Provider PDF exceeds the allowed file size.");
    // IPE's provider-original file is private/internal only. The customer PDF
    // path is reserved for the EIS-generated template attached after generation.
    const target=isIpe?root+"/provider-original.pdf":root+"/result.pdf";
    await uploadVerificationObject(target,bytes,"application/pdf",key);
    if(isIpe) providerPdfPath=target;
    else pdfPath=target;
  };
  if(providerOriginalEncoded) {
    let originalBytes:Uint8Array;
    try { originalBytes=base64Bytes(providerOriginalEncoded); } catch { throw new Error("Provider original PDF is invalid."); }
    if(originalBytes.length<5||originalBytes[0]!==0x25||originalBytes[1]!==0x50||originalBytes[2]!==0x44||originalBytes[3]!==0x46||originalBytes[4]!==0x2d||originalBytes.length>14*1024*1024) throw new Error("Provider original PDF is invalid.");
    const originalPath=root+"/provider-original.pdf";
    await uploadVerificationObject(originalPath,originalBytes,"application/pdf",key);
    providerPdfPath=originalPath;
  }
  if(encodedPdf) {
    await savePdf(base64Bytes(encodedPdf));
    filename=String(data.filename||filename).replace(/[^a-zA-Z0-9._-]/g,"-").slice(0,120);
  } else if(pdf.remote) {
    const url=new URL(pdf.remote);
    const allowedHosts=new Set(["api.arewasmart.com.ng","arewasmart.com.ng","staff.arewasmart.com.ng","staff.arewasmart.com","storage.arewasmart.com"]);
    if(url.protocol!=="https:"||url.username||url.password||url.port||!allowedHosts.has(url.hostname.toLowerCase())) throw new Error("Provider returned an unsupported document host.");
    const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/pdf"},redirect:"error",signal:AbortSignal.timeout(20000)});
    if(!response.ok) throw new Error("Provider document is not available yet.");
    await savePdf(new Uint8Array(await response.arrayBuffer()));
  }

  const patch:Record<string,unknown>={
    result_data_path:dataPath,
    progress_message:isIpe
      ? "Your IPE result is verified. EIS will prepare your EIS Clearance PDF."
      : pdfPath?"Your verification and PDF are ready.":"Your verification is complete. Your result is saved securely."
  };
  if(pdfPath){patch.result_storage_path=pdfPath;patch.result_filename=filename;patch.result_mime_type="application/pdf";}
  if(providerPdfPath) patch.provider_pdf_storage_path=providerPdfPath;
  const updated=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),key,"PATCH",patch);
  if(!updated.ok) throw new Error("Could not attach the saved result to your request.");
  return {dataPath,pdfPath,providerPdfPath,filename};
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

/**
 * Read date fields from an already-stored provider-original PDF. This is an
 * internal-only recovery path: it never calls Arewa Smart or incurs a charge,
 * and the provider PDF is never returned as the customer's download.
 */
async function extractDatesFromStoredProviderPdf(path:string,key:string):Promise<{dateOfBirth:string;issueDate:string}> {
  const encoded=path.split("/").map(encodeURIComponent).join("/");
  const response=await fetch(
    String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"")+"/storage/v1/object/verification-results/"+encoded,
    {headers:{apikey:key,Authorization:"Bearer "+key,Accept:"application/pdf"},signal:AbortSignal.timeout(15000)}
  );
  if(!response.ok) throw new Error("Stored provider PDF could not be read.");
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length<8||bytes.length>14*1024*1024||
    bytes[0]!==0x25||bytes[1]!==0x50||bytes[2]!==0x44||bytes[3]!==0x46||bytes[4]!==0x2d) {
    throw new Error("Stored provider PDF failed document validation.");
  }
  const {getDocumentProxy,extractText}=await import("npm:unpdf@0.10.1");
  const pdf=await getDocumentProxy(bytes);
  if(!pdf||Number(pdf.numPages)<1||Number(pdf.numPages)>5) throw new Error("Stored provider PDF page count is outside the safe limit.");
  const extracted=await extractText(pdf,{mergePages:true});
  const text=typeof extracted.text==="string"?extracted.text:Array.isArray(extracted.text)?extracted.text.join(" "):"";
  if(!text||text.length>120000) throw new Error("Stored provider PDF did not contain usable searchable text.");
  return extractNinSlipDatesFromPdfText(text);
}
async function providerFetch(path:string,token:string,providerId:VerificationProviderId,method="GET",body?:unknown) {
  const adapter=providerDispatcher.resolve(providerId,resolveVerificationProviderCredentials(providerId,{get:(name)=>Deno.env.get(name)}));
  return adapter.requestJson(path,{method,body,timeoutMs:18000});
}
async function providerSlipFetch(path:string,token:string,providerId:VerificationProviderId,body:unknown) {
  const adapter=providerDispatcher.resolve(providerId,resolveVerificationProviderCredentials(providerId,{get:(name)=>Deno.env.get(name)}));
  return adapter.requestSlip(path,body,25000);
}
function flattenRows(value:any):any[] {
  if(Array.isArray(value)) return value.flatMap(flattenRows);
  if(!value || typeof value!=="object") return [];
  const hasCode=value.code!==undefined || value.field_code!==undefined;
  const hasPrice=value.price!==undefined;
  const current=hasCode&&hasPrice?[value]:[];
  return current.concat(Object.values(value).flatMap(flattenRows));
}
function isEisGeneratedNinSlip(config:any):boolean {
  return config?.kind==="nin_slip"&&["S701","S702","S703"].includes(String(config.code||"").toUpperCase());
}
async function getProviderPrice(config:any,token:string,providerId:VerificationProviderId) {
  if(config.slip&&!isEisGeneratedNinSlip(config)) {
    const {response,payload}=await providerFetch("/slips",token,providerId);
    if(!response.ok||!success(payload)) throw new Error("SLIP_PRICE_UNAVAILABLE");
    const rows=flattenRows(payload?.data ?? payload);
    const price=resolveProviderPrice(rows,config.code);
    if(price===null) throw new Error("SLIP_PRICE_UNAVAILABLE");
    return price;
  }
  const {response,payload}=await providerFetch("/prices",token,providerId);
  if(!response.ok||!success(payload)) throw new Error("PROVIDER_PRICE_UNAVAILABLE");
  const rows=flattenRows(payload?.data ?? payload);
  const price=resolveProviderPrice(rows,config.code);
  if(price===null) throw new Error("PROVIDER_PRICE_UNAVAILABLE");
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
  const providerCredentials=(()=>{try{return resolveVerificationProviderCredentials("arewasmart",{get:(name)=>Deno.env.get(name)});}catch{return null;}})();
  const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!providerCredentials||!serviceKey) return reply({error:"Identity service is not configured."},503,origin);
  const token=providerCredentials.token;
  try {
    const auth=await userFromRequest(req); if(!auth) return reply({error:"Please sign in again."},401,origin);
    const user=auth.user;
    let body:any; try{body=await req.json();}catch{return reply({error:"Invalid request body."},400,origin);}
    const action=String(body.action||"submit");
    if(action==="preflight") {
      // Read-only service readiness check. This action never reserves wallet
      // funds and never submits a verification or requests a slip.
      const serviceId=String(body.service_id||"");
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(serviceId)) {
        return reply({success:false,ready:false,error:"Select a valid service.",wallet_debit:false,provider_submission:false},400,origin);
      }
      const lookup=await rest("services?id=eq."+encodeURIComponent(serviceId)+"&select=id,name,price,is_enabled",serviceKey);
      const rows=await readJson(lookup);
      const service=Array.isArray(rows)?rows[0]:null;
      if(!lookup.ok||!service) return reply({success:false,ready:false,error:"This service could not be confirmed.",wallet_debit:false,provider_submission:false},404,origin);
      if(service.is_enabled!==true) return reply({success:false,ready:false,error:"Temporarily unavailable from EIS.",wallet_debit:false,provider_submission:false},403,origin);
      const moduleResolution=resolveVerificationServiceModule(service.id);
      const providerRoute=moduleResolution?resolveIdentityProviderRoute(service.id):null;
      const config=providerRoute?.service||null;
      if(!moduleResolution||!providerRoute||!config||providerRoute.catalogId!==service.id) {
        return reply({success:false,ready:false,error:"This service is not fully configured.",wallet_debit:false,provider_submission:false},409,origin);
      }
      if(!config.endpoint.startsWith("/")||config.endpoint.startsWith("//")||config.endpoint.includes("..")||
        (config.async&&(!config.statusEndpoint||!config.statusQuery))) {
        return reply({success:false,ready:false,error:"This service route is incomplete.",wallet_debit:false,provider_submission:false},409,origin);
      }
      let prerequisiteCost=0;
      try {
        if(config.slip) {
          const prerequisite=config.kind==="nin_slip"?AREWASMART_SLIP_PREREQUISITES.nin:
            config.kind==="bvn_slip"?AREWASMART_SLIP_PREREQUISITES.bvn:null;
          if(!prerequisite) throw new Error("SLIP_PREREQUISITE_NOT_CONFIGURED");
          prerequisiteCost=await getProviderPrice(prerequisite,token,providerRoute.providerId);
        }
        const providerCost=isEisGeneratedNinSlip(config)?0:await getProviderPrice(config,token,providerRoute.providerId);
        const retail=Number(service.price);
        const estimatedCost=providerCost+prerequisiteCost;
        if(!Number.isFinite(retail)||retail<=0||estimatedCost>retail) {
          return reply({success:false,ready:false,error:"The EIS price does not cover the current provider cost.",wallet_debit:false,provider_submission:false},409,origin);
        }
        return reply({
          success:true,ready:true,service_id:service.id,
          wallet_debit:false,provider_submission:false,checks:{service_enabled:true,module_registered:true,provider_route:true,
            provider_price:true,prerequisite_price:config.slip?true:null,
            async_status_route:config.async?true:null}
        },200,origin);
      } catch {
        return reply({success:false,ready:false,error:"The service configuration or live provider price could not be confirmed. No wallet debit was made.",wallet_debit:false,provider_submission:false},409,origin);
      }
    }
    if(action==="catalog") {
      // The identity-price and slip catalogs are independent. A temporary /slips
      // outage must not disable ordinary NIN/BVN/TIN verification services.
      // Every NIN and BVN slip product requires the live Arewa Smart slip catalog.
      const [pricesResult,slipsResult]=await Promise.allSettled([
        providerFetch("/prices",token,"arewasmart"),
        providerFetch("/slips",token,"arewasmart")
      ]);
      const pricesCheck=pricesResult.status==="fulfilled"?pricesResult.value:null;
      const slipsCheck=slipsResult.status==="fulfilled"?slipsResult.value:null;
      const pricesAvailable=Boolean(pricesCheck?.response.ok&&success(pricesCheck.payload));
      const slipsAvailable=Boolean(slipsCheck?.response.ok&&success(slipsCheck.payload));
      if(!pricesCheck?.response.ok||!success(pricesCheck.payload)) {
        return reply({success:false,error:"Arewa Smart identity-price availability could not be confirmed. Please try again shortly."},503,origin);
      }
      const priceRows=flattenRows(pricesCheck.payload?.data ?? pricesCheck.payload);
      const slipRows=slipsAvailable&&slipsCheck?flattenRows(slipsCheck.payload?.data ?? slipsCheck.payload):[];
      const diagnosticPriceCodes=new Set(["600","V600","45","610","V606","605","002","005","800","801"]);
      const diagnosticSlipCodes=new Set(["S701","S702","S703","S704","S705","S706","S707","S708"]);
      console.info("Arewa Smart live identity catalog diagnostic",{
        prices_http_status:pricesCheck?.response?.status??null,
        prices_api_status:pricesCheck?.payload?.status??null,
        prices_row_count:priceRows.length,
        price_catalog:priceRows.map(x=>({code:String(x?.code??x?.field_code??"").trim().toUpperCase(),name:x?.name??null,price:x?.price,is_active:x?.is_active??x?.active??null,status:x?.status??null})),
        identity_prices:priceRows.filter(x=>diagnosticPriceCodes.has(String(x?.code??x?.field_code??"").trim().toUpperCase())).map(x=>({code:String(x?.code??x?.field_code??"").trim().toUpperCase(),price:x?.price,is_active:x?.is_active??x?.active??null,status:x?.status??null})),
        slips_http_status:slipsCheck?.response?.status??null,
        slips_api_status:slipsCheck?.payload?.status??null,
        slips_row_count:slipRows.length,
        slip_prices:slipRows.filter(x=>diagnosticSlipCodes.has(String(x?.field_code??x?.code??"").trim().toUpperCase())).map(x=>({code:String(x?.field_code??x?.code??"").trim().toUpperCase(),price:x?.price,is_active:x?.is_active??x?.active??null,status:x?.status??null}))
      });
      const activePriceCodes=activeProviderPriceCodes(priceRows);
      const activeSlipCodes=new Set(slipRows.filter(providerRowIsActive).map(x=>String(x?.field_code??x?.code??"").trim().toUpperCase()).filter(Boolean));
      const serviceResponse=await rest("services?select=id,name,price,is_enabled",serviceKey);
      if(!serviceResponse.ok) return reply({success:false,error:"EIS service pricing could not be confirmed. Please try again shortly."},503,origin);
      const serviceRows=await readJson(serviceResponse);
      if(!Array.isArray(serviceRows)||serviceRows.length===0) return reply({success:false,error:"EIS service pricing could not be confirmed. Please try again shortly."},503,origin);
      const retailPrices=new Map<string,number>();
      const enabledServiceIds=new Set<string>();
      for(const row of serviceRows) {
        retailPrices.set(String(row.name),Number(row.price));
        if(row.is_enabled===true) enabledServiceIds.add(String(row.id));
      }
      const priceFor=(code:string)=>resolveProviderPrice(priceRows,code);
      const slipPriceFor=(code:string)=>{
        const row=slipRows.find(x=>String(x?.field_code??x?.code??"").trim().toUpperCase()===code&&providerRowIsActive(x));
        const value=Number(row?.price);
        return row&&Number.isFinite(value)&&value>=0?value:null;
      };
      const availabilityReasons:Record<string,string>={};
      const availability:Record<string,boolean>={};
      for(const [name,config] of Object.entries(SERVICES)) {
        const code=String(config.code??"").trim().toUpperCase();
        let providerCost:number|null=null;
        if(isEisGeneratedNinSlip(config)) {
          // EIS creates the customer PDF locally; Arewa Smart is used only for
          // the identity lookup prerequisite, never the paid slip endpoint.
          providerCost=priceFor(AREWASMART_SLIP_PREREQUISITES.nin.code);
        } else if(config.kind==="nin_slip") {
          const verification=priceFor(AREWASMART_SLIP_PREREQUISITES.nin.code),slip=slipPriceFor(code);
          providerCost=verification===null||slip===null?null:verification+slip;
        } else if(config.kind==="bvn_slip") {
          const verification=priceFor(AREWASMART_SLIP_PREREQUISITES.bvn.code),slip=slipPriceFor(code);
          providerCost=verification===null||slip===null?null:verification+slip;
        } else providerCost=priceFor(code);
        const retail=retailPrices.get(name);
        const serviceEnabled=enabledServiceIds.has(config.catalogId);
        const providerListed=isEisGeneratedNinSlip(config)
          ? activePriceCodes.has(AREWASMART_SLIP_PREREQUISITES.nin.code)
          : config.slip
            ? slipsAvailable&&activeSlipCodes.has(code)&&activePriceCodes.has(config.kind==="nin_slip"?AREWASMART_SLIP_PREREQUISITES.nin.code:AREWASMART_SLIP_PREREQUISITES.bvn.code)
            : activePriceCodes.has(code);
        const priceCovered=providerCost!==null&&typeof retail==="number"&&Number.isFinite(retail)&&retail>=providerCost;
        availability[name]=serviceEnabled&&providerListed&&priceCovered;
        if(!serviceEnabled) availabilityReasons[name]="Temporarily unavailable from EIS.";
        else if(!providerListed) {
          if(config.slip&&!isEisGeneratedNinSlip(config)&&!slipsAvailable) availabilityReasons[name]="Arewa Smart slip catalog is temporarily unavailable";
          else if(config.kind==="bvn_slip"&&!activePriceCodes.has(AREWASMART_SLIP_PREREQUISITES.bvn.code)) availabilityReasons[name]="Temporarily unavailable";
          else if(code==="S704"&&!activePriceCodes.has("V606")) availabilityReasons[name]="Arewa Smart NIN V2 verification prerequisite (code V606) is missing from the live price catalog";
          else if(["S701","S702","S703"].includes(code)&&!activePriceCodes.has("V606")) availabilityReasons[name]="Arewa Smart NIN V2 verification prerequisite (code V606) is missing from the live price catalog";
          else if(config.slip&&!isEisGeneratedNinSlip(config)&&!activeSlipCodes.has(code)) availabilityReasons[name]="This slip code is not active in the Arewa Smart slip catalog";
          else availabilityReasons[name]="Temporarily unavailable from the provider";
        } else if(!priceCovered) availabilityReasons[name]="Price review required before this service can be ordered";
      }
      const legacyRequirements:Record<string,string>={
        "NIN Basic Verification":"610","NIN Advanced Verification":"V606"
      };
      for(const [name,code] of Object.entries(legacyRequirements)) {
        const legacy=Object.entries(AREWASMART_VERIFICATION_SERVICES).find(([label])=>label===name)?.[1];
        const providerCost=priceFor(code),retail=retailPrices.get(name);
        const serviceEnabled=Boolean(legacy?.catalogId&&enabledServiceIds.has(legacy.catalogId));
        const providerListed=activePriceCodes.has(code);
        const priceCovered=providerCost!==null&&typeof retail==="number"&&Number.isFinite(retail)&&retail>=providerCost;
        availability[name]=serviceEnabled&&providerListed&&priceCovered;
        if(!serviceEnabled) availabilityReasons[name]="Temporarily unavailable from EIS.";
        else if(!providerListed) availabilityReasons[name]="Temporarily unavailable from the provider";
        else if(!priceCovered) availabilityReasons[name]="Price review required before this service can be ordered";
      }
      return reply({success:true,availability,availability_reasons:availabilityReasons,active_price_count:activePriceCodes.size,active_slip_count:activeSlipCodes.size},200,origin);
    }
    if(action==="regenerate_nin_slip_pdf") {
      // Rebuild a completed customer's S701-S703 PDF from the already-saved
      // verification payload. This path never contacts the identity provider,
      // reserves wallet funds, or changes verification settlement.
      const requestId=String(body.request_id||"").trim();
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return reply({success:false,error:"A valid completed verification reference is required."},400,origin);
      }
      const requestLookup=await rest(
        "wallet_verification_requests?id=eq."+encodeURIComponent(requestId)+
        "&user_id=eq."+encodeURIComponent(String(user.id))+
        "&select=id,user_id,service_id,service_type,status,last_provider_status,result_data_path,result_storage_path,provider_pdf_storage_path,result_filename,created_at",
        serviceKey
      );
      const requestRows=await readJson(requestLookup);
      const row=Array.isArray(requestRows)?requestRows[0]:null;
      if(!requestLookup.ok||!row) return reply({success:false,error:"Completed verification request not found."},404,origin);
      const root=String(user.id)+"/"+String(row.id);
      const expectedDataPath=root+"/result.json";
      const expectedPdfPath=root+"/result.pdf";
      const expectedProviderPath=root+"/provider-original.pdf";
      const recoveryAllowed=row.status==="unknown"&&(
        (row.last_provider_status==="identity_verified_result_saved_waiting_for_slip"&&row.provider_pdf_storage_path===expectedProviderPath)||
        (row.last_provider_status==="identity_verified_eis_pdf_pending"&&!row.provider_pdf_storage_path)
      );
      if((row.status!=="succeeded"&&!recoveryAllowed)||row.service_type!=="nin_slip"||!row.result_data_path) {
        return reply({success:false,error:"This request does not have a saved completed NIN slip result that can be regenerated."},409,origin);
      }
      if(row.result_data_path!==expectedDataPath ||
        (row.result_storage_path&&row.result_storage_path!==expectedPdfPath) ||
        (row.provider_pdf_storage_path&&row.provider_pdf_storage_path!==expectedProviderPath)) {
        return reply({success:false,error:"The saved result files do not match this verification request. EIS must review this record before replacing a document."},409,origin);
      }
      const serviceLookup=await rest("services?id=eq."+encodeURIComponent(String(row.service_id))+"&select=id,name",serviceKey);
      const serviceRows=await readJson(serviceLookup);
      const service=Array.isArray(serviceRows)?serviceRows[0]:null;
      const moduleResolution=service?resolveVerificationServiceModule(service.id):null;
      const providerRoute=moduleResolution?resolveIdentityProviderRoute(service.id):null;
      const config=providerRoute?.service||null;
      const code=String(config?.code||"").toUpperCase();
      if(!service||config?.kind!=="nin_slip"||!["S701","S702","S703"].includes(code)||providerRoute?.catalogId!==service.id) {
        return reply({success:false,error:"This completed request is not linked to a supported EIS NIN slip template."},409,origin);
      }
      let savedData=await loadStoredResult(expectedDataPath,serviceKey);
      if(!savedData||typeof savedData!=="object"||Array.isArray(savedData)) {

        return reply({success:false,error:"The saved verification result could not be read. The existing PDF has not been changed."},409,origin);
      }
      const storedResultKeyPaths:string[]=[];
      const scanStoredResultKeys=(value:unknown,path="$",depth=0):void=>{
        if(depth>8||!value||typeof value!=="object") return;
        if(Array.isArray(value)){
          value.slice(0,30).forEach((item,index)=>scanStoredResultKeys(item,path+"["+index+"]",depth+1));
          return;
        }
        for(const [field,child] of Object.entries(value as Record<string,unknown>)){
          const safeField=field.replace(/[^a-zA-Z0-9_$-]/g,"").slice(0,80);
          const childPath=path+"."+safeField;
          storedResultKeyPaths.push(childPath);
          scanStoredResultKeys(child,childPath,depth+1);
          if(storedResultKeyPaths.length>=250) return;
        }
      };
      scanStoredResultKeys(savedData);
      const dobKeyPaths=storedResultKeyPaths.filter(path=>/(^|[._-])(dob|birth.?date|date.?of.?birth)(\[|$|[._-])/i.test(path));
      console.info("EIS NIN stored result field-path diagnostic",{
        code,
        total_key_paths:storedResultKeyPaths.length,
        dob_key_paths:dobKeyPaths.slice(0,30),
        has_dob_key_path:dobKeyPaths.length>0
      });
      let preservedProviderPath=String(row.provider_pdf_storage_path||"");
      // Older completed slips may have the provider's original PDF at result.pdf.
      // Preserve that file privately before replacing the customer download.
      if(!preservedProviderPath&&row.result_storage_path===expectedPdfPath) {
        const encoded=expectedPdfPath.split("/").map(encodeURIComponent).join("/");
        const oldResponse=await fetch(
          String(Deno.env.get("SUPABASE_URL")||"").replace(/\/+$/,"")+
          "/storage/v1/object/verification-results/"+encoded,
          {headers:{apikey:serviceKey,Authorization:"Bearer "+serviceKey},signal:AbortSignal.timeout(15000)}
        );
        if(!oldResponse.ok) {
          return reply({success:false,error:"The previous PDF could not be safely preserved. The existing customer document has not been replaced."},409,origin);
        }
        const oldBytes=new Uint8Array(await oldResponse.arrayBuffer());
        const validOldPdf=oldBytes.length>=5&&oldBytes[0]===0x25&&oldBytes[1]===0x50&&oldBytes[2]===0x44&&oldBytes[3]===0x46&&oldBytes[4]===0x2d;
        if(!validOldPdf||oldBytes.byteLength>14*1024*1024) {
          return reply({success:false,error:"The previous document is not a valid PDF and cannot be safely archived. No existing document was replaced."},409,origin);
        }
        await uploadVerificationObject(expectedProviderPath,oldBytes,"application/pdf",serviceKey);
        preservedProviderPath=expectedProviderPath;
        const archiveAttached=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId)+"&user_id=eq."+encodeURIComponent(String(user.id)),serviceKey,"PATCH",{
          provider_pdf_storage_path:preservedProviderPath,
          updated_at:new Date().toISOString()
        });
        if(!archiveAttached.ok) return reply({success:false,error:"The previous PDF was archived but its internal record could not be updated. Retry safely or contact EIS Support."},409,origin);
      }
      if(preservedProviderPath===expectedProviderPath) {
        try {
          const providerDates=await extractDatesFromStoredProviderPdf(expectedProviderPath,serviceKey);
          const existingIdentity=savedData.identity_data&&typeof savedData.identity_data==="object"&&!Array.isArray(savedData.identity_data)
            ?savedData.identity_data:{};
          const enrichedIdentity={
            ...existingIdentity,
            ...(providerDates.dateOfBirth&&!findNestedNinSlipDateValue(savedData,["birthdate","birth_date","birthDate","date_of_birth","dateOfBirth","dob"])?{birthDate:providerDates.dateOfBirth}:{}),
            ...(providerDates.issueDate?{issueDate:providerDates.issueDate}:{})
          };
          savedData={...savedData,identity_data:enrichedIdentity};
          console.info("EIS NIN stored provider PDF date extraction completed",{
            code,has_date_of_birth:Boolean(providerDates.dateOfBirth),has_issue_date:Boolean(providerDates.issueDate)
          });
        } catch(error) {
          console.warn("EIS NIN stored provider PDF date extraction was unavailable",{
            code,error_name:error instanceof Error?error.name:"unexpected_error"
          });
        }
      }
      let encodedPdf="";
      try {
        encodedPdf=await generateEisTemplateNinSlipPdf(savedData,code,serviceKey,String(row.created_at||""));
      } catch(error) {
        const detail=error instanceof Error?error.message:String(error);
        const dobMissing=/verified date of birth is missing/i.test(detail);
        console.error("EIS NIN slip template generation failed",{
          code,
          failure_code:dobMissing?"nin_dob_missing":"nin_pdf_generation_failed",
          error_name:error instanceof Error?error.name:"unexpected_error"
        });
        // A missing saved DOB is a recoverable business condition, not an
        // Edge Function transport failure. Return structured JSON with HTTP
        // 200 so Supabase clients can display the actual reason instead of
        // the generic "Edge function returned a non-2xx status code" error.
        if(dobMissing) return reply({
          success:false,
          code:"NIN_DOB_NOT_AVAILABLE",
          error:"This saved verification record does not contain a confirmed date of birth from the identity API. EIS has not generated or replaced the PDF. Contact EIS Support to review this existing request."
        },200,origin);
        return reply({success:false,error:"The latest EIS NIN slip could not be generated from the saved verification result. The previous PDF has not been replaced."},422,origin);
      }
      let pdfBytes:Uint8Array;
      try { pdfBytes=base64Bytes(encodedPdf); }
      catch { return reply({success:false,error:"The generated EIS PDF was invalid. The previous PDF has not been replaced."},422,origin); }
      if(pdfBytes.length<1000||pdfBytes.length>14*1024*1024||
        pdfBytes[0]!==0x25||pdfBytes[1]!==0x50||pdfBytes[2]!==0x44||pdfBytes[3]!==0x46||pdfBytes[4]!==0x2d) {
        return reply({success:false,error:"The generated EIS PDF failed document validation. The previous PDF has not been replaced."},422,origin);
      }
      await uploadVerificationObject(expectedPdfPath,pdfBytes,"application/pdf",serviceKey);
      const filename="EIS-NIN-"+code+"-Slip.pdf";
      const attached=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId)+"&user_id=eq."+encodeURIComponent(String(user.id)),serviceKey,"PATCH",{
        result_storage_path:expectedPdfPath,
        result_filename:filename,
        result_mime_type:"application/pdf",
        provider_pdf_storage_path:preservedProviderPath||null,
        progress_message:recoveryAllowed
          ?"Your EIS NIN PDF is ready. EIS is still reconciling the final wallet status; do not submit again."
          :"Your completed NIN verification is ready. Your latest EIS PDF has been prepared.",
        updated_at:new Date().toISOString()
      });
      if(!attached.ok) return reply({success:false,error:"The latest EIS PDF was generated but its request record could not be updated. Please retry the download."},500,origin);
      return reply({
        success:true,regenerated:true,request_id:requestId,
        result_storage_path:expectedPdfPath,result_filename:filename,
        result_mime_type:"application/pdf",slip_generated_by:"EIS",
        provider_original_preserved:Boolean(preservedProviderPath),
        reconciliation_pending:recoveryAllowed,
        wallet_debit:false,provider_submission:false
      },200,origin);
    }

    const idem=String(req.headers.get("Idempotency-Key")||body.idempotency_key||"");
    if(!/^[A-Za-z0-9._:-]{16,128}$/.test(idem)) return reply({error:"A valid request reference is required."},400,origin);

    if(action==="status") {
      const lookup=await rest("wallet_verification_requests?user_id=eq."+encodeURIComponent(user.id)+"&idempotency_key=eq."+encodeURIComponent(idem)+"&select=id,user_id,status,service_type,charged_amount,wallet_charged,provider_reference,provider_name,provider_pdf_storage_path,safe_result,service_id,created_at,updated_at,completed_at,progress_message,result_data_path,result_storage_path,result_filename,result_mime_type",serviceKey);
      const rows=await readJson(lookup); const row=Array.isArray(rows)?rows[0]:null;
      if(!lookup.ok||!row) return reply({error:"Request status could not be found."},404,origin);
      if(row.status==="succeeded") {
        const needsSavedNinData=["nin","nin_retrieval","nin_slip","nin_ipe","nin_personalisation"].includes(String(row.service_type||""));
        const needsSavedNinPdf=["nin_retrieval","nin_slip","nin_personalisation"].includes(String(row.service_type||""));
        if((needsSavedNinData&&!row.result_data_path)||(needsSavedNinPdf&&!row.result_storage_path)) {
          return reply({
            success:true,verified:false,pending:true,status:"unknown",request_id:row.id,
            wallet_charged:row.wallet_charged!==false,
            message:"The provider marked this request completed, but EIS has not securely saved the required result document yet. Do not submit again; EIS is holding it for reconciliation."
          },202,origin);
        }
        const savedData=row.result_data_path?await loadStoredResult(String(row.result_data_path),serviceKey):null;
        if(savedData&&typeof savedData==="object") {
          savedData.request_id=row.id;
          savedData.result_storage_path=row.result_storage_path||null;
          savedData.result_filename=row.result_filename||null;
          savedData.result_mime_type=row.result_mime_type||null;
        }
        return reply({
          success:true,verified:true,status:"succeeded",request_id:row.id,wallet_charged:row.wallet_charged!==false,
          progress_message:row.progress_message||"Your verification is ready.",
          provider_result_verified:row.service_type==="nin_ipe"&&row.safe_result?.provider==="Arewa Smart"&&Boolean(row.result_data_path),
          provider_name:row.provider_name||row.safe_result?.provider||null,
          provider_pdf_storage_path:row.provider_pdf_storage_path||null,
          completed_at:row.completed_at||null,
          result_data_path:row.result_data_path||null,
          result_storage_path:row.result_storage_path||null,
          result_filename:row.result_filename||null,
          result_mime_type:row.result_mime_type||null,
          data:savedData
        },200,origin);
      }
      if(row.status==="failed") return reply({success:false,refunded:true,status:"failed",wallet_charged:row.wallet_charged!==false},200,origin);
      const serviceLookup=await rest("services?id=eq."+encodeURIComponent(row.service_id)+"&select=id,name,price",serviceKey);
      const serviceRows=await readJson(serviceLookup); const service=Array.isArray(serviceRows)?serviceRows[0]:null;
      const moduleResolution=service?resolveVerificationServiceModule(service.id):null; const providerRoute=moduleResolution?resolveIdentityProviderRoute(service.id):null;
      const config=providerRoute?.service||null;
      const isLocalNinSlip=config?.kind==="nin_slip" && ["S701","S702","S703"].includes(config.code);
      if(isLocalNinSlip && row.result_data_path && row.result_storage_path) {
        const savedData=await loadStoredResult(String(row.result_data_path),serviceKey);
        if(savedData?.eis_generated_slip===true) {
          try {
            const providerCost=await getProviderPrice(AREWASMART_SLIP_PREREQUISITES.nin,token,providerRoute!.providerId);
    const settled=await rpc("wallet_complete_arewasmart_verification",{
              p_request_id:row.id,
              p_provider_reference:String(row.provider_reference),
              p_provider_cost:providerCost,
              p_safe_result:{provider:"Arewa Smart",service_name:service.name,status:"completed",result_saved:true,result_data_path:row.result_data_path,has_pdf:true,slip_generated_by:"EIS"}
            },serviceKey);
            if(settled) return reply({success:true,verified:true,status:"succeeded",request_id:row.id,wallet_charged:row.wallet_charged!==false,progress_message:"Your NIN verification and PDF are ready.",result_data_path:row.result_data_path,result_storage_path:row.result_storage_path,result_filename:row.result_filename||"EIS-NIN-verification-slip.pdf",result_mime_type:"application/pdf",data:savedData},200,origin);
          } catch { /* Keep the request pending; the customer can safely check again. */ }
        }
        return reply({success:true,pending:true,status:"unknown",message:"Your verified NIN slip is saved. EIS is reconciling the final wallet status; check again shortly."},202,origin);
      }
      if(!config?.async||!config.statusEndpoint||!config.statusQuery||!row.provider_reference) return reply({success:true,pending:true,status:"unknown",service_type:row.service_type,reconciliation_required:true,message:"Your request needs EIS review because its final result has not been confirmed. It is safely held; please contact EIS Support and do not submit it again."},202,origin);
      const url=config.statusEndpoint+"?"+config.statusQuery+"="+encodeURIComponent(String(row.provider_reference));
      let checked:any;
      try { checked=await providerFetch(url,token,providerRoute!.providerId); }
      catch { return reply({success:true,pending:true,status:"unknown",message:"The provider status is temporarily unavailable. Do not submit again."},202,origin); }
      const p=checked.payload; const d=p?.data&&typeof p.data==="object"?p.data:p;
      const providerStatus=classifyArewaStatus(p);
      const state=providerStatus.state;
      if(providerStatus.outcome==="failed") {
        await rpc("wallet_refund_verification",{p_request_id:row.id,p_failure_code:"arewasmart_async_failed"},serviceKey);
        return reply({success:false,refunded:true,status:"failed",message:String(d.comment||p.message||"The request failed and your wallet charge was reversed.")},200,origin);
      }
      if(!checked.response.ok||providerStatus.outcome==="unknown") return reply({success:true,pending:true,status:"unknown",message:"The provider has not confirmed a final result yet. Do not submit again."},202,origin);
      if(providerStatus.outcome==="pending" || ["pending","processing","queued","in_progress","initiated","submitted","awaiting"].includes(state)) return reply({success:true,pending:true,status:"unknown",message:String(d.comment||p.message||"Your request is still processing.")},202,origin);
      if(providerStatus.outcome==="success") {
        let stored:any;
        try { stored=await saveResultFiles(String(row.user_id),String(row.id),d,token,serviceKey,config.kind); }
        catch {
          await rest("wallet_verification_requests?id=eq."+encodeURIComponent(String(row.id)),serviceKey,"PATCH",{progress_message:"Arewa Smart completed the request. EIS is securely saving your result before releasing it."}).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",message:"The provider completed the request. EIS is saving your result securely; do not submit again."},202,origin);
        }
        if(config.kind==="nin_personalisation"&&!stored.pdfPath) {
          await rest("wallet_verification_requests?id=eq."+encodeURIComponent(String(row.id)),serviceKey,"PATCH",{progress_message:"Arewa Smart has completed the personalisation record. EIS is waiting for the original provider PDF before releasing the result.",last_provider_status:"completed_waiting_provider_pdf",next_provider_check_at:new Date(Date.now()+30000).toISOString()}).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",request_id:row.id,message:"Arewa Smart has completed the personalisation record. The original PDF is not available yet; EIS will check again. Do not submit again."},202,origin);
        }
        const cost=await getProviderPrice(config,token,providerRoute!.providerId);
        const safeData=stripProviderPdfTransport(d,extractProviderPdf(d).remote);
        if(stored.pdfPath){safeData.result_storage_path=stored.pdfPath;safeData.result_filename=stored.filename;safeData.result_mime_type="application/pdf";}
        const settled=await rpc("wallet_complete_arewasmart_verification",{
          p_request_id:row.id,
          p_provider_reference:String(d.reference||row.provider_reference),
          p_provider_cost:cost,
          p_safe_result:{provider:"Arewa Smart",service_name:service.name,status:"completed",result_saved:true,result_data_path:stored.dataPath,has_pdf:Boolean(stored.pdfPath||stored.providerPdfPath)}
        },serviceKey);
        if(!settled) return reply({success:true,pending:true,status:"unknown",message:"The provider result is saved. Wallet reconciliation is still processing; do not submit again."},202,origin);
        if(config.kind==="nin_ipe") {
          await rest("wallet_verification_requests?id=eq."+encodeURIComponent(String(row.id)),serviceKey,"PATCH",{
            progress_message:"Your IPE Clearance is completed. EIS will prepare your EIS clearance PDF."
          }).catch(()=>null);
        }
        return reply({
          success:true,verified:true,status:"succeeded",data:safeData,
          provider_result_verified:config.kind==="nin_ipe"&&Boolean(stored.dataPath),
          provider_name:"Arewa Smart",
          provider_pdf_storage_path:stored.providerPdfPath||null,
          completed_at:new Date().toISOString(),
          result_data_path:stored.dataPath,result_storage_path:stored.pdfPath,result_filename:stored.filename
        },200,origin);
      }
      return reply({success:true,pending:true,status:"unknown",message:"The provider returned a non-final status. Do not submit again."},202,origin);
    }

    if(action!=="submit"||body.consent!==true) return reply({error:"Please confirm your authorisation before continuing."},400,origin);
    const serviceId=String(body.service_id||"");
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(serviceId)) return reply({error:"Select a valid service."},400,origin);
    const sr=await rest("services?id=eq."+encodeURIComponent(serviceId)+"&select=id,name,price",serviceKey);
    const srows=await readJson(sr); const service=Array.isArray(srows)?srows[0]:null; const moduleResolution=service?resolveVerificationServiceModule(service.id):null; const providerRoute=moduleResolution?resolveIdentityProviderRoute(service.id):null; const config=providerRoute?.service||null;
    if(!service||!config) return reply({error:"This service is not enabled."},403,origin);
    const retail=Number(service.price); if(!Number.isFinite(retail)||retail<=0) return reply({error:"The EIS retail price is not configured."},409,origin);
    const rawValue=String(body[config.input]||"").trim();
    const isCac=config.kind==="cac";
    const isTin=config.kind==="tin" || config.kind==="tin_corporate";
    const value=isCac?rawValue.toUpperCase().replace(/[\s-]/g,""):rawValue;
    const isVnin=config.code==="S704";
    // Arewa's documented /nin/phone/v2 retrieval response contains identity data,
    // not a PDF. EIS creates a clearly labelled information-copy PDF from that
    // verified response rather than leaving a successful lookup unresolved.
    const validCac=/^(?:[A-Z]{2,3}[0-9]{5,12}|[0-9]{5,12})$/.test(value);
    if(config.input==="tracking_id" ? !/^[A-Za-z0-9]{8,40}$/.test(value) : isCac ? !validCac : isTin ? !/^\d{10}$/.test(value) : config.kind==="nin_retrieval" ? !/^\d{11}$/.test(value) : config.input==="phone_number" ? !/^\d{10,11}$/.test(value) : isVnin ? !/^[A-Za-z0-9]{16,20}$/.test(value) : !/^\d{11}$/.test(value)) return reply({error:config.input==="tracking_id"?"Enter a valid enrolment tracking ID (at least 8 letters or numbers).":isCac?"Enter a valid CAC registration number (for example RC123456) or TIN.":isTin?"Enter a valid 10-digit Tax Identification Number (TIN).":isVnin?"Enter a valid 16–20 character VNIN.":config.kind==="nin_retrieval"?"Enter the 11-digit registered phone number.":"Enter a valid 11-digit NIN or BVN."},400,origin);
    let reference="";
    let verificationCost=0;
    if(config.slip && ["nin_slip","bvn_slip"].includes(config.kind)) {
      const verificationConfig=config.kind==="nin_slip"
        ? AREWASMART_SLIP_PREREQUISITES.nin
        : AREWASMART_SLIP_PREREQUISITES.bvn;
      try { verificationCost=await getProviderPrice(verificationConfig,token,providerRoute!.providerId); }
      catch { return reply({error:"Arewa Smart could not confirm the live identity verification price. No wallet debit was made."},409,origin); }
    }
    let providerCost:number;
    try{providerCost=isEisGeneratedNinSlip(config)?0:await getProviderPrice(config,token,providerRoute!.providerId);}catch{return reply({error:"Arewa Smart has not confirmed an active provider price for this service. No wallet debit was made."},409,origin); }
    const totalEstimatedCost=providerCost+verificationCost;
    if(totalEstimatedCost>retail) return reply({error:"This service is temporarily unavailable because its EIS price does not cover the current provider charges. No wallet debit was made."},409,origin);
    const reqHash=await hmac(token,user.id+"|"+serviceId+"|"+config.kind+"|"+value+"|"+reference);
    // A new browser idempotency key cannot bypass the database guard:
    // an unresolved request with the same customer, immutable service ID and
    // HMAC request fingerprint is returned instead of creating another debit.
    // A fresh reservation is allowed only after the prior request is terminal.
    let reservation:any;
    try{reservation=await rpc("wallet_reserve_verification",{p_user_id:user.id,p_service_id:serviceId,p_service_type:config.kind,p_idempotency_key:idem,p_request_hash:reqHash,p_amount:retail},serviceKey);}
    catch(e){
      const m=String((e as Error)?.message||"");
      if(m.includes("INSUFFICIENT_WALLET_BALANCE"))return reply({error:"Your EIS wallet balance is insufficient."},402,origin);
      if(m.includes("SERVICE_DISABLED"))return reply({error:"Temporarily Unavailable from EIS."},403,origin);
      return reply({error:"Could not reserve your EIS wallet balance."},500,origin);
    }
    const requestId=String(reservation?.request_id||""); if(!requestId)return reply({error:"Wallet reservation could not be confirmed."},500,origin);
    if(reservation.existing) {
      if(reservation.status==="failed")return reply({success:false,refunded:true,status:"failed",message:"This request previously failed and its wallet charge was reversed. Start a new request to try again."},200,origin);
      const reconciliationRequired=reservation.status==="unknown"&&!config.async;
      const message=reservation.status==="succeeded"
        ? "This request was already completed. You can start a new request."
        : config.kind==="nin_retrieval"&&reconciliationRequired
          ? "A previous NIN Retrieval request received an uncertain provider response. EIS is reconciling it to prevent a duplicate charge. Please contact EIS Support and quote EIS-"+requestId+"."
          : reservation.status==="unknown"
            ? "A previous request is still being reconciled. Do not submit it again until its final status is confirmed."
            : "A previous request is still processing. Do not submit it again.";
      return reply({success:true,verified:reservation.status==="succeeded",pending:reservation.status!=="succeeded",existing:true,status:reservation.status,service_type:config.kind,reconciliation_required:reconciliationRequired,request_id:requestId,eis_reference:"EIS-"+requestId,idempotency_key:String(reservation.idempotency_key||idem),charged_amount:Number(reservation.charged_amount),wallet_charged:reservation.wallet_charged!==false,message},200,origin);
    }
    let verificationCreatedAt="";
    if(config.kind==="nin_slip"&&["S701","S702","S703"].includes(String(config.code).toUpperCase())) {
      const createdAtLookup=await rest(
        "wallet_verification_requests?id=eq."+encodeURIComponent(requestId)+"&user_id=eq."+encodeURIComponent(String(user.id))+"&select=created_at",
        serviceKey
      );
      const createdAtRows=await readJson(createdAtLookup);
      verificationCreatedAt=String(Array.isArray(createdAtRows)?createdAtRows[0]?.created_at||"":"");
      if(!createdAtLookup.ok||!formatNinSlipVerificationDate(verificationCreatedAt)) {
        try {
          await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"nin_slip_verification_date_unavailable"},serviceKey);
          return reply({success:false,refunded:true,status:"failed",error:"EIS could not confirm the original verification date. Your wallet charge was reversed; please try again later."},503,origin);
        } catch {
          await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"EIS could not confirm the original verification date. Your request is held safely for reconciliation; do not submit it again."},202,origin);
        }
      }
    }
    // For tracking-ID based asynchronous services, persist the customer's tracking ID
    // before contacting Arewa Smart. This means a timeout cannot leave an accepted job
    // permanently untrackable if the provider response is lost.
    if(config.async && ["nin_ipe","nin_personalisation"].includes(config.kind)) {
      try {
        const savedTracking=await rest(
          "wallet_verification_requests?id=eq."+encodeURIComponent(requestId),
          serviceKey,
          "PATCH",
          {
            provider_reference:String(value),
            provider_name:"Arewa Smart",
            last_provider_status:"submitting",
            progress_message:"Your request is being submitted to Arewa Smart. EIS will track the provider status automatically.",
            next_provider_check_at:new Date(Date.now()+45000).toISOString(),
            updated_at:new Date().toISOString()
          }
        );
        if(!savedTracking.ok) throw new Error("Could not save the provider tracking ID.");
      } catch {
        try {
          await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"async_tracking_reference_not_saved"},serviceKey);
          return reply({success:false,refunded:true,status:"failed",error:"EIS could not safely save the provider tracking reference. Your wallet charge was reversed; please contact support before trying again."},503,origin);
        } catch {
          await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"EIS could not confirm the tracking record. Your request is held safely for support review; do not submit again."},202,origin);
        }
      }
    }

    // NIN Phone Verification is a synchronous endpoint with no documented
    // status-check route. Persist the merchant reference before the provider
    // call so a timeout can still be reconciled with Arewa Smart support.
    if(config.kind==="nin_retrieval") {
      const merchantReference="EIS-"+requestId;
      try {
        const savedReference=await rest(
          "wallet_verification_requests?id=eq."+encodeURIComponent(requestId),
          serviceKey,
          "PATCH",
          {
            provider_reference:merchantReference,
            provider_transaction_ref:merchantReference,
            provider_name:"Arewa Smart",
            last_provider_status:"nin_phone_submitting",
            progress_message:"EIS is submitting the registered phone number for NIN retrieval. If the provider response is delayed, this request will remain available for reconciliation.",
            updated_at:new Date().toISOString()
          }
        );
        if(!savedReference.ok) throw new Error("Could not save the NIN phone merchant reference.");
        reference=merchantReference;
      } catch {
        try {
          await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"nin_phone_reference_not_saved"},serviceKey);
          return reply({success:false,refunded:true,status:"failed",error:"EIS could not safely save the NIN retrieval reference. Your EIS wallet charge was reversed; please contact support before trying again."},503,origin);
        } catch {
          await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"EIS could not confirm the NIN retrieval reference. Your request is held safely for support reconciliation; do not submit again."},202,origin);
        }
      }
    }

    let providerBody:any;
    if(config.slip) providerBody={field_code:config.code,reference,[config.providerInput]:value};
    else if(config.plainBody) providerBody={[config.providerInput]:value};
    else if(config.fieldCode) providerBody={field_code:config.code,[config.providerInput]:value,description:"EIS customer request EIS-"+requestId};
    else providerBody={[config.providerInput]:value,ref:reference||"EIS-"+requestId};
    let upstream:any;
    let verificationPayload:any=null;
    if(config.slip && ["nin_slip","bvn_slip"].includes(config.kind)) {
      const isNinIdentitySlip=config.kind==="nin_slip";
      const verificationConfig=isNinIdentitySlip?AREWASMART_SLIP_PREREQUISITES.nin:AREWASMART_SLIP_PREREQUISITES.bvn;
      const verifyPath=verificationConfig.endpoint;
      const identityField=verificationConfig.input;
      const identityLabel=isNinIdentitySlip?"NIN":"BVN";
      let verified:any;
      const verificationBody:any={[identityField]:value};
      // Both slip prerequisites use documented V2 endpoints, which accept an EIS
      // merchant reference. Persist it before the upstream call for safe reconciliation.
      const verificationMerchantRef="EIS-"+requestId+"-VERIFY";
      verificationBody.ref=verificationMerchantRef;
      const savedReference=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
        provider_name:"Arewa Smart",
        provider_reference:verificationMerchantRef,
        provider_transaction_ref:verificationMerchantRef,
        last_provider_status:isNinIdentitySlip?"nin_v2_verification_submitting":"bvn_v2_verification_submitting",
        progress_message:"EIS is submitting the identity prerequisite to Arewa Smart V2 with a unique reconciliation reference.",
        updated_at:new Date().toISOString()
      }).catch(()=>null);
      if(!savedReference?.ok) {
        await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"slip_prerequisite_reference_not_saved"},serviceKey).catch(()=>null);
        return reply({success:false,refunded:true,status:"failed",error:"EIS could not safely save the provider reference. Your EIS wallet charge was reversed; contact support before retrying."},503,origin);
      }
      try { verified=await providerFetch(verifyPath,token,providerRoute!.providerId,"POST",verificationBody); }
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
      // A provider gateway can return HTTP 5xx after its upstream identity
      // service has completed the lookup. Accept that response only when the
      // body independently matches Arewa's documented success contract: code 200,
      // the exact submitted identity number, and actual identity fields.
      const documentedVerifiedBody=confirmedDocumentedPayload && identityMatches;
      const verificationConfirmed=Boolean(vpRaw) && identityMatches &&
        ((verified.response.ok && (confirmedEnvelope||confirmedStatus||confirmedDocumentedPayload)) ||
          documentedVerifiedBody);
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
          data_keys:vd&&typeof vd==="object"?Object.keys(vd):[],
          provider_message:typeof vpRaw?.message==="string"?vpRaw.message.slice(0,200):null,
          reconciliation_reference:isNinIdentitySlip?verificationMerchantRef:null
        });
        const uncertainReference=String(
          vpRaw?.transaction_ref||vpRaw?.reference||vpData?.transaction_ref||vpData?.reference||
          vd?.reference||""
        ).trim();
        const uncertainPatch:any={
          provider_name:"Arewa Smart",
          last_provider_status:"verification_response_unconfirmed",
          progress_message:"Arewa Smart has not confirmed the verification result. EIS is holding this request for reconciliation; do not submit it again.",
          updated_at:new Date().toISOString()
        };
        if(/^[A-Za-z0-9_-]{6,100}$/.test(uncertainReference)){
          uncertainPatch.provider_reference=uncertainReference;
          uncertainPatch.provider_transaction_ref=uncertainReference;
        }
        await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",uncertainPatch).catch(()=>null);
        await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
        return reply({success:true,pending:true,status:"unknown",service_type:config.kind,reconciliation_required:true,request_id:requestId,message:"Your request needs EIS review because its final result has not been confirmed. It is safely held; please contact EIS Support and do not submit it again."},202,origin);
      }
      if(returnedIdentity && !isVnin && returnedIdentity!==value) {
        await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:identityField+"_identity_mismatch"},serviceKey);
        return reply({success:false,refunded:true,status:"failed",error:"The provider returned a different "+identityLabel+". No slip was generated and your wallet charge was reversed."},422,origin);
      }
      const providerReference=String(
        vd?.reference||vpData?.reference||vpRaw?.transaction_ref||vpRaw?.reference||""
      ).trim();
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
      // Save the provider's actual verification reference before the separate
      // slip-download call. If that call times out, support can reconcile the
      // already-completed verification using the correct provider reference.
      const referenceSaved=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
        provider_reference:reference,
        provider_transaction_ref:reference,
        provider_name:"Arewa Smart",
        last_provider_status:"identity_verified_waiting_for_slip",
        progress_message:"Arewa Smart confirmed the identity verification. EIS is requesting and saving the PDF slip.",
        updated_at:new Date().toISOString()
      }).catch(()=>null);
      if(!referenceSaved?.ok) {
        await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
        return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Arewa Smart confirmed the identity, but EIS could not save the provider reference safely. The request is held for support reconciliation; do not submit again."},202,origin);
      }
      // Keep the complete raw provider response, but also normalize date fields
      // directly from the verified API data before saving or rendering the EIS PDF.
      // No date is inferred from submission/transaction timestamps.
      // Arewa's published NIN /nin/verify and /nin/v2 responses expose DOB
      // as data.birthDate (some variants use data.birthdate). Search the
      // complete authenticated API envelope as well as the unwrapped identity
      // object: provider gateways can add another data wrapper or place
      // normalized demographic fields alongside data.
      const apiDateOfBirth=findNestedNinSlipDateValue([vd,vpData,vpRaw],[
        "birthdate","birth_date","birthDate","date_of_birth","dateOfBirth","dob","dateofbirth",
        "birth_date_value","date_of_birth_value","dob_value","birthdate_value","birthDateValue","dateOfBirthValue",
        "birth_date_formatted","birthDateFormatted","date_of_birth_formatted","dateOfBirthFormatted",
        "dob_formatted","dobFormatted","birth_date_text","birthDateText","date_of_birth_text",
        "dateOfBirthText","date_of_birth_date","birth_date_of_birth"
      ]);
      const apiIssueDate=findNestedNinSlipDateValue(vd,[
        "issue_date","issueDate","date_of_issue","dateOfIssue","issued_date","date_issued",
        "dateIssued","issuedate","issued_on","issuedOn","document_issue_date",
        "date_of_issuance","dateOfIssuance","issuance_date","card_issue_date","cardIssueDate"
      ]);
      const normalizedIdentityData={
        ...vd,
        ...(apiDateOfBirth?{
          birthDate:apiDateOfBirth,
          dateOfBirth:apiDateOfBirth,
          dob:apiDateOfBirth
        }:{}),
        ...(apiIssueDate?{issueDate:apiIssueDate}:{})
      };
      // Keep a canonical DOB at both identity-data locations and the envelope
      // so every EIS renderer/history path can resolve it without guessing.
      verificationPayload={
        ...vpRaw,
        data:normalizedIdentityData,
        identity_data:normalizedIdentityData,
        ...(apiDateOfBirth?{dateOfBirth:apiDateOfBirth}:{})
      };
      console.info("Arewa Smart NIN DOB normalization",{
        endpoint:verifyPath,
        http_status:verified.response.status,
        dob_returned:Boolean(apiDateOfBirth),
        dob_source_key_paths:findNinSlipDobKeyPaths([vd,vpData,vpRaw]),
        dob_format_valid:Boolean(normalizeNinSlipApiDate(apiDateOfBirth))
        // Key names only: never log NIN, name, photo, DOB values or raw response.
      });
      // Save the verified identity data before making the separate paid slip
      // request. If the slip endpoint times out or returns an uncertain response,
      // EIS still retains the verified data for safe manual reconciliation.
      try {
        const verificationSnapshot=await saveResultFiles(user.id,requestId,verificationPayload,token,serviceKey,config.kind);
        if(!verificationSnapshot?.dataPath) throw new Error("Verification snapshot was not saved.");
        const snapshotStatus=await rest(
          "wallet_verification_requests?id=eq."+encodeURIComponent(requestId),
          serviceKey,
          "PATCH",
          {
            last_provider_status:"identity_verified_result_saved_waiting_for_slip",
            progress_message:"Arewa Smart confirmed the identity. EIS has securely saved the verification data and is requesting the PDF slip.",
            updated_at:new Date().toISOString()
          }
        );
        if(!snapshotStatus.ok) throw new Error("Verification snapshot status could not be saved.");
      } catch {
        await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
          last_provider_status:"identity_verified_result_storage_failed",
          progress_message:"The identity verification was confirmed, but EIS could not securely save the result. The request is held for support reconciliation; do not submit again.",
          updated_at:new Date().toISOString()
        }).catch(()=>null);
        await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
        return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Your identity verification was confirmed, but EIS could not securely save the result yet. Your request is held safely; do not submit again."},202,origin);
      }
      if(isEisGeneratedNinSlip(config)) {
        // Arewa Smart is charged only for the V606 identity lookup above.
        // Never call /slips/download or request a paid provider PDF.
        try {
          const eisPdfBase64=await generateEisTemplateNinSlipPdf({...verificationPayload,identity_data:normalizedIdentityData,nin:value},config.code,serviceKey,verificationCreatedAt);
          const pdfBytes=base64Bytes(eisPdfBase64);
          if(pdfBytes.length<1000||pdfBytes.length>14*1024*1024||
            pdfBytes[0]!==0x25||pdfBytes[1]!==0x50||pdfBytes[2]!==0x44||pdfBytes[3]!==0x46||pdfBytes[4]!==0x2d) {
            throw new Error("EIS-generated NIN PDF failed document validation.");
          }
          const pdfPath=String(user.id)+"/"+requestId+"/result.pdf";
          const filename="EIS-NIN-"+config.code+"-Slip.pdf";
          await uploadVerificationObject(pdfPath,pdfBytes,"application/pdf",serviceKey);
          const attached=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
            result_storage_path:pdfPath,result_filename:filename,result_mime_type:"application/pdf",
            provider_pdf_storage_path:null,last_provider_status:"identity_verified_eis_pdf_saved",
            progress_message:"Your NIN verification is complete. EIS has generated and securely saved your PDF.",
            updated_at:new Date().toISOString()
          });
          if(!attached.ok) throw new Error("EIS PDF could not be attached to the verification request.");
          const settled=await rpc("wallet_complete_arewasmart_verification",{
            p_request_id:requestId,p_provider_reference:reference,p_provider_cost:verificationCost,
            p_safe_result:{
              provider:"Arewa Smart",service_name:service.name,status:"completed",result_saved:true,
              result_data_path:String(user.id)+"/"+requestId+"/result.json",result_storage_path:pdfPath,
              pdf_generated_by:"EIS",provider_slip_requested:false,provider_pdf_charge:0
            }
          },serviceKey);
          if(!settled) return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Your identity result and EIS PDF are saved. Wallet reconciliation is still processing; do not submit again."},202,origin);
          return reply({
            success:true,verified:true,status:"succeeded",
            data:{...verificationPayload,identity_data:normalizedIdentityData,result_storage_path:pdfPath,result_filename:filename,result_mime_type:"application/pdf"},
            provider_name:"Arewa Smart",result_data_path:String(user.id)+"/"+requestId+"/result.json",
            result_storage_path:pdfPath,result_filename:filename,result_mime_type:"application/pdf",
            pdf_generated_by:"EIS",provider_slip_requested:false,provider_pdf_charge:0,
            completed_at:new Date().toISOString()
          },200,origin);
        } catch(error) {
          console.error("EIS NIN PDF generation failed after verified identity result was saved",{
            request_id:requestId,service_code:config.code,
            error_name:error instanceof Error?error.name:"unexpected_error",
            error_message:error instanceof Error?error.message.slice(0,180):"unknown_error"
          });
          await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
            last_provider_status:"identity_verified_eis_pdf_pending",
            progress_message:"Your NIN verification is confirmed. EIS is preparing your own PDF; do not submit again.",
            updated_at:new Date().toISOString()
          }).catch(()=>null);
          await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
          return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Your NIN verification is confirmed. EIS is preparing your PDF; do not submit again."},202,origin);
        }
      }
      providerBody={field_code:config.code,reference,[config.providerInput]:value};
    }
    try{
      upstream=config.slip
        ? await providerSlipFetch(config.endpoint,token,providerRoute!.providerId,providerBody)
        : await providerFetch(config.endpoint,token,providerRoute!.providerId,"POST",providerBody);
    }
    catch{await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",message:"The provider response is uncertain. Do not submit this request again."},202,origin);}
    const p=upstream.payload;
    if(!upstream.response.ok||!p||!success(p)) {
      const definitiveProviderFailure=Boolean(
        p && failed(p) && upstream.response.status<500 &&
        ![408,409,425,429].includes(upstream.response.status)
      );
      if(definitiveProviderFailure) {
        await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:String(p.code||"provider_rejected")},serviceKey);
        return reply({success:false,refunded:true,status:"failed",error:String(p.message||p.data?.message||"Arewa Smart rejected the request. Your wallet charge was reversed.")},422,origin);
      }
      console.error("Arewa Smart provider response not confirmed",{
        request_id:requestId,service_type:config.kind,endpoint:config.endpoint,
        http_status:upstream.response.status,provider_status:p?.status,
        provider_success:p?.success,provider_code:p?.code,
        provider_message:typeof p?.message==="string"?p.message.slice(0,240):null,
        payload_keys:p&&typeof p==="object"?Object.keys(p):[],
        data_keys:p?.data&&typeof p.data==="object"?Object.keys(p.data):[]
      });
      const uncertainSlipReference=String(p?.transaction_ref||p?.reference||p?.data?.reference||reference||"").trim();
      const unresolvedStatus=config.slip
        ? "slip_response_unconfirmed"
        : config.kind==="nin_retrieval"
          ? "nin_phone_response_unconfirmed"
          : config.async
            ? "async_submission_response_unconfirmed"
            : "verification_response_unconfirmed";
      const unresolvedMessage=config.kind==="nin_retrieval"
        ? "Arewa Smart could not confirm the NIN phone lookup response. EIS is holding the request for reconciliation; do not submit again."
        : config.slip
          ? "Arewa Smart could not confirm the slip response. EIS is reconciling the provider reference; do not submit again."
          : "Arewa Smart could not confirm the verification response. EIS is holding the request for reconciliation; do not submit again.";
      const uncertainSlipPatch:any={
        provider_name:"Arewa Smart",
        last_provider_status:unresolvedStatus,
        progress_message:unresolvedMessage,
        updated_at:new Date().toISOString()
      };
      if(/^[A-Za-z0-9_-]{6,100}$/.test(uncertainSlipReference)){
        uncertainSlipPatch.provider_reference=uncertainSlipReference;
        uncertainSlipPatch.provider_transaction_ref=uncertainSlipReference;
      }
      await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",uncertainSlipPatch).catch(()=>null);
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Arewa Smart could not confirm the result. Your request is under review. Do not submit it again."},202,origin);
    }
    const providerData=p.data&&typeof p.data==="object"?p.data:{};
    const d=providerData.data&&typeof providerData.data==="object"
      ? {...providerData,...providerData.data}
      : providerData;
    if(config.kind==="nin_retrieval") {
      const returnedNin=String(d.nin||d.NIN||"").replace(/\D/g,"");
      const returnedPhone=String(d.phone||d.phoneNumber||d.telephoneno||d.phone_number||"").replace(/\D/g,"");
      const normalizePhone=(phone:string)=>{
        const digits=String(phone||"").replace(/\D/g,"");
        return digits.startsWith("234")&&digits.length===13?"0"+digits.slice(3):digits;
      };
      const hasIdentity= /^\d{11}$/.test(returnedNin) &&
        Boolean(d.firstname||d.firstName||d.first_name) &&
        Boolean(d.surname||d.lastName||d.last_name);
      const phoneMismatch=Boolean(returnedPhone) &&
        normalizePhone(returnedPhone)!==normalizePhone(value);
      if(!hasIdentity||phoneMismatch) {
        console.warn("Arewa Smart NIN phone V2 success response was not sufficient to confirm the submitted identity",{
          request_id:requestId,
          returned_nin_present:Boolean(returnedNin),
          returned_phone_present:Boolean(returnedPhone),
          phone_mismatch:phoneMismatch,
          data_keys:Object.keys(d||{})
        });
        await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
          last_provider_status:"nin_phone_identity_response_unconfirmed",
          progress_message:"The provider response did not contain enough matching identity details for EIS to release a result. The request is held for review; do not submit again.",
          updated_at:new Date().toISOString()
        }).catch(()=>null);
        await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
        return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"The provider returned an incomplete or mismatched phone lookup result. EIS has held the request for review; do not submit again."},202,origin);
      }
    }
    const normalizedSubmissionStatus=classifyArewaStatus(p);
    if(!config.async && normalizedSubmissionStatus.outcome==="pending") {
      await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
        last_provider_status:"provider_submission_pending",
        progress_message:"Arewa Smart accepted the request but has not returned a final result. EIS is holding it safely for reconciliation; do not submit again.",
        updated_at:new Date().toISOString()
      }).catch(()=>null);
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Arewa Smart accepted the request but has not returned a final result. EIS is reconciling it; do not submit again."},202,origin);
    }
    if(config.async && ["pending","processing","queued","in_progress","initiated","submitted","awaiting"].includes(String(d.status||"").toLowerCase())) {
      const trackingService=["nin_ipe","nin_personalisation"].includes(config.kind);
      const providerRef=trackingService?String(value):String(d.reference||d.trx_ref||p.transaction_ref||"");
      if(!providerRef){await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Arewa Smart accepted the request but did not return a status reference. EIS has held it for manual reconciliation; do not submit again."},202,origin);}
      const providerTransactionRef=String(d.reference||d.trx_ref||p.transaction_ref||"");
      const patch:any={
        provider_reference:providerRef,
        provider_name:"Arewa Smart",
        last_provider_status:String(d.status||"pending").slice(0,80),
        progress_message:String(d.comment||d.response||p.message||"Arewa Smart has accepted your request. EIS will keep checking its status automatically.").slice(0,300),
        next_provider_check_at:new Date(Date.now()+30000).toISOString(),
        updated_at:new Date().toISOString()
      };
      if(providerTransactionRef) patch.provider_transaction_ref=providerTransactionRef;
      const saved=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",patch).catch(()=>null);
      if(!saved?.ok){await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Arewa Smart accepted the request. EIS is retrying the tracking record; do not submit again."},202,origin);}
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,charged_amount:Number(reservation.charged_amount),message:String(d.comment||d.response||p.message||"Your request has been accepted and is processing. EIS will check Arewa Smart automatically; do not submit again.")},202,origin);
    }
    if(config.async && !["completed","success","successful","approved","resolved","true"].includes(String(d.status||"").toLowerCase())) {
      const trackingService=["nin_ipe","nin_personalisation"].includes(config.kind);
      const providerRef=trackingService?String(value):String(d.reference||d.trx_ref||p.transaction_ref||"");
      if(!providerRef){await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"The provider accepted the request but did not return a usable tracking reference. EIS has held it for manual reconciliation; do not submit again."},202,origin);}
      const providerTransactionRef=String(d.reference||d.trx_ref||p.transaction_ref||"");
      const patch:any={provider_reference:providerRef,provider_name:"Arewa Smart",last_provider_status:String(d.status||"submitted").slice(0,80),progress_message:String(d.comment||d.response||p.message||"Your request is awaiting final provider confirmation.").slice(0,300),next_provider_check_at:new Date(Date.now()+30000).toISOString(),updated_at:new Date().toISOString()};
      if(providerTransactionRef) patch.provider_transaction_ref=providerTransactionRef;
      const saved=await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",patch).catch(()=>null);
      if(!saved?.ok){await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",request_id:requestId,message:"Your request is awaiting provider confirmation. EIS will retry status tracking; do not submit again."},202,origin);}
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,charged_amount:Number(reservation.charged_amount),message:String(d.comment||d.response||p.message||"Your request is accepted but awaiting final provider confirmation. Do not submit again.")},202,origin);
    }
    let providerPdf:any;
    try { providerPdf=extractProviderPdf(p); }
    catch {
      await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"provider_returned_invalid_pdf"},serviceKey);
      return reply({success:false,refunded:true,status:"failed",error:"Arewa Smart returned an invalid PDF file. Your EIS wallet charge was reversed."},422,origin);
    }
    const hasProviderPdf=Boolean(providerPdf.encoded||providerPdf.remote);
    if(config.slip && !hasProviderPdf) {
      await rpc("wallet_refund_verification",{p_request_id:requestId,p_failure_code:"provider_did_not_return_pdf"},serviceKey);
      return reply({success:false,refunded:true,status:"failed",error:"Arewa Smart did not return a downloadable PDF. Your wallet charge was reversed."},422,origin);
    }
    const reported=p.charge??d.charge;
    const slipActual=reported===undefined||reported===null?providerCost:Number(reported);
    const verifyActual=verificationPayload?Number(verificationPayload.charge??verificationPayload.data?.charge??verificationCost):0;
    const actual=slipActual+verifyActual;
    if(!Number.isFinite(actual)||actual<0||actual>retail){await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);return reply({success:true,pending:true,status:"unknown",message:"Provider charge needs reconciliation. Do not submit again."},202,origin);}
    const ref=String(p.transaction_ref||d.reference||reference||"");
    providerPdf=extractProviderPdf(p);
    const resultData=config.kind==="nin_retrieval"
        ? {
          // NIN Retrieval is fulfilled with an EIS-generated information PDF
          // built from the verified identity response. Preserve the provider
          // envelope and verified identity fields for audit and reconciliation.
          ...p,
          ...d,
          identity_data:d,
          nin:String(d.nin||d.NIN||""),
          request_id:requestId,
          transaction_ref:ref||reference,
          filename:String(p.filename||d.filename||"ArewaSmart-NIN-Retrieval.pdf")
        }
        : config.slip?{
          // Keep the original identity-verification payload when the slip
          // response contains only PDF metadata. saveResultFiles writes one
          // result.json per request, so omitting this merge would overwrite
          // the securely saved identity data with a slip-only response.
          ...(verificationPayload?.data&&typeof verificationPayload.data==="object"
            ? verificationPayload.data
            : {}),
          ...d,
          ...p,
          // Keep the verified identity snapshot under the exact field consumed
          // by both EIS NIN PDF renderers. The slip response may contain only
          // document metadata, so never rely on its data object for identity fields.
          identity_data:verificationPayload?.data&&typeof verificationPayload.data==="object"
            ? verificationPayload.data
            : {},
          verification_data:verificationPayload?.data&&typeof verificationPayload.data==="object"
            ? verificationPayload.data
            : null,
          pdf_base64:providerPdf.encoded,
          file_url:providerPdf.remote,
          filename:String(p.filename||d.filename||"ArewaSmart-identity-slip.pdf"),
          slip_name:String(p.slip_name||d.slip_name||service.name),
          transaction_ref:ref
        }:d;
    let stored:any;
    try {
      if(config.kind==="nin_slip"&&["S701","S702","S703"].includes(String(config.code).toUpperCase())) {
        if(!providerPdf?.encoded) throw new Error("The original provider slip PDF was not returned for secure internal retention.");
        const providerOriginalSnapshot={...resultData};
        delete providerOriginalSnapshot.pdf_base64;
        delete providerOriginalSnapshot.file_url;
        providerOriginalSnapshot.provider_original_pdf_base64=providerPdf.encoded;
        const originalStored=await saveResultFiles(user.id,requestId,providerOriginalSnapshot,token,serviceKey,config.kind);
        if(!originalStored.providerPdfPath) throw new Error("The provider original slip PDF could not be retained privately.");
        // The provider identity endpoint may omit DOB even though its original
        // slip PDF contains it. Recover only an explicitly labelled DOB from
        // that internally retained PDF; never substitute a transaction date.
        const identitySnapshot=resultData.identity_data&&typeof resultData.identity_data==="object"
          ?resultData.identity_data:{};
        const apiDob=findNestedNinSlipDateValue(identitySnapshot,[
          "birthdate","birth_date","birthDate","date_of_birth","dateOfBirth","dob",
          "birth_date_value","date_of_birth_value","dob_value","birthdate_value"
        ]);
        if(!apiDob){
          try{
            const providerDates=await extractDatesFromStoredProviderPdf(originalStored.providerPdfPath,serviceKey);
            const enrichedIdentity=enrichNinSlipIdentityWithPdfDates(identitySnapshot,providerDates);
            resultData.identity_data=enrichedIdentity;
            resultData.verification_data=enrichedIdentity;
            console.info("EIS premium NIN DOB recovery",{
              code:String(config.code).toUpperCase(),
              dob_recovered_from_provider_pdf:Boolean(providerDates.dateOfBirth)
            });
          }catch(error){
            console.warn("EIS premium NIN DOB recovery from provider PDF was unavailable",{
              code:String(config.code).toUpperCase(),
              error_name:error instanceof Error?error.name:"unexpected_error"
            });
          }
        }
        resultData.pdf_base64=await generateEisTemplateNinSlipPdf(resultData,String(config.code),serviceKey,verificationCreatedAt);
        resultData.filename="EIS-NIN-"+String(config.code).toUpperCase()+"-Slip.pdf";
        resultData.slip_generated_by="EIS";
      }
      if(config.kind==="nin_retrieval") {
        resultData.slip_code="NIN-RETRIEVAL";
        resultData.filename="EIS-NIN-Retrieval-Information.pdf";
        resultData.pdf_base64=generateEisNinSlipPdf(resultData);
      }
      stored=await saveResultFiles(user.id,requestId,resultData,token,serviceKey,config.kind);
      // Retrieval is only complete when the original provider PDF has been
      // securely stored as the customer-facing result document.
      if(config.kind==="nin_retrieval"&&!stored.pdfPath) {
        throw new Error("The original Arewa Smart NIN Retrieval PDF was not returned.");
      }
      if(stored.pdfPath){resultData.result_storage_path=stored.pdfPath;resultData.result_filename=stored.filename;resultData.result_mime_type="application/pdf";}
      const safeResult=stripProviderPdfTransport(resultData,providerPdf.remote);
      for(const key of Object.keys(resultData)) delete resultData[key];
      Object.assign(resultData,safeResult);
    }
    catch(error) {
      console.error("EIS verification PDF generation or secure-save failed",{
        request_id:requestId,
        service_type:config.kind,
        service_code:config.code||null,
        error_name:error instanceof Error?error.name:"unexpected_error",
        error_message:error instanceof Error?error.message.slice(0,180):"unknown_error"
      });
      await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
        provider_reference:ref||reference||null,
        provider_name:"Arewa Smart",
        progress_message:"The identity result is confirmed. EIS is preparing and securely saving your EIS-generated PDF."
      }).catch(()=>null);
      await rpc("wallet_mark_verification_unknown",{p_request_id:requestId},serviceKey).catch(()=>null);
      return reply({success:true,pending:true,status:"unknown",request_id:requestId,charged_amount:Number(reservation.charged_amount),message:"Your provider result is ready. EIS is saving it securely; do not submit again."},202,origin);
    }
    // Persist the provider reference before wallet settlement. If settlement
    // fails after a provider debit, admins can still reconcile the original call.
    await rest("wallet_verification_requests?id=eq."+encodeURIComponent(requestId),serviceKey,"PATCH",{
      provider_reference:ref||reference||null,
      provider_transaction_ref:ref||reference||null,
      provider_name:"Arewa Smart",
      last_provider_status:"result_saved_waiting_settlement",
      updated_at:new Date().toISOString()
    }).catch(()=>null);
    const settled=await rpc("wallet_complete_arewasmart_verification",{
      p_request_id:requestId,
      p_provider_reference:ref,
      p_provider_cost:actual,
      p_safe_result:{
        provider:"Arewa Smart",service_name:service.name,service_type:config.kind,
        verification_confirmed:config.kind==="nin_retrieval" ? true : Boolean(verificationPayload),
         result_saved:true,
        slip_generated_by:config.kind==="nin_retrieval"||config.kind==="nin_slip"&&["S701","S702","S703"].includes(String(config.code).toUpperCase())?"EIS":"provider",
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
      charged_amount:Number(reservation.charged_amount),wallet_charged:reservation.wallet_charged!==false,
      provider_result_verified:config.kind==="nin_ipe"&&Boolean(stored.dataPath),
      provider_name:"Arewa Smart",
      result_data_path:stored.dataPath,result_storage_path:stored.pdfPath,result_filename:stored.filename,
      data:resultData
    },200,origin);
  } catch(e) {
    console.error("Arewa Smart identity service error:",e instanceof Error?e.name:"unexpected_error");
    return reply({error:"An unexpected identity service error occurred."},500,origin);
  }
});