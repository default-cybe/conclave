// Apply the saved appearance before first paint. Kept external for the hub's CSP.
// localStorage["conclave.appearance"] = {"theme":"dark"|"light"|"system","logos":"brand"|"mono","density":"comfortable"|"compact","motion":"system"|"reduce"|"full","textSize":"small"|"default"|"large"|"larger"}
(function () {
  var root = document.documentElement;
  try {
    var p = JSON.parse(localStorage.getItem('conclave.appearance') || '{}');
    var t = p.theme || 'system';
    if (t === 'system') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    root.dataset.theme = t;
    if (p.density === 'compact') root.dataset.density = 'compact';
    if (p.motion === 'reduce' || p.motion === 'full') root.dataset.motion = p.motion;
    // Text size: the scales of src/lib/textSize.ts
    var size = p.textSize;
    var scale = size === 'small' ? 0.875 : size === 'large' ? 1.125 : size === 'larger' ? 1.25 : 0;
    if (scale) root.style.setProperty('--text-scale', String(scale));
    // the Next look, only for the sign in the hub granted it to (src/lib/next/prefs.ts grantOf): no grant, no attributes
    var n = JSON.parse(localStorage.getItem('conclave.next') || '{}');
    var c = JSON.parse(localStorage.getItem('conclave.connection') || '{}');
    if (n.grant && n.look === 'next' && c.token) {
      var h = 5381;
      for (var i = 0; i < c.token.length; i++) h = ((h << 5) + h + c.token.charCodeAt(i)) >>> 0;
      if (n.grant === c.baseUrl + '|' + h.toString(36)) {
        root.dataset.look = 'next';
        root.dataset.nextTheme = n.theme || 'dusk'; // core NEXT_DEFAULTS.theme
        if (n.adaptive) root.dataset.nextAdaptive = '';
        // the theme pack's variables as last applied (src/lib/next/theme/runtime.ts cache), so a reload does not flash the default
        var pk = JSON.parse(localStorage.getItem('conclave.next.pack.' + (n.pack || n.theme)) || 'null');
        if (pk && typeof pk.css === 'string') {
          var st = document.createElement('style');
          st.id = 'nx-pack-vars';
          st.textContent = pk.css;
          document.head.appendChild(st);
        }
      }
    }
    var meta = document.querySelector('meta[name="theme-color"]:not([media])');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f9f9fa' : '#141417');
  } catch (e) {
    root.dataset.theme = 'dark';
  }
})();
