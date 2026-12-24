/* Avoid replaying the previous page snapshot when the browser reloads.
   Keep cross-document transitions for normal in-site navigation. */
(() => {
  if (!("onpageswap" in window)) return;

  window.addEventListener("pageswap", (event) => {
    if (event.navigationType === "reload") {
      event.viewTransition?.skipTransition();
    }
  });
})();
