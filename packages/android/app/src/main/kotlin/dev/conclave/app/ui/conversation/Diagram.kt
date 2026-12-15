package dev.conclave.app.ui.conversation

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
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
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.isDarkScheme
import dev.conclave.client.logic.DiagramKind
import dev.conclave.client.logic.Diagrams
import dev.conclave.client.logic.FileCardData
import dev.conclave.client.logic.FileCards
import java.io.ByteArrayInputStream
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
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/*
 * Diagrams in chat (client logic/Diagrams.kt, the web's enhanceCode): a closed
 * ```mermaid fence is drawn to SVG by MermaidRenderer, a ```svg fence is its
 * own SVG. Either way the owner only ever sees an image: the SVG as a base64
 * data: <img> in the locked-down inertWebView, as an SVG file card draws
 * (FileCards.svgDocument). An image runs no script and loads nothing, so an
 * SVG fence needs no cleaning even when it holds <script> or foreignObject.
 * A tap opens the full-screen viewer (MediaViewer.kt); Code shows the source.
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
    private const val DRAW_MS = 8_000L
    private const val EVAL_MS = 2_000L

    // labels as SVG text, never HTML, so the output works as an <img>; strict escapes them (DOMPurify);
    // secure: an %%{init}%% line in the fence cannot turn these back (as the web's lib/diagram.ts)
    // no base URL, so the document is data: and shouldInterceptRequest lets only it through.
    // The page holds only the policy; mermaid and API go in with evaluateJavascript.
    private const val PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>diagrams</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src data:">
</head><body></body></html>"""

    private val API = """
var out = {};
function draw(id, src, dark) {
  out[id] = null;
  try {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false },
      suppressErrorRendering: true, theme: dark ? 'dark' : 'neutral',
      fontFamily: 'Roboto, "Noto Sans", system-ui, sans-serif',
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels', 'flowchart', 'themeCSS', 'fontFamily'] });
    // why mermaid refused, in logcat (WebChromeClient passes console errors on): a parse error or a page problem
    mermaid.render('mmd' + id, src).then(function (r) { out[id] = r.svg; }, function (e) { console.error('mermaid: ' + ((e && (e.stack || e.message)) || e)); out[id] = ''; });
  } catch (e) { console.error('mermaid threw: ' + ((e && (e.stack || e.message)) || e)); out[id] = ''; }
  return true;
}
function take(id) { var r = out[id]; if (r === null || r === undefined) return null; delete out[id]; return r; }
"""

    private val lock = Mutex()
    private var view: WebView? = null
    private var loadStart = 0L
    // this page was given the bundle / mermaid is defined in it; both false for a fresh page
    private var injected = false
    private var ready = false
    private var n = 0

    // main thread only; "" is a source mermaid could not draw. shortcut: kept for the app's life, 64 at most
    private val cache = object : LinkedHashMap<Pair<String, Boolean>, String>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Pair<String, Boolean>, String>?) = size > 64
    }

    /** A drawn result: the SVG, or "" when it could not be drawn; null when not drawn yet. */
    fun cached(src: String, dark: Boolean): String? = cache[src to dark]

    /** The SVG of [src], or null when mermaid could not draw it in time or drew something unsafe. */
    suspend fun render(context: Context, src: String, dark: Boolean): String? = withContext(Dispatchers.Main) {
        lock.withLock {
            cache[src to dark]?.let { return@withLock it.ifEmpty { null } }
            val app = context.applicationContext
            val web = try {
                view ?: page(app).also { view = it; loadStart = SystemClock.elapsedRealtime() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "no WebView: $e")
                return@withLock null
            }
            val host = context.activity()?.window?.decorView as? ViewGroup
            attach(web, host)
            try {
                if (!loaded(app, web)) {
                    // still loading: the next diagram waits on the same page until LOAD_MS is spent, then a fresh one
                    if (SystemClock.elapsedRealtime() - loadStart >= LOAD_MS) drop()
                    return@withLock null
                }
                val out = try {
                    withTimeoutOrNull(DRAW_MS) { draw(web, src, dark) }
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
                }
                val svg = out?.takeIf { it.isNotEmpty() && Diagrams.safe(it) }
                if (out != null && svg == null) Log.i(TAG, "mermaid could not draw it (${out.length} chars)")
                // a page that was not ready is not the source's fault: only a real answer is kept
                if (out != null) cache[src to dark] = svg ?: ""
                svg
            } finally {
                (web.parent as? ViewGroup)?.removeView(web)
            }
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

    private suspend fun draw(web: WebView, src: String, dark: Boolean): String {
        val id = ++n
        eval(web, "draw($id, ${JsonPrimitive(src)}, $dark)")
        while (true) {
            val r = eval(web, "take($id)")
            if (r != "null") return (Json.parseToJsonElement(r) as? JsonPrimitive)?.contentOrNull ?: ""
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
    // an ```svg fence with script, handlers or outside references is not drawn ("" = the fallback): Save and Share in the viewer would pass it on
    val first = remember(src, dark, kind) { if (kind == DiagramKind.SVG) Diagrams.imageSvg(src).takeIf { Diagrams.safe(it) } ?: "" else MermaidRenderer.cached(src, dark) }
    // the SVG to show; "" when it could not be drawn; null while it draws
    val svg by produceState(first, src, dark, kind) {
        value = first ?: MermaidRenderer.render(context, src, dark) ?: ""
    }
    var showCode by rememberSaveable(src) { mutableStateOf(false) }
    var viewing by remember { mutableStateOf(false) }
    val s = svg
    when {
        s == null -> code()
        s.isEmpty() -> Column {
            code()
            Text("Could not draw this diagram", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 4.dp))
        }
        else -> Column(Modifier.fillMaxWidth()) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(if (kind == DiagramKind.MERMAID) "mermaid" else "svg", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
                TextButton(onClick = { showCode = !showCode }, modifier = Modifier.semantics { stateDescription = if (showCode) "On" else "Off" }) {
                    Text("Code", style = ConclaveType.meta, color = if (showCode) c.fg else c.fg3)
                }
                CopyIconButton({ src }, label = "Copy code")
            }
            if (showCode) code() else DiagramImage(s, onClick = { viewing = true })
        }
    }
    if (viewing && !s.isNullOrEmpty()) {
        val items = remember(s) {
            val bytes = s.toByteArray()
            listOf(ViewerItem(FileCardData("diagram-${s.hashCode().toUInt()}", "diagram.svg", "image/svg+xml", bytes.size.toLong())) { bytes })
        }
        MediaViewer(items, 0) { viewing = false }
    }
}

/** The SVG at the reply's width, in its own proportions, as an image only. A tap opens it full screen. */
@Composable
private fun DiagramImage(svg: String, onClick: () -> Unit) {
    val page = remember(svg) { FileCards.svgDocument(svg.toByteArray(), "Diagram") }
    val ratio = remember(svg) { (Diagrams.aspect(svg) ?: 1.6f).coerceIn(0.25f, 6f) }
    Box(Modifier.fillMaxWidth().heightIn(max = 520.dp).aspectRatio(ratio).clip(RoundedCornerShape(5.dp))) {
        // a new drawing (the theme changed) is a new view: the factory reads the page once
        key(page) {
            AndroidView(
                factory = { ctx ->
                    // no WebView on this phone: an empty box, Code still shows the source
                    runCatching { inertWebView(ctx).apply { contentDescription = "Diagram"; loadDataWithBaseURL(null, page, "text/html", "utf-8", null) } }
                        .getOrElse { View(ctx) }
                },
                onRelease = { (it as? WebView)?.apply { stopLoading(); destroy() } },
                modifier = Modifier.matchParentSize(),
            )
        }
        // the WebView would take the tap: a clear layer over it opens the viewer, like an SVG file card
        Box(Modifier.matchParentSize().clickable(onClickLabel = "Open full screen", onClick = onClick))
    }
}
