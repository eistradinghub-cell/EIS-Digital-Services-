/* EIS Customer Dashboard sidebar interactions — no auth/data mutations */
(() => {
 const body=document.body;
 if(!body.classList.contains("dashboard-page")) return;
 const sidebar=document.getElementById("customer-workspace-sidebar");
 if(!sidebar) return;
 let toggle=document.getElementById("customer-sidebar-toggle");
 let backdrop=document.getElementById("customer-sidebar-backdrop");
 // Recover gracefully if an older cached HTML shell is served during deployment propagation.
 if(!toggle){
  toggle=document.createElement("button");
  toggle.type="button";toggle.id="customer-sidebar-toggle";
  toggle.className="customer-sidebar-toggle";
  toggle.setAttribute("aria-label","Open navigation menu");
  toggle.setAttribute("aria-controls","customer-workspace-sidebar");
  toggle.setAttribute("aria-expanded","false");
  toggle.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
  document.querySelector(".site-header .brand")?.after(toggle);
 }
 if(!backdrop){
  backdrop=document.createElement("div");
  backdrop.id="customer-sidebar-backdrop";
  backdrop.className="customer-sidebar-backdrop";
  backdrop.hidden=true;
  document.body.append(backdrop);
 }
 const setOpen=open=>{
  body.classList.toggle("customer-sidebar-open",open);
  toggle.setAttribute("aria-expanded",String(open));
  toggle.setAttribute("aria-label",open?"Close navigation menu":"Open navigation menu");
  backdrop.hidden=!open;
  if(open){const first=sidebar.querySelector("a,button");first?.focus();}
 };
 toggle.addEventListener("click",()=>setOpen(!body.classList.contains("customer-sidebar-open")));
 backdrop.addEventListener("click",()=>{setOpen(false);toggle.focus();});
 document.addEventListener("keydown",event=>{
  if(event.key==="Escape"&&body.classList.contains("customer-sidebar-open")){setOpen(false);toggle.focus();}
 });
 sidebar.querySelectorAll("[data-sidebar-close]").forEach(link=>link.addEventListener("click",()=>setOpen(false)));
 sidebar.querySelectorAll("[data-sidebar-action]").forEach(button=>{
  button.addEventListener("click",()=>{
   const target=button.dataset.sidebarAction;
   if(target==="wallet-history") document.getElementById("eis-wallet-history-button")?.click();
   if(target==="profile-settings") document.getElementById("open-profile-settings")?.click();
   if(target==="logout") document.getElementById("nav-logout")?.click();
   setOpen(false);
  });
 });
 const links=[...sidebar.querySelectorAll("[data-sidebar-section]")];
 const activate=key=>links.forEach(link=>{
  const active=link.dataset.sidebarSection===key;
  link.classList.toggle("is-active",active);
  if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
 });
 links.forEach(link=>link.addEventListener("click",()=>{
  const key=link.dataset.sidebarSection;
  if(key)activate(key);
 }));
 const sectionMap=[
  ["customer-category-home","services"],["eis-wallet-card","wallet"],
  ["dashboard-overview","overview"],["my-applications","applications"],
  ["payment-history","payments"],["customer-care-banner","support"]
 ];
 if("IntersectionObserver" in window){
  const observer=new IntersectionObserver(entries=>{
   const visible=entries.filter(entry=>entry.isIntersecting).sort((a,b)=>b.intersectionRatio-a.intersectionRatio)[0];
   if(visible){const found=sectionMap.find(([id])=>id===visible.target.id);if(found)activate(found[1]);}
  },{rootMargin:"-18% 0px -65% 0px",threshold:[0,.15,.35]});
  sectionMap.forEach(([id])=>{const element=document.getElementById(id);if(element)observer.observe(element);});
 }
 window.addEventListener("resize",()=>{if(window.innerWidth>1100)setOpen(false);},{passive:true});
})();
