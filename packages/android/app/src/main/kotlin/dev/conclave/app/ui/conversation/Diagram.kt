package dev.conclave.app.ui.conversation

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.BitmapFactory
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.isDarkScheme
import dev.conclave.client.logic.DiagramKind
import dev.conclave.client.logic.Diagrams
import dev.conclave.client.logic.FileCardData
import java.io.ByteArrayInputStream
import java.util.Base64
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/*
 * Diagrams in chat (client logic/Diagrams.kt, the web's enhanceCode): a closed
 * ```mermaid fence is drawn to SVG by MermaidRenderer, a ```svg fence is its
 * own SVG (refused when it holds script, handlers or outside references).
 * Either way the renderer's page turns the SVG into a PNG through an <img> and
 * a canvas, and the owner only ever sees that bitmap: no WebView in the list,
 * and the viewer's Save and Share pass on a PNG, never SVG. A tap opens the
 * full-screen viewer (MediaViewer.kt); Code shows the source.
 */

/**
 * Mermaid in one hidden WebView that is never shown and never takes input:
 * while it draws it sits in the activity's window far off screen (a WebView in
 * no window may never run its page), and it leaves the window after. JavaScript is on for mermaid alone: no bridge, no files, no
 * navigation, and every request is answered 403, so nothing reaches the network. The bundled
 * mermaid.min.js (assets, from the repo's vendor/mermaid) goes in with evaluateJavascript, not as a request.
 * One render at a time, on the main thread; results are kept by source and theme.
 */
internal object MermaidRenderer {
    // a 5.5 MB script parses slowly on an old phone or an emulator: one load gets this long in all,
    // across diagrams, and is not started over when a diagram stops waiting for it
    private const val LOAD_MS = 90_000L
    private const val TAG = "Diagram"
    private const val DRAW_MS = 15_000L
    private const val EVAL_MS = 2_000L
    private const val PNG_URL = "data:image/png;base64,"

