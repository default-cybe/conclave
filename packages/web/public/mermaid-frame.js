/*
 * The chat's mermaid renderer (src/lib/mermaidFrame.ts). It runs in a
 * sandboxed iframe with no origin, whose policy allows data: images only and
 * no connections, so a diagram from a reply cannot load or send anything
 * while mermaid lays it out. It answers only its parent; the parent sanitises
 * the SVG before it shows it.
 */
(function () {
  // WebKitGTK measures SVG text as 0x0 when a family (often the generic sans-serif) resolves to a
  // font it cannot draw; mermaid always measures sans-serif and then throws "svg element not in
  // render tree", so the reply says "Could not draw this diagram". Chromium falls back on its own.
  var FALLBACKS = ['DejaVu Sans', 'Noto Sans', 'Liberation Sans', 'Cantarell', 'Arial', 'Helvetica', 'Ubuntu', 'serif', 'monospace'];
  var bbox = SVGGraphicsElement.prototype.getBBox;
  var drawable = {};
  var named;
  function textWidth(family) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    var text = document.createElementNS(ns, 'text');
    text.setAttribute('font-family', family);
    text.textContent = 'Hg';
    svg.appendChild(text);
    document.body.appendChild(svg);
    var w = bbox.call(text).width;
    svg.remove();
    return w;
  }
  /** The first fallback family that draws, or '' when none does. */
  function namedFont() {
    if (named === undefined) {
      named = '';
      for (var i = 0; i < FALLBACKS.length && !named; i++) if (textWidth(FALLBACKS[i]) > 0) named = FALLBACKS[i];
    }
    return named;
  }
  /** [stack], with a family that draws in front of it when it does not draw. */
  function fontThatDraws(stack) {
    if (!drawable[stack]) drawable[stack] = textWidth(stack) > 0 || !namedFont() ? stack : namedFont() + ', ' + stack;
    return drawable[stack];
  }
  // text that measures 0x0 is measured again in a family that draws
  SVGGraphicsElement.prototype.getBBox = function () {
    var r = bbox.apply(this, arguments);
    if (r.width || r.height || !this.textContent || !namedFont()) return r;
    var old = this.style.fontFamily;
    this.style.fontFamily = namedFont();
    r = bbox.apply(this, arguments);
    this.style.fontFamily = old;
    return r;
  };
  addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var d = e.data || {};
    var reply = function (r) {
      r.id = d.id;
      parent.postMessage(r, '*');
    };
    // a code, never the message: mermaid's parse errors quote the fence, which is chat text
    var fail = function (x) {
      var msg = String((x && x.message) || x);
      reply({ error: (x && x.hash) || /^(Parse|Lexical) error|Parsing failed|No diagram type detected|Syntax error/i.test(msg) ? 'parse' : 'layout' });
    };
    try {
      var font = fontThatDraws(String(d.font || 'system-ui, sans-serif'));
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        // labels as SVG text, never HTML in a foreignObject, so the picture works as an <img>
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        suppressErrorRendering: true,
        theme: d.dark ? 'dark' : 'neutral',
        fontFamily: font,
        // sequence diagrams have their own fonts ("Open Sans" by default)
        sequence: { actorFontFamily: font, noteFontFamily: font, messageFontFamily: font },
        // an %%{init}%% line in the fence cannot turn these back (the same list as Android and iPad)
        secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels', 'flowchart', 'themeCSS', 'fontFamily'],
      });
      mermaid.render('m' + Number(d.id), String(d.src)).then(
        function (r) {
          reply({ svg: r.svg });
        },
        fail,
      );
    } catch (x) {
      fail(x);
    }
  });
  parent.postMessage({ ready: typeof mermaid === 'object' }, '*');
})();
