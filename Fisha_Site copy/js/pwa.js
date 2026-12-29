if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./OneSignalSDKWorker.js").catch((error) => {
      console.error("Service worker registration failed:", error);
    });
  });
}
