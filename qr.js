"use strict";

(function () {
  var canvas = document.getElementById("code");
  var address = document.getElementById("address");
  var note = document.getElementById("qr-note");
  var download = document.getElementById("download");

  function pageUrl() {
    var params = new URLSearchParams(location.search);
    var given = params.get("url");
    if (given) {
      try {
        var parsed = new URL(given);
        if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
      } catch (_err) {
        /* ignore a bad ?url= and use this site */
      }
    }
    if (location.protocol === "http:" || location.protocol === "https:") {
      return location.origin + "/";
    }
    return "";
  }

  var target = pageUrl();
  address.textContent = target || "Open this page on the deployed site to fill in the address.";

  if (!target) {
    note.textContent = "Add ?url=https://your-app.vercel.app to print a code before this page has a public address.";
    download.hidden = true;
    return;
  }

  if (!window.QRCode || typeof window.QRCode.toCanvas !== "function") {
    note.textContent = "The QR code library didn't load. Run npm run build, then reload.";
    download.hidden = true;
    return;
  }

  window.QRCode.toCanvas(
    canvas,
    target,
    {
      width: 640,
      margin: 2,
      color: { dark: "#1d1a17", light: "#ffffff" },
      errorCorrectionLevel: "M",
    },
    function (err) {
      if (err) {
        note.textContent = "Couldn't draw the QR code.";
        download.hidden = true;
        return;
      }
      // toCanvas writes an inline size that would blow up the phone layout.
      canvas.style.width = "";
      canvas.style.height = "";
      window.__qrReady = true;
    },
  );

  download.addEventListener("click", function () {
    var link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = "talk-to-tuni.png";
    link.click();
  });
})();
