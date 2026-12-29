/* EIS Customer Account Center interactions — delegates account actions to existing dashboard controls */
(() => {
 const body=document.body;
 if(!body.classList.contains("dashboard-page")) return;
 const sidebar=document.getElementById("customer-workspace-sidebar");
 if(!sidebar) return;
 const toggle=document.getElementById("customer-sidebar-toggle");
 const backdrop=document.getElementById("customer-sidebar-backdrop");
 if(!toggle||!backdrop) return;
 const setOpen=open=>{
  body.classList.toggle("customer-sidebar-open",open);
  toggle.setAttribute("aria-expanded",String(open));
  toggle.setAttribute("aria-label",open?"Close account menu":"Open account menu");
  backdrop.hidden=!open;
  if(open) sidebar.querySelector("button,a")?.focus();
 };
 toggle.addEventListener("click",()=>setOpen(!body.classList.contains("customer-sidebar-open")));
 backdrop.addEventListener("click",()=>{setOpen(false);toggle.focus();});
 document.addEventListener("keydown",event=>{
  if(event.key==="Escape"&&body.classList.contains("customer-sidebar-open")){setOpen(false);toggle.focus();}
 });
 sidebar.querySelectorAll("[data-sidebar-close]").forEach(link=>link.addEventListener("click",()=>setOpen(false)));
 sidebar.querySelectorAll("[data-sidebar-action]").forEach(button=>{
  button.addEventListener("click",()=>{
   const action=button.dataset.sidebarAction;
   if(action==="profile-details"||action==="profile-security"){
    document.getElementById("open-profile-settings")?.click();
    const targetId=action==="profile-security"?"profile-current-password":"profile-full-name";
    const target=document.getElementById(targetId);
    if(target) target.focus({preventScroll:false});
   }
   if(action==="logout") document.getElementById("nav-logout")?.click();
   setOpen(false);
  });
 });
 window.addEventListener("resize",()=>{if(window.innerWidth>1100)setOpen(false);},{passive:true});
})();