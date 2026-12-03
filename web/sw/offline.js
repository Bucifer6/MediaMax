/* The offline page's script (served by the service worker when the server can't be reached). It shows the server's
 * name, logo and colours as the web app last saw them (localStorage "mm.offlineBrand", written by
 * web/src/sw/register.ts), polls the server every few seconds and reloads the page as soon as it answers.
 * Text comes in the language the app last used on this device ("vibe.uiLanguage"), else the browser's, else English;
 * the build fills in STRINGS from the app's catalogues (web.offline.* keys, web/sw/plugin.ts). */
(function () {
  var BASE = '%BASE%';
  var STRINGS = /*%STRINGS%*/null || { en: {} };
  var lang = null;
  try { lang = localStorage.getItem('vibe.uiLanguage'); } catch (e) { lang = null; }
  var wanted = [lang].concat(navigator.languages || [navigator.language]);
  for (var w = 0; w < wanted.length && !STRINGS[lang]; w++) lang = String(wanted[w] || '').toLowerCase().split(/[-_]/)[0];
  if (!STRINGS[lang]) lang = 'en';
  var T = STRINGS[lang];
  /** A message, with {placeholders} filled in; the English text written in the page when the build had none. */
  function say(key, vars, fallback) {
    var text = T[key] || (STRINGS.en && STRINGS.en[key]) || fallback;
    for (var v in vars || {}) text = text.split('{' + v + '}').join(String(vars[v]));
    return text;
  }
  document.documentElement.lang = lang;
  var EVERY = 5;
  var brand = null;
  try { brand = JSON.parse(localStorage.getItem('mm.offlineBrand') || 'null'); } catch (e) { brand = null; }
  try { if (localStorage.getItem('mm.tv') === '1') document.documentElement.classList.add('tv'); } catch (e) { /* storage blocked */ }

  var $ = function (id) { return document.getElementById(id); };
  var logo = $('logo');
  var raw = (brand && typeof brand.name === 'string' && brand.name.trim()) || 'Vibe';
  // A server still named "Kinora" or "MediaMax" (former product names) shows as Vibe, like the app.
  var name = raw === 'MediaMax' || raw === 'Kinora' ? 'Vibe' : raw;
  var stock = name === 'Vibe';
  var light = !!(brand && brand.mode === 'light');
  // The message names the server inside the sentence: text before and after {name}, with the name in its own span.
  var parts = say('message', null, '{name} can’t be reached right now. This page reconnects by itself as soon as the server is back.').split('{name}');
  var msg = $('msg');
  msg.textContent = '';
  msg.appendChild(document.createTextNode(parts[0] || ''));
  var nameEl = document.createElement('span');
  nameEl.id = 'name';
  nameEl.textContent = name;
  msg.appendChild(nameEl);
  msg.appendChild(document.createTextNode(parts.slice(1).join(name)));
  document.title = say('title', { name: name }, name + ': server offline');
  document.querySelector('h1').textContent = say('heading', null, 'Server offline — retrying…');
  $('retry').textContent = say('tryNow', null, 'Try now');

  if (brand && brand.colors && window.CSS && CSS.supports) {
    var map = { bg: '--bg', text: '--text', muted: '--muted', accent: '--accent', primary: '--primary', primaryText: '--primary-text' };
    for (var k in map) {
      var v = brand.colors[k];
      if (typeof v === 'string' && CSS.supports('color', v)) document.documentElement.style.setProperty(map[k], v);
    }
  }

  function img(src, alt, onFail) {
    var el = document.createElement('img');
    el.alt = alt;
    el.onerror = onFail || null;
    el.src = src;
    return el;
  }
  function fallbackLogo() {
    logo.textContent = '';
    if (stock) {
      logo.appendChild(img(BASE + 'brand/wordmark-' + (light ? 'light' : 'dark') + '.svg', 'Vibe'));
    } else {
      logo.appendChild(img(BASE + 'brand/mark.svg', ''));
      var t = document.createElement('span');
      t.className = 'name';
      t.textContent = name;
      logo.appendChild(t);
    }
  }
  // The server's own logo comes from the browser's HTTP cache if it is there (branding files are cached as immutable);
  // the service worker never stores it. Without it: the Vibe wordmark, or the mark plus the server's name.
  var logoUrl = null;
  if (brand && typeof brand.logo === 'string') {
    try {
      var u = new URL(brand.logo, location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:') logoUrl = u.href;
    } catch (e) { logoUrl = null; }
  }
  if (logoUrl) {
    logo.textContent = '';
    logo.appendChild(img(logoUrl, name, fallbackLogo));
  } else fallbackLogo();

  var status = $('status');
  status.textContent = say('checking', null, 'Checking…');
  var left = EVERY;
  var busy = false;
  function check() {
    if (busy) return;
    busy = true;
    status.textContent = say('connecting', null, 'Connecting…');
    var done = function (ok) {
      busy = false;
      if (ok) {
        status.textContent = say('backOnline', null, 'Back online. Loading…');
        location.reload();
        return;
      }
      left = EVERY;
      status.textContent = say('retryingIn', { seconds: left }, 'Retrying in ' + left + ' s');
    };
    var timer = setTimeout(function () { done(false); done = function () {}; }, 4000);
    fetch(BASE + 'api/v1/system/info', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { clearTimeout(timer); done(r.ok); })
      .catch(function () { clearTimeout(timer); done(false); });
  }
  setInterval(function () {
    if (busy) return;
    left -= 1;
    if (left <= 0) check();
    else status.textContent = say('retryingIn', { seconds: left }, 'Retrying in ' + left + ' s');
  }, 1000);
  $('retry').addEventListener('click', check);
  window.addEventListener('online', check);
  $('retry').focus();
  check();
})();
