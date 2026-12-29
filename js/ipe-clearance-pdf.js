// Canonical IPE Clearance PDF generator shared by verification and history. Provider identity fields are never fabricated.
export async function buildIpeClearancePdf(data,supabaseClient){
  const {jsPDF}=await import("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/+esm");
  const providerData=data?.provider_result&&typeof data.provider_result==="object"?data.provider_result:null;
  if(data?.provider_result_verified!==true||String(data?.provider_name||"").toLowerCase()!=="arewa smart"||!data?.result_data_path||!providerData||!Object.keys(providerData).length){
    throw new Error("EIS has not received a verified IPE result. A document cannot be created from guessed or customer-entered details.");
  }
  // Only the separately stored original provider PDF is eligible for data extraction.
  // result_storage_path may contain a previously generated EIS PDF and is never read here.
  let providerPdfText="";
  const providerPdfPath=String(data?.provider_pdf_storage_path||"").trim();
  if(providerPdfPath){
    try{
      const {data:file,error}=await supabaseClient.storage.from("verification-results").download(providerPdfPath);
      if(!error&&file){
        const pdfjs=await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
        const pdf=await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),useWorkerFetch:false,isEvalSupported:false}).promise;
        const pages=[];
        for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
          const page=await pdf.getPage(pageNo);
          const content=await page.getTextContent();
          pages.push(content.items.map(item=>typeof item.str==="string"?item.str:"").filter(Boolean).join(" "));
        }
        providerPdfText=pages.join("\n");
      }
    }catch(error){console.warn("IPE provider PDF text extraction unavailable; using saved JSON fields.",error?.message||error);}
  }
  const doc=new jsPDF({orientation:"portrait",unit:"mm",format:"a4"});
  const C={
    navy:[18,38,67],navySoft:[31,57,88],teal:[17,132,120],tealDeep:[12,105,97],
    ink:[28,43,57],muted:[103,119,132],line:[220,229,233],paper:[247,250,251],
    white:[255,255,255],green:[25,126,83],greenPale:[232,247,239],
    tealPale:[231,245,243],gold:[190,145,65],goldPale:[250,246,235]
  };
  const W=210,H=297,L=15,R=195,CW=180;
  const layers=[],texts=[];
  const visit=(value,depth=0)=>{
    if(value==null||depth>7)return;
    if(typeof value==="string"){
      const t=value.trim();
      if((t.startsWith("{")&&t.endsWith("}"))||(t.startsWith("[")&&t.endsWith("]"))){
        try{visit(JSON.parse(t),depth+1);return;}catch{}
      }
      if(t)texts.push(t);
      return;
    }
    if(typeof value!=="object")return;
    if(!Array.isArray(value)&&!layers.includes(value))layers.push(value);
    for(const child of Object.values(value))if(child&&typeof child==="object"||typeof child==="string")visit(child,depth+1);
  };
  visit(providerData);
  if(providerPdfText)texts.push(providerPdfText);
  const allText=texts.join("\n");
  const pick=(...keys)=>{
    for(const key of keys){
      const normalized=key.toLowerCase().replace(/[^a-z0-9]/g,"");
      for(const layer of layers){
        for(const [actual,value] of Object.entries(layer)){
          if(actual.toLowerCase().replace(/[^a-z0-9]/g,"")===normalized&&value!==null&&value!==undefined&&typeof value!=="object"&&String(value).trim())return String(value).trim();
        }
      }
    }
    return "";
  };
  const clean=value=>String(value??"").replace(/\s+/g," ").trim();
  const findText=(pattern)=>allText.match(pattern)?.[1]?.trim()||"";
  const fromProviderLabel=(labels,stops)=>{
    if(!providerPdfText)return "";
    const label=labels.join("|"),stop=stops.join("|");
    const re=new RegExp("(?:^|\\b)(?:"+label+")\\s*[:=\\-]?\\s*([\\p{L}][\\p{L} .’'\\-]{0,59}?)(?=\\s+(?:"+stop+")\\s*[:=\\-]?|$)","iu");
    return clean(providerPdfText.match(re)?.[1]||"");
  };
  const first=clean(pick("first_name","firstName","firstname","first","fname","given_name","givenName","given_names","forename","givenname","firstnames","first_name_en","firstname_en","applicant_first_name","applicantFirstName","customer_first_name","customerFirstName")||fromProviderLabel(["FIRST\\s*NAME","GIVEN\\s*NAME"],["MIDDLE\\s*NAME","OTHER\\s*NAME","SURNAME","LAST\\s*NAME","DATE\\s*OF\\s*BIRTH","DOB","GENDER","NIN"]));
  const middle=clean(pick("middle_name","middleName","middlename","middle","mname","other_name","otherNames","othername","othernames","middle_names","middleNameOnNin","applicant_middle_name","applicantMiddleName")||fromProviderLabel(["MIDDLE\\s*NAME","OTHER\\s*NAME"],["SURNAME","LAST\\s*NAME","DATE\\s*OF\\s*BIRTH","DOB","GENDER","NIN"]));
  const last=clean(pick("last_name","lastName","lastname","last","lname","surname","family_name","familyName","familyname","last_name_en","lastname_en","applicant_last_name","applicantLastName","customer_last_name","customerLastName")||fromProviderLabel(["SURNAME","LAST\\s*NAME"],["FIRST\\s*NAME","GIVEN\\s*NAME","MIDDLE\\s*NAME","OTHER\\s*NAME","DATE\\s*OF\\s*BIRTH","DOB","GENDER","NIN"]));
  const fullName=clean(pick("applicant_name","applicantName","customer_name","customerName","customer_full_name","customerFullName","full_name","fullName","fullname","name_on_nin","fullNameOnNin","nin_name","ninName","applicant","name","customer","full_name_on_nin","nameOnNin","applicant_fullname","applicantFullName","customerFullname")||
    findText(/(?:PROVIDER\\s*UPDATE\\s*[:=\\-]\\s*)?(?:FULL\\s*NAME|APPLICANT\\s*NAME|CUSTOMER\\s*NAME|NAME\\s*ON\\s*NIN|(?<![A-Z])NAME(?![A-Z]))\\s*(?:IS\\s*)?[:=\\-]\\s*([^|,;\\n]+)/i));
  const parseFullName=value=>{
    const parts=clean(value).split(" ").filter(Boolean);
    if(parts.length>=3)return {first:parts[0],middle:parts.slice(1,-1).join(" "),last:parts[parts.length-1]};
    if(parts.length===2)return {first:parts[0],middle:"",last:parts[1]};
    if(parts.length===1)return {first:parts[0],middle:"",last:""};
    return {first:"",middle:"",last:""};
  };
  const parsed=parseFullName(fullName);
  const nameFirst=first||parsed.first;
  const nameMiddle=middle||parsed.middle;
  const nameLast=last||parsed.last;
  const rawNin=pick("nin","nin_number","ninNumber","nin_no","ninNo","nin_value","ninValue","identity_number","identityNumber","national_identity_number","nationalIdentificationNumber","nationalId","ninNumberValue","national_id_number","nin_number_value")||
    findText(/(?:\bNIN\b|NIN\s*(?:NUMBER|NO)|NATIONAL\s*IDENTITY\s*NUMBER)\s*[:=\-]\s*([0-9\s-]{11,20})/i);
  const nin=String(rawNin||"").replace(/\D/g,"");
  const dob=clean(pick("date_of_birth","dateOfBirth","dob","birth_date","birthDate","birthdate","dateOfBirthFormatted","date_of_birth_formatted","dob_formatted","dobFormatted","birthdate_value","applicant_dob","applicantDob","date_of_birth_value"))||
    clean(findText(/(?:DATE\s*OF\s*BIRTH|\bDOB\b|BIRTH\s*DATE)\s*[:=\-]\s*([^|,;\n]+)/i));
  const tracking=clean(pick("tracking_id","trackingId","trackingID","tracking_number","trackingNumber","tracking_no","trackingNo","tracking","enrolment_tracking_id","enrollment_tracking_id","enrolmentTrackingId","enrollmentTrackingId","enrolmentTrackingNumber","enrollmentTrackingNumber","trackingIdNumber","tracking_code","trackingCode"))||
    clean(findText(/(?:TRACKING\s*(?:ID|NUMBER|NO)|ENROLMENT\s*TRACKING\s*ID)\s*[:=\-]\s*([^|,;\n]+)/i));
  const rawRef=String(data?.request_id||"").trim();
  const requestRef=rawRef?(/^[0-9a-f-]{30,}$/i.test(rawRef)?"EIS-"+rawRef.replace(/-/g,"").slice(0,12).toUpperCase():rawRef):"—";
  const rawDate=String(data?.completed_at||"").trim();
  const parsedDate=rawDate?new Date(rawDate):null;
  const completed=parsedDate&&!Number.isNaN(parsedDate.getTime())?parsedDate.toLocaleString("en-NG",{day:"2-digit",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:true}).replace(/\b(am|pm)\b/i,part=>part.toUpperCase()):"Not recorded";
  const providerStatus=clean(pick("status")).toLowerCase();
  const rawUpdate=clean(pick("comment","response","message","provider_update","status_message","description"))||(providerStatus?"EIS service status: "+providerStatus:"");
  const providerUpdate=rawUpdate.replace(/arewa\s*smart|arewasmart|arewa/gi,"EIS Digital Services").replace(/\bproviders?\b/gi,"EIS service").replace(/\bupstream\b/gi,"service");
  const finalProviderStatuses=["completed","successful","approved","resolved"];
  if(!tracking){
    throw new Error("EIS has not received the enrolment tracking ID in the verified result. The customer-entered value will not be substituted.");
  }
  if(!finalProviderStatuses.includes(providerStatus)){
    throw new Error("EIS has not confirmed a completed status for this IPE request.");
  }
  if(!providerUpdate){
    throw new Error("EIS has not received a verification update for this IPE request.");
  }
  let logoData="";
  try{
    const response=await fetch("https://mbihyrbfeatcynspzune.supabase.co/storage/v1/object/public/site-assets/site-settings/logo/1796282335045-ffbc5af4-20d3-4557-9c03-cb40cd9d59bb.png",{mode:"cors",cache:"force-cache"});
    if(response.ok){
      const blob=await response.blob();
      logoData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
    }
  }catch(error){console.warn("EIS logo could not be loaded into the PDF:",error?.message||error);}
  const text=(value,x,y,size=9,color=C.ink,font="normal",align="left")=>{
    doc.setFont("helvetica",font);doc.setFontSize(size);doc.setTextColor(...color);doc.text(String(value),x,y,{align});
  };
  const card=(x,y,w,h,fill=C.white,stroke=C.line)=>{
    doc.setFillColor(...fill);doc.setDrawColor(...stroke);doc.setLineWidth(.22);doc.roundedRect(x,y,w,h,2.2,2.2,"FD");
  };
  const header=()=>{
    // Compact, balanced brand header with a smaller logo and refined spacing.
    const headerTop=5;
    const headerHeight=28;
    doc.setFillColor(...C.white);doc.rect(0,0,W,headerTop,"F");
    doc.setFillColor(...C.navy);doc.rect(0,headerTop,W,headerHeight,"F");
    doc.setFillColor(...C.teal);doc.rect(0,headerTop+headerHeight,W,1.2,"F");
    if(logoData){try{doc.addImage(logoData,"PNG",L+1,headerTop+6,16,16,undefined,"FAST");}catch{}}
    text("EIS DIGITAL SERVICES",36,headerTop+13.5,11.8,C.white,"bold");
    text("IDENTITY SERVICES",36,headerTop+20.5,6.5,[203,219,229],"normal");
    doc.setDrawColor(104,142,157);doc.setLineWidth(.25);
    doc.roundedRect(151,headerTop+5.5,44,9,1.8,1.8,"S");
    text("CUSTOMER COPY",173,headerTop+11.5,5.8,C.white,"bold","center");
    text("IPE CLEARANCE",R,headerTop+24,6.6,[210,228,231],"bold","right");
  };
  const section=(label,y)=>{
    text(label,L,y,7.3,C.navy,"bold");
    doc.setDrawColor(...C.line);doc.setLineWidth(.35);doc.line(L,y+2.7,R,y+2.7);
  };
  const fieldCard=(label,value,x,y,w,h,opts={})=>{
    card(x,y,w,h,opts.fill||C.white,opts.stroke||[215,225,230]);
    if(opts.accent){doc.setFillColor(...opts.accent);doc.roundedRect(x,y,1.1,h,.5,.5,"F");}
    text(label.toUpperCase(),x+4,y+5.7,6.8,C.muted,"bold");
    const val=String(value||"Not available");
    const lines=doc.splitTextToSize(val,w-9);
    doc.setFont("helvetica",opts.bold===false?"normal":"bold");doc.setFontSize(opts.size||11);doc.setTextColor(...(opts.color||C.ink));
    doc.text(lines.slice(0,1),x+4,y+12.4);
  };
  header();
  text("IPE Clearance",L,44,18,C.navy,"bold");
  text("Identity clearance record",L,52,8,C.muted,"normal");
  // Premium completion badge with a clear, prominent status label.
  card(140,44,55,14,C.greenPale,[190,224,207]);
  doc.setFillColor(...C.teal);doc.roundedRect(140,44,1.2,14,.5,.5,"F");
  doc.setFillColor(...C.green);doc.circle(148,51,2.6,"F");
  doc.setDrawColor(...C.white);doc.setLineWidth(.8);
  doc.line(146.5,51,147.5,52);doc.line(147.5,52,149.6,49.6);
  text("COMPLETED",153,50.8,11.5,C.green,"bold");
  text("SUCCESSFULLY PROCESSED",153,55.2,6.5,C.tealDeep,"bold");
  let contentY=75;
  const nameParts=[
    ["First name",nameFirst],
    ["Middle name",nameMiddle],
    ["Last name",nameLast]
  ].filter(([,value])=>Boolean(clean(value)));
  if(nameParts.length){
    section("VERIFIED APPLICANT DETAILS",contentY);
    const nameGap=3,nameW=(CW-nameGap*(nameParts.length-1))/nameParts.length;
    nameParts.forEach(([label,value],index)=>{
      fieldCard(label,value,L+index*(nameW+nameGap),contentY+5,nameW,22,{fill:C.paper,accent:C.teal,size:11.5});
    });
    contentY+=31;
  }
  section("VERIFICATION UPDATE",contentY);
  const updateLines=doc.splitTextToSize(providerUpdate,CW).slice(0,4);
  doc.setFont("helvetica","normal");
  doc.setFontSize(8.6);
  doc.setTextColor(...C.ink);
  doc.text(updateLines,L,contentY+9,{lineHeightFactor:1.35});
  contentY+=13+(updateLines.length*4.1);
  doc.setDrawColor(...C.teal);
  doc.setLineWidth(.7);
  doc.line(L,contentY-1,R,contentY-1);
  contentY+=5;
  if(nin){
    section("NATIONAL IDENTIFICATION NUMBER",contentY);
    card(L,contentY+5,CW,28,C.tealPale,[190,225,220]);
    text("NIN",L+7,contentY+12.5,7.5,C.tealDeep,"bold");
    text(nin,L+7,contentY+25.5,22,C.navy,"bold");
    const digits=nin.split("");
    const digitW=8.2,startX=R-7-digits.length*digitW;
    digits.forEach((digit,index)=>{
      doc.setFillColor(...C.white);doc.setDrawColor(210,231,228);
      doc.roundedRect(startX+index*digitW,contentY+10,6.8,8,1,1,"FD");
      text(digit,startX+index*digitW+3.4,contentY+15.8,7.5,C.navy,"bold","center");
    });
    contentY+=37;
  }
  section("CLEARANCE SUMMARY",contentY);
  const gap=4,half=(CW-gap)/2,summaryY=contentY+5;
  // These are EIS-issued record metadata, not provider identity fields.
  // Keep them visible while the four identity fields above/below remain provider-only.
  fieldCard("EIS service","NIN IPE Clearance",L,summaryY,half,22,{fill:C.paper,size:11.5});
  fieldCard("EIS completion date",completed,L+half+gap,summaryY,half,22,{fill:C.paper,size:10});
  contentY+=31;
  const extraDetails=[["Date of birth",dob],["Enrolment tracking ID",tracking]].filter(([,value])=>Boolean(clean(value)));
  if(extraDetails.length){
    section("SERVICE DETAILS",contentY);
    const detailGap=4,detailW=(CW-detailGap*(extraDetails.length-1))/extraDetails.length;
    extraDetails.forEach(([label,value],index)=>{
      fieldCard(label,value,L+index*(detailW+detailGap),contentY+5,detailW,22,{fill:C.white,accent:C.gold,size:10.5});
    });
    contentY+=31;
  }
  if(!nameParts.length){
    text("Applicant name fields were not included in the verified IPE completion details. EIS has not guessed or generated a name.",L,contentY+2,8,C.muted,"normal");
  }
  // Keep the original A4 page height and the original footer position limit.
  const footerY=Math.min(263,Math.max(125,contentY+12));
  text("EIS REFERENCE  "+requestRef,L,footerY,7,C.muted,"bold");
  doc.setDrawColor(...C.line);doc.setLineWidth(.4);doc.line(L,footerY+7,R,footerY+7);
  text("EIS Digital Services  •  Customer clearance record",L,footerY+16,7,C.muted,"normal");
  text("EIS-GENERATED RECORD — NOT AN OFFICIAL NIMC DOCUMENT",W/2,footerY+25,6.4,C.muted,"bold","center");
  return doc.output("blob");
}
