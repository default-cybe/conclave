/*
 * The chat's mermaid renderer (src/lib/mermaidFrame.ts). It runs in a
 * sandboxed iframe with no origin, whose policy allows data: images only and
 * no connections, so a diagram from a reply cannot load or send anything
 * while mermaid lays it out. It answers only its parent; the parent sanitises
 * the SVG before it shows it.
 */
(function () {
  addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var d = e.data || {};
    var reply = function (r) {
      r.id = d.id;
      parent.postMessage(r, '*');
    };
    try {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        // labels as SVG text, never HTML in a foreignObject, so the picture works as an <img>
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        suppressErrorRendering: true,
        theme: d.dark ? 'dark' : 'neutral',
        fontFamily: String(d.font || 'system-ui, sans-serif'),
        // an %%{init}%% line in the fence cannot turn these back (the same list as Android and iPad)
        secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels', 'flowchart', 'themeCSS', 'fontFamily'],
      });
      mermaid.render('m' + Number(d.id), String(d.src)).then(
        function (r) {
          reply({ svg: r.svg });
        },
        function () {
          reply({ error: true });
        },
      );
    } catch (x) {
      reply({ error: true });
    }
  });
  parent.postMessage({ ready: typeof mermaid === 'object' }, '*');
})();