    // labels as SVG text, never HTML, so the output works as an <img>; strict escapes them (DOMPurify);
    // secure: an %%{init}%% line in the fence cannot turn these back (as the web's lib/diagram.ts)
    // no base URL, so the document is data: and shouldInterceptRequest lets only it through.
    // The page holds only the policy; mermaid and API go in with evaluateJavascript.
    private const val PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>diagrams</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src data:">
</head><body></body></html>"""

    // a drawing comes back as a PNG: the app shows a bitmap, and Save or Share in the viewer pass on no SVG
    private val API = """
// one draw at a time: only the current one keeps a result, and it stays until the next draw starts,
// so a draw given up on leaves nothing behind and a slow answer to take() loses nothing
var cur = 0, res = null;
function put(id, r) { if (id === cur) res = r; }
// the error's kind only: a parse error's message quotes the reply's text, which must not reach logcat
function fail(id, e) { console.error('mermaid: ' + ((e && e.name) || 'error')); put(id, ''); }
function pic(id, svg) {
  var i = new Image();
  i.onload = function () {
    try {
      var w = i.naturalWidth || 600, h = i.naturalHeight || 400, s = Math.min(2, 1600 / Math.max(w, h)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
      put(id, { svg: svg, png: c.toDataURL('image/png') });
    } catch (e) { fail(id, e); }
  };
  i.onerror = function () { fail(id, { name: 'decode' }); };
  i.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
}
function draw(id, src, dark, isSvg) {
  cur = id; res = null;
  if (isSvg) return pic(id, src), true;
  try {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false },
      suppressErrorRendering: true, theme: dark ? 'dark' : 'neutral',
      fontFamily: 'Roboto, "Noto Sans", system-ui, sans-serif',
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels', 'flowchart', 'themeCSS', 'fontFamily'] });
    // why mermaid refused, in logcat (WebChromeClient passes console errors on): its kind, not its text
    mermaid.render('mmd' + id, src).then(function (r) { pic(id, r.svg); }, function (e) { fail(id, e); });
  } catch (e) { fail(id, e); }
  return true;
}
function take(id) { return id === cur ? res : ''; }
"""

    private val lock = Mutex()
    private var view: WebView? = null
    private var loadStart = 0L
    // this page was given the bundle / mermaid is defined in it; both false for a fresh page
    private var injected = false
    private var ready = false
    private var n = 0

    // main thread only; an empty array is a fence that could not be drawn. Kept for the app's life,
    // least recently used out first once the PNGs pass CACHE_BYTES or 64 entries
    private const val CACHE_BYTES = 8L shl 20
    private val cache = LinkedHashMap<String, ByteArray>(16, 0.75f, true)

    private fun keep(key: String, png: ByteArray) {
        cache[key] = png
        while (cache.size > 1 && (cache.size > 64 || cache.values.sumOf { it.size.toLong() } > CACHE_BYTES)) cache.remove(cache.keys.first())
    }

    private fun key(src: String, dark: Boolean, kind: DiagramKind) = "$kind:$dark:$src"

    /** A drawn result: the PNG, or an empty array when it could not be drawn; null when not drawn yet. */
    fun cached(src: String, dark: Boolean, kind: DiagramKind): ByteArray? = cache[key(src, dark, kind)]

    /** [src] drawn as a PNG, or null when it could not be drawn in time or is unsafe. */
    suspend fun render(context: Context, src: String, dark: Boolean, kind: DiagramKind): ByteArray? = withContext(Dispatchers.Main) {
        lock.withLock {
            val key = key(src, dark, kind)
            cache[key]?.let { return@withLock it.takeIf { b -> b.isNotEmpty() } }
            // an ```svg fence with script, handlers or outside references is not drawn at all
            val svgIn = if (kind == DiagramKind.SVG) Diagrams.imageSvg(src).takeIf { Diagrams.safe(it) } ?: run { keep(key, ByteArray(0)); return@withLock null } else null
            // a stuck page (the first draw on a cold emulator took over 8 s once) gets one more try on a fresh page
            repeat(2) {
                val r = attempt(context, key, src, svgIn, dark)
                if (r !== RETRY) return@withLock r
            }
            null
        }
    }

    private val RETRY = ByteArray(0)

    /** One draw: the PNG, null when it cannot be drawn, or [RETRY] when the page timed out and was dropped. */
    private suspend fun attempt(context: Context, key: String, src: String, svgIn: String?, dark: Boolean): ByteArray? {
            val app = context.applicationContext
            val web = try {
                view ?: page(app).also { view = it; loadStart = SystemClock.elapsedRealtime() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "no WebView: $e")
                return null
            }
            val host = context.activity()?.window?.decorView as? ViewGroup
            attach(web, host)
            try {
                if (!loaded(app, web)) {
                    // still loading: the next diagram waits on the same page until LOAD_MS is spent, then a fresh one
                    if (SystemClock.elapsedRealtime() - loadStart >= LOAD_MS) drop()
                    return null
                }
                val out = try {
                    withTimeoutOrNull(DRAW_MS) { draw(web, svgIn ?: src, dark, svgIn != null) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "draw failed: $e")
                    ""
                }
                // timed out: the page may be stuck, so the next diagram starts a fresh one
                if (out == null) {
                    Log.w(TAG, "draw timed out")
                    drop()
                    return RETRY
                }
                // the answer can be megabytes: read, check and decode it off the main thread
                val png = withContext(Dispatchers.Default) {
                    val drawn = runCatching { Json.parseToJsonElement(out) }.getOrNull() as? JsonObject
                    val svg = drawn?.get("svg")?.jsonPrimitive?.contentOrNull
                    drawn?.get("png")?.jsonPrimitive?.contentOrNull
                        // mermaid's own SVG is checked too, behind its strict mode
                        ?.takeIf { svg != null && Diagrams.safe(svg) && it.startsWith(PNG_URL) }
                        ?.let { runCatching { Base64.getDecoder().decode(it.substring(PNG_URL.length)) }.getOrNull() }
                }
                if (png == null) Log.i(TAG, "could not draw it") else Log.i(TAG, "drawn: ${png.size} bytes")
                // a page that was not ready is not the source's fault: only a real answer is kept
                keep(key, png ?: ByteArray(0))
                return png
            } finally {
                (web.parent as? ViewGroup)?.removeView(web)
            }
    }

    /** Puts mermaid into the page once and waits for it until this load's LOAD_MS is spent; false when it is not ready by then. */
    private suspend fun loaded(app: Context, web: WebView): Boolean {
        if (ready) return true
        var stage = "page"
        var last = ""
        val left = (LOAD_MS - (SystemClock.elapsedRealtime() - loadStart)).coerceAtLeast(1)
        val ok = withTimeoutOrNull(left) {
            // this page is in (its title), not the first about:blank: the bundle goes into this document
            while (eval(web, "document.title").also { last = it } != "\"diagrams\"") delay(100)
            stage = "mermaid"
            if (!injected) {
                Log.i(TAG, "page ready in ${SystemClock.elapsedRealtime() - loadStart} ms")
                val js = withContext(Dispatchers.IO) { app.assets.open("mermaid.min.js").bufferedReader().use { it.readText() } }
                web.evaluateJavascript(js + "\n;" + API + "\n;typeof mermaid") { Log.i(TAG, "mermaid ran in ${SystemClock.elapsedRealtime() - loadStart} ms: $it") }
                injected = true
            }
            while (eval(web, "typeof mermaid === 'object' && typeof draw").also { last = it } != "\"function\"") delay(100)
            ready = true
        } != null
        if (!ok) Log.w(TAG, "mermaid not ready after ${SystemClock.elapsedRealtime() - loadStart} ms, waiting for the $stage (last answer $last)")
        return ok
    }

    /** Into [host] far off screen, at a phone's size so mermaid can measure its text; none: it stays detached. */
    private fun attach(web: WebView, host: ViewGroup?) {
        if (host == null || web.parent === host) return
        (web.parent as? ViewGroup)?.removeView(web)
        web.translationX = -20_000f
        host.addView(web, FrameLayout.LayoutParams(1080, 1920))
    }

    private fun Context.activity(): Activity? = generateSequence(this) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()

    /** The page's answer as JSON text: { svg, png } once drawn, "" when it could not be. */
    private suspend fun draw(web: WebView, src: String, dark: Boolean, isSvg: Boolean): String {
        val id = ++n
        eval(web, "draw($id, ${JsonPrimitive(src)}, $dark, $isSvg)")
        while (true) {
            val r = eval(web, "take($id)")
            if (r != "null") return r
            delay(50)
        }
    }

    // a call sent while the page loads can lose its answer when the new document replaces about:blank:
    // without a limit one lost answer would stall every poll, so it counts as "null" and the poll asks again
    private suspend fun eval(web: WebView, js: String): String = withTimeoutOrNull(EVAL_MS) {
        suspendCancellableCoroutine { k -> web.evaluateJavascript(js) { if (k.isActive) k.resume(it ?: "null") } }
    } ?: "null"

    private fun drop() {
        view?.apply { (parent as? ViewGroup)?.removeView(this); stopLoading(); destroy() }
        view = null
        injected = false
        ready = false
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun page(app: Context): WebView = WebView(app).apply {
        settings.apply {
            javaScriptEnabled = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            domStorageEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
            setGeolocationEnabled(false)
        }
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            // everything 403 but our own document: a 403 on that showed Chromium's "Webpage not available" page
            // in its place (logcat: document.title), so mermaid never got a page to run in
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (request.isForMainFrame && request.url.scheme in setOf("data", "about")) null
                else WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

            override fun onPageFinished(view: WebView, url: String?) {
                Log.i(TAG, "page loaded in ${SystemClock.elapsedRealtime() - loadStart} ms")
            }

            // a crashed or killed page would take the app with it: drop it, the next diagram gets a fresh one
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Log.w(TAG, "page process gone (crash: ${detail.didCrash()})")
                if (view === this@MermaidRenderer.view) drop() else { (view.parent as? ViewGroup)?.removeView(view); view.destroy() }
                return true
            }
        }
        // the page's messages in logcat (tag Diagram), the only way to see why mermaid did not load
        webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.w(TAG, "page ${m.messageLevel()}: ${m.message()} (${m.lineNumber()})")
                return true
            }
        }
        isFocusable = false
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        // a phone-sized page to lay out in while it has no window
        layout(0, 0, 1080, 1920)
        loadDataWithBaseURL(null, PAGE, "text/html", "utf-8", null)
    }
}

/**
 * A closed diagram fence: the drawing, with Code (the source as the normal
 * code block) and Copy above it. While mermaid draws, and when it cannot,
 * the code block shows; a failure adds one quiet line under it.
 */
@Composable
internal fun DiagramBlock(src: String, kind: DiagramKind, code: @Composable () -> Unit) {
    val c = Conclave.colors
    val context = LocalContext.current
    val dark = isDarkScheme()
    val first = remember(src, dark, kind) { MermaidRenderer.cached(src, dark, kind) }
    // the PNG to show; empty when it could not be drawn; null while it draws
    val png by produceState(first, src, dark, kind) {
        value = first ?: MermaidRenderer.render(context, src, dark, kind) ?: ByteArray(0)
    }
    // decoded off the main thread; null until then (the code block shows meanwhile)
    val bitmap by produceState<ImageBitmap?>(null, png) {
        value = png?.takeIf { it.isNotEmpty() }?.let { b -> withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(b, 0, b.size)?.asImageBitmap() } }
    }
    var showCode by rememberSaveable(src) { mutableStateOf(false) }
    var viewing by remember { mutableStateOf(false) }
    var previewing by remember { mutableStateOf(false) }
    val p = png
    val shown = bitmap
    when {
        p == null || (p.isNotEmpty() && shown == null) -> code()
        shown == null -> Column {
            code()
            Text("Could not draw this diagram", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 4.dp))
        }
        else -> Column(Modifier.fillMaxWidth()) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(if (kind == DiagramKind.MERMAID) "mermaid" else "svg", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
                // the drawing is a picture; Preview shows the SVG itself, with its source (PreviewSheet.kt)
                if (kind == DiagramKind.SVG) TextButton(onClick = { previewing = true }) { Text("Preview", style = ConclaveType.meta, color = c.fg3) }
                TextButton(onClick = { showCode = !showCode }, modifier = Modifier.semantics { stateDescription = if (showCode) "On" else "Off" }) {
                    Text("Code", style = ConclaveType.meta, color = if (showCode) c.fg else c.fg3)
                }
                CopyIconButton({ src }, label = "Copy code")
            }
            if (showCode) code() else DiagramImage(shown, onClick = { viewing = true })
        }
    }
    if (viewing && shown != null && p != null) {
        val items = remember(p) {
            listOf(ViewerItem(FileCardData("diagram-${p.contentHashCode().toUInt()}", "diagram.png", "image/png", p.size.toLong())) { p })
        }
        MediaViewer(items, 0) { viewing = false }
    }
    if (previewing) PreviewSheet(src, dev.conclave.client.logic.PreviewLang.SVG, onDismiss = { previewing = false })
}

/** The drawing at the reply's width, no wider than it was drawn (the PNG is at 2x), in its own proportions. A tap opens it full screen. */
@Composable
private fun DiagramImage(bitmap: ImageBitmap, onClick: () -> Unit) {
    val ratio = (bitmap.width.toFloat() / bitmap.height).takeIf { it.isFinite() && it > 0f }?.coerceIn(0.25f, 6f) ?: 1.6f
    Image(
        bitmap = bitmap,
        contentDescription = "Diagram",
        contentScale = ContentScale.Fit,
        modifier = Modifier.widthIn(max = (bitmap.width / 2).dp).fillMaxWidth().heightIn(max = 520.dp).aspectRatio(ratio)
            .clip(RoundedCornerShape(5.dp)).clickable(onClickLabel = "Open full screen", onClick = onClick),
    )
}
