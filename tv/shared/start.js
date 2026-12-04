// Start page logic. A separate file, not an inline <script>: Samsung Tizen's default content security policy
// (script-src 'self') blocks inline scripts, which left the page with no remote control.
(function () {
  var KEY = 'mediamax.server';
  var TRIED = 'mediamax.unverified';
  var vidaa = /VIDAA/i.test(navigator.userAgent) || (/Hisense/i.test(navigator.userAgent) && !/Mobile|Android/i.test(navigator.userAgent));
  var onTizen = typeof tizen !== 'undefined';
  var input = document.getElementById('url');
  var err = document.getElementById('err');
  var go = document.getElementById('go');
  // Remote keys: Tizen only delivers media, channel, colour, number, Info and Guide keys to apps that register them.
  // Registration belongs to the application, so it stays in force after we navigate to the server's web app
  // (web/src/tv/spatial.ts maps these keys to player shortcuts). Back is 10009 (Tizen) / 461 (webOS); webOS sends
  // its remote keys without registration. Keys are registered one at a time: a key a model lacks would fail a batch.
  // Hisense VIDAA needs no registration either; its Back is 8 (Backspace) on most firmware, 461 or 27 on some.
  var KEYS = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind', 'MediaTrackNext', 'MediaTrackPrevious',
    'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info', 'Guide', 'Caption', 'ChannelList',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
  for (var i = 0; i < KEYS.length; i++) { try { tizen.tvinputdevice.registerKey(KEYS[i]); } catch (e) {} }

  function normalise(v) {
    v = (v || '').trim().replace(/\/+$/, '');
    if (!v) return null;
    if (!/^https?:\/\//i.test(v)) v = 'http://' + v;
    try {
      var u = new URL(v);
      // Plain http with no port typed: assume Vibe's default port (an explicit :80 parses to port '' too).
      if (u.protocol === 'http:' && !u.port && !/^https?:\/\/(\[[^\]]*\]|[^\/?#]*):\d+/i.test(v)) u.port = '8484';
      return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
    } catch (e) { return null; }
  }
  function connect(url, quiet) {
    // Only an http(s) address, rebuilt from its parts: a saved or typed value is never used as a URL as it is.
    try {
      var u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('not http');
      url = u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
    } catch (e) { err.textContent = quiet ? '' : 'Type your server address first.'; return; }
    // Hosted over HTTPS (the VIDAA store app) and the server is plain http: the browser blocks the check request as
    // mixed content, so go straight there. Remember the attempt: coming Back to this page then shows the form instead
    // of reconnecting in a loop.
    if (location.protocol === 'https:' && /^http:/i.test(url)) {
      try { localStorage.setItem(KEY, url); sessionStorage.setItem(TRIED, '1'); } catch (e) {}
      window.location.assign(url + '/?tv=1&wrapper=1');
      return;
    }
    err.textContent = quiet ? '' : 'Connecting…';
    var x = new XMLHttpRequest();
    x.open('GET', url + '/api/v1/system/info');
    x.timeout = 8000;
    x.onload = function () {
      if (x.status === 200) {
        // Keep this page in history (assign, not replace) and mark it, so Settings → TV → Switch server in the web app
        // (web/src/tv/wrapperHome.ts, told by wrapper=1) can come back here to the address form.
        try { localStorage.setItem(KEY, url); sessionStorage.setItem(TRIED, '1'); } catch (e) {}
        window.location.assign(url + '/?tv=1&wrapper=1');
      } else err.textContent = 'That address answered, but it is not a Vibe server (HTTP ' + x.status + ').';
    };
    x.onerror = x.ontimeout = function () { err.textContent = 'Could not reach ' + url + '. Check the address and that the TV is on the same network.'; };
    x.send();
  }
  go.onclick = function () {
    var url = normalise(input.value);
    if (!url) { err.textContent = 'Type your server address first.'; input.focus(); return; }
    connect(url);
  };
  input.addEventListener('keydown', function (e) {
    // Tizen: OK (13) on the field must reach it, because that is what opens the on-screen keyboard; the keyboard's
    // Done key (65376) then submits. Elsewhere, Enter in the field submits.
    if (e.keyCode === 65376 || (e.keyCode === 13 && !onTizen)) { e.preventDefault(); go.focus(); go.click(); }
    if (e.keyCode === 40) { e.preventDefault(); go.focus(); }
  });
  go.addEventListener('keydown', function (e) { if (e.keyCode === 38) { e.preventDefault(); input.focus(); } });
  document.addEventListener('keydown', function (e) {
    // VIDAA's Back is Backspace: in the address field it deletes, unless the field is empty.
    var vidaaBack = vidaa && (e.keyCode === 27 || (e.keyCode === 8 && (document.activeElement !== input || !input.value)));
    if (e.keyCode === 10009 || e.keyCode === 461 || vidaaBack) {
      e.preventDefault();
      exit();
    }
  });
  function exit() {
    // Tizen, webOS, then VIDAA (Hisense_Exit is VIDAA's own call; window.close() is reported to do nothing there).
    try { tizen.application.getCurrentApplication().exit(); return; } catch (a) {}
    try { webOS.platformBack(); return; } catch (b) {}
    try { if (typeof Hisense_Exit === 'function') { Hisense_Exit(); return; } } catch (c) {}
    window.close();
  }
  var saved = null, tried = false;
  try { saved = localStorage.getItem(KEY); tried = !!sessionStorage.getItem(TRIED); sessionStorage.removeItem(TRIED); } catch (e) {}
  // ?change=1 (or a failed saved address) shows the form instead of reconnecting.
  if (saved && !tried && !/[?&]change=1/.test(location.search)) { input.value = saved; connect(saved, true); }
  else if (saved) input.value = saved;
  input.focus();
})();
