/* Avoid showing the outgoing page's navigation during full-page navigation
   or refresh. The destination document paints its own current navigation. */
(() => {
  const markPageAsLeaving = () => {
    document.documentElement.classList.add("eis-page-unloading");
  };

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

    const header = document.querySelector("body > .site-header");
    if (header) {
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
    }

    /* The legacy Admin toolbar is nested inside .admin-main-wrapper, not body.
       The leaving-page class hides it regardless of wrapper depth. */
    if (document.body.classList.contains("admin-page") && page !== "admin.html") {
      const adminToolbar = document.querySelector(".admin-main-wrapper .admin-topbar");
      if (adminToolbar) {
        adminToolbar.style.setProperty("visibility", "hidden", "important");
      }
    }

    markPageAsLeaving();
  }, true);

  /* Covers reload, browser back/forward navigation and address-bar navigation. */
  window.addEventListener("pagehide", markPageAsLeaving);

  /* A page restored from the back-forward cache must show its navigation again. */
  window.addEventListener("pageshow", () => {
    document.documentElement.classList.remove("eis-page-unloading");
  });
})();
