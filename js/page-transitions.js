/* Keep the EIS navigation visually in sync while a destination page loads.
   The shared header then carries across the same-origin document transition. */
(() => {
  document.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) return;

    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;

    let destination;
    try {
      destination = new URL(link.href, window.location.href);
    } catch (_) {
      return;
    }
    if (destination.origin !== window.location.origin) return;

    const page = destination.pathname.split("/").pop().toLowerCase();
    if (!["dashboard.html", "marketplace.html", "admin.html"].includes(page)) return;

    /* The Admin page has a second, legacy toolbar below the shared header.
       Remove that outgoing-page-only toolbar immediately when leaving Admin,
       so it cannot remain visible while Dashboard or Marketplace is loading. */
    if (document.body.classList.contains("admin-page") && page !== "admin.html") {
      const adminToolbar = document.querySelector("body > .admin-topbar");
      if (adminToolbar) {
        adminToolbar.style.setProperty("display", "none", "important");
      }
    }

    const header = document.querySelector("body > .site-header");
    if (!header) return;

    const navLinks = header.querySelectorAll(".nav-links a[href]");
    navLinks.forEach((navLink) => {
      let navDestination;
      try {
        navDestination = new URL(navLink.href, window.location.href);
      } catch (_) {
        return;
      }
      const isCurrentTarget =
        navDestination.origin === destination.origin &&
        navDestination.pathname.replace(/\/$/, "") === destination.pathname.replace(/\/$/, "");
      navLink.classList.toggle("active", isCurrentTarget);
      if (isCurrentTarget) navLink.setAttribute("aria-current", "page");
      else navLink.removeAttribute("aria-current");
    });
  }, true);

  if (!("onpageswap" in window)) return;
  window.addEventListener("pageswap", (event) => {
    if (event.navigationType === "reload") {
      event.viewTransition?.skipTransition();
    }
  });
})();
