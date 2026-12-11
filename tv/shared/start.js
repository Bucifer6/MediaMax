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
  if (onTizen && tizen.tvinputdevice) {
    for (var i = 0; i < KEYS.length; i++) { try { tizen.tvinputdevice.registerKey(KEYS[i]); } catch (e) {} }
  }

  // A home-network address, as in the phone app (isLocalHost) plus .home: a private, loopback, link-local or Tailscale
  // IP, a one-word name, or a .local/.lan/.home/.internal/.home.arpa/.localdomain/.localhost/.ts.net name. Only these
  // are tried over plain http without http:// being typed, and get Vibe's default port when none is.
  function isLocal(host) {
    host = host.toLowerCase().replace(/^\[|\]$/g, '');
    var v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
    if (v4) {
      var a = +v4[1], b = +v4[2];
      return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
    }
    if (host.indexOf(':') >= 0) return host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
    return host.indexOf('.') < 0 || /\.(local|lan|home|internal|home\.arpa|localdomain|localhost|ts\.net)$/.test(host);
  }
  function clean(u) { return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')); }
  // The addresses to try, in order, for what was typed:
  //   http(s)://… as typed (plain http to a home-network address with no port gets :8484);
  //   no scheme, a server on the internet → https only, on the port typed if any (:80 and :443 mean https's own
  //     port): never plain http unless typed,
  //     because a sign-in sent over it can be read on the way (security fix, 2026-12-11);
  //   no scheme, home-network address → http with :8484; with a port typed, http then https (https first for :443).
  function candidates(v) {
    v = (v || '').trim().replace(/\/+$/, '');
    if (!v) return null;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !/^https?:\/\//i.test(v)) return null;
    var schemed = /^https?:\/\//i.test(v);
    var u;
    try { u = new URL(schemed ? v : 'http://' + v); } catch (e) { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    // URL drops a default port (:80 / :443), so read whether one was typed from the text itself.
    var typedPort = /^(https?:\/\/)?(\[[^\]]*\]|[^\/?#\[:]*):\d+/i.test(v);
    var local = isLocal(u.hostname);
    function variant(protocol, port) { var w = new URL(u.href); w.protocol = protocol; if (port !== undefined) w.port = port; return clean(w); }
    if (schemed) return [u.protocol === 'http:' && !typedPort && local ? variant('http:', '8484') : clean(u)];
    if (!local) return [variant('https:')];
    if (typedPort) return u.port === '443' ? [variant('https:', ''), clean(u)] : [clean(u), variant('https:')];
    return [variant('http:', '8484')];
  }
  var connectSeq = 0;
  var activeXhr = null;
  function connect(urls, quiet) {
    var seq = ++connectSeq;
    if (activeXhr) { try { activeXhr.abort(); } catch (e) {} activeXhr = null; }
    // Only http(s) addresses, rebuilt from their parts: a saved or typed value is never used as a URL as it is.
    var list = [];
    for (var i = 0; i < urls.length; i++) {
      try { var u = new URL(urls[i]); if (u.protocol === 'http:' || u.protocol === 'https:') list.push(clean(u)); } catch (e) {}
    }
    if (!list.length) { err.textContent = quiet ? '' : 'Type your server address first.'; input.focus(); return; }
    function open(url) {
      // Keep this page in history (assign, not replace) and mark it, so Settings → TV → Switch server in the web app
      // (web/src/tv/wrapperHome.ts, told by wrapper=1) can come back here to the address form. The mark also makes
      // coming Back here show the form instead of reconnecting in a loop.
      try { localStorage.setItem(KEY, url); sessionStorage.setItem(TRIED, '1'); } catch (e) {}
      window.location.assign(url + '/?tv=1&wrapper=1');
    }
    var notVibe = '';
    function next(n) {
      if (seq !== connectSeq) return;
      if (n >= list.length) {
        activeXhr = null;
        var onlyHttps = list.every(function (l) { return /^https:/i.test(l); });
        err.textContent = notVibe || ('Could not reach ' + list.join(' or ') + '. Check the address' +
          (onlyHttps ? ' and that the server answers over https://. For a server on your home network, type http:// in front of its address.' : ' and that the TV is on the same network.'));
        input.focus();
        return;
      }
      var url = list[n];
      // Hosted over HTTPS (the VIDAA store app) and the server is plain http: the browser blocks the check request as
      // mixed content, so go straight there.
      if (location.protocol === 'https:' && /^http:/i.test(url)) { open(url); return; }
      err.textContent = 'Connecting to ' + url + '…';
      var x = new XMLHttpRequest();
      activeXhr = x;
      x.open('GET', url + '/api/v1/system/info');
      x.timeout = 4000;
      x.onload = function () {
        if (seq !== connectSeq) return;
        if (x.status === 200) {
          try {
            var info = JSON.parse(x.responseText);
            if (info && typeof info === 'object' && typeof info.version === 'string') { open(url); return; }
          } catch (e) {}
          notVibe = notVibe || (url + ' answered, but it is not a Vibe server.');
          next(n + 1);
        } else {
          notVibe = notVibe || (url + ' answered, but it is not a Vibe server (HTTP ' + x.status + ').');
          next(n + 1);
        }
      };
      x.onerror = x.ontimeout = function () { if (seq === connectSeq) next(n + 1); };
      x.send();
    }
    next(0);
  }
  go.onclick = function () {
    var urls = candidates(input.value);
    if (!urls) { err.textContent = 'Type your server address first.'; input.focus(); return; }
    connect(urls);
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
    // Tizen, webOS (PalmSystem is always present; webOS needs webOSTV.js), then VIDAA.
    try { tizen.application.getCurrentApplication().exit(); return; } catch (a) {}
    try { if (typeof PalmSystem !== 'undefined' && PalmSystem.platformBack) { PalmSystem.platformBack(); return; } } catch (b) {}
    try { webOS.platformBack(); return; } catch (c) {}
    try { if (typeof Hisense_Exit === 'function') { Hisense_Exit(); return; } } catch (d) {}
    window.close();
  }
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) { err.textContent = ''; input.focus(); }
  });
  var saved = null, tried = false;
  try { saved = localStorage.getItem(KEY); tried = !!sessionStorage.getItem(TRIED); sessionStorage.removeItem(TRIED); } catch (e) {}
  // ?change=1 (or a failed saved address) shows the form instead of reconnecting (skip input.focus() while auto-connecting so TVs don't flash the OSK).
  if (saved && !tried && !/[?&]change=1/.test(location.search)) { input.value = saved; connect([saved], true); }
  else {
    if (saved) input.value = saved;
    input.focus();
  }
})();
