package dev.conclave.app.ui.conversation

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.view.View
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.TextButton
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.client.logic.LinkOut
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.MarkdownText
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.CodePreview
import dev.conclave.client.logic.FileCards
import dev.conclave.client.logic.Media
import dev.conclave.client.logic.PreviewLang
import java.io.ByteArrayInputStream

/*
 * Html, svg and markdown, previewed (web next/panel/ArtifactView.tsx, iOS
 * PreviewSheet.swift): Preview or Source, Allow scripts for html (off each
 * time it opens), Copy. Html and svg render in SandboxPage; markdown with
 * the app's Markdown, never in a WebView.
 */

private val WORD = mapOf(PreviewLang.HTML to "HTML", PreviewLang.SVG to "SVG", PreviewLang.MARKDOWN to "Markdown")

/** A reply block's preview, full screen over the chat: the bar (back, title, Copy) over [PreviewBody]. */
@Composable
internal fun PreviewSheet(code: String, lang: PreviewLang, onDismiss: () -> Unit, title: String? = null) {
    val c = Conclave.colors
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(color = c.bg, modifier = Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
                Row(Modifier.fillMaxWidth().padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onDismiss) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Close preview", tint = c.fg2) }
                    Text(title ?: "${WORD[lang]} preview", style = ConclaveType.title, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    CopyIconButton({ code }, label = "Copy source")
                }
                PreviewBody(code, lang)
            }
        }
    }
}

/**
 * Preview or Source, and for html the Allow scripts switch, over the page.
 * A new [code] starts at Preview with scripts off. Past CodePreview.RENDER_MAX,
 * or empty, or [partial] (the start of a file), only the source shows. [rest]
 * says where the whole text is when the source view shows only its start.
 */
@Composable
internal fun PreviewBody(code: String, lang: PreviewLang, modifier: Modifier = Modifier, partial: Boolean = false, rest: String = "Copy takes all of it.") {
    val c = Conclave.colors
    val big = partial || code.length > CodePreview.RENDER_MAX
    val empty = code.isBlank()
    var source by remember(code) { mutableStateOf(big || empty) }
    var scripts by remember(code) { mutableStateOf(false) }
    var confirm by remember(code) { mutableStateOf<String?>(null) }
    val inline = remember(code, lang) { lang == PreviewLang.HTML && !big && hasInlineScript(code) }
    val ctx = LocalContext.current
    Column(modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            SingleChoiceSegmentedButtonRow {
                SegmentedButton(selected = !source, enabled = !big && !empty, onClick = { source = false }, shape = SegmentedButtonDefaults.itemShape(0, 2)) { Text("Preview") }
                SegmentedButton(selected = source, onClick = { source = true }, shape = SegmentedButtonDefaults.itemShape(1, 2)) { Text("Source") }
            }
            Spacer(Modifier.weight(1f))
            if (lang == PreviewLang.HTML) {
                // the words and the switch are one control: a tap on either flips it
                Row(Modifier.toggleable(scripts, enabled = !source, role = Role.Switch) { scripts = it }.padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Allow scripts", style = ConclaveType.meta, color = c.fg3)
                    Spacer(Modifier.width(8.dp))
                    Switch(checked = scripts, onCheckedChange = null, enabled = !source)
                }
            }
        }
        val note = when {
            big -> "Too large to preview. The source is below."
            empty -> "Nothing to preview."
            scripts && !source -> "Scripts run in a sandbox with no network and no access to Conclave."
            // a page drawn by its scripts (an empty #app) is blank with them off; the switch above is the way on
            inline && !source -> "This page uses scripts, which are off, so it may look blank. Turn on Allow scripts to run them in the sandbox."
            else -> null
        }
        note?.let { Text(it, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
        HorizontalDivider(thickness = 1.dp, color = c.rule)
        when {
            source -> SourceView(code, lang, partial, rest)
            lang == PreviewLang.MARKDOWN -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) { MarkdownText(code) }
            // a new page for each setting: JavaScript is fixed when the WebView is made
            else -> key(scripts) {
                // two million characters are prepared off the main thread
                val doc by produceState<String?>(null, code, lang, scripts) { value = withContext(Dispatchers.Default) { CodePreview.document(code, lang, scripts) } }
                doc?.let { SandboxPage(it, scripts, Modifier.fillMaxSize().background(Color.White)) { url -> confirm = url } }
                    ?: Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            }
        }
    }
    confirm?.let { url ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text("Open this link?") },
            text = { Text("A script on the page asks to open:\n$url", style = CodeStyle) },
            confirmButton = { TextButton(onClick = { confirm = null; openLink(ctx, url) }) { Text("Open") } },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("Cancel") } },
        )
    }
}

/** A script with a body and no src (web render.ts pageScripts): those run once scripts are on. Linear: indexOf only. */
internal fun hasInlineScript(code: String): Boolean {
    var i = code.indexOf("<script", ignoreCase = true)
    while (i >= 0) {
        val gt = code.indexOf('>', i)
        if (gt < 0) return false
        val attrs = code.substring(i + 7, gt)
        // <scripts>, <script-x>: not a script tag
        if (attrs.isNotEmpty() && !attrs[0].isWhitespace() && attrs[0] != '/') {
            i = code.indexOf("<script", gt + 1, ignoreCase = true)
            continue
        }
        val end = code.indexOf("</script", gt + 1, ignoreCase = true).let { if (it < 0) code.length else it }
        val type = SCRIPT_TYPE.find(attrs)?.groupValues?.get(1)?.lowercase()
        // json, templates and import maps never run
        val js = type.isNullOrEmpty() || JS_TYPE.matches(type)
        if (js && !SCRIPT_SRC.containsMatchIn(attrs) && code.substring(gt + 1, end).isNotBlank()) return true
        i = code.indexOf("<script", end, ignoreCase = true)
    }
    return false
}

private val SCRIPT_TYPE = Regex("""(?:^|\s)type\s*=\s*["']?([^"'\s>]*)""", RegexOption.IGNORE_CASE)
private val SCRIPT_SRC = Regex("""(?:^|\s)src\s*=""", RegexOption.IGNORE_CASE)
private val JS_TYPE = Regex("module|(text|application)/(java|ecma)script")

private fun openLink(ctx: Context, url: String) {
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)) }
}

/** The source in the app's CodeBox; the first Media.TEXT_MAX of a bigger one ([rest] says where the whole is). */
@Composable
private fun SourceView(code: String, lang: PreviewLang, partial: Boolean, rest: String) {
    val c = Conclave.colors
    val (wrap, setWrap) = rememberWrap(if (lang == PreviewLang.MARKDOWN) "md" else lang.name.lowercase())
    val max = Media.TEXT_MAX.toInt()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (code.length > max || partial) Text("Only the first ${FileCards.sizeWords(Media.TEXT_MAX)} shows. $rest", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
            else Spacer(Modifier.weight(1f))
            WrapIconButton(wrap, setWrap)
        }
        CodeBox(if (code.length > max) code.take(max) else code, wrap = wrap)
    }
}

/**
 * The page in a locked-down WebView (as inertWebView, with JavaScript only
 * when [scripts]): no file or content access, no DOM storage, no cookies,
 * no new windows, no JavaScript bridge, and nothing but the page and its
 * data: parts loads. The page has no base URL, so its origin is not the
 * hub's and the hub's token is never in reach. Every navigation is refused;
 * a link the owner taps to a web address opens in the browser, and with
 * scripts on goes to [onConfirm] first (CodePreview.linkAction).
 */
@Composable
internal fun SandboxPage(doc: String, scripts: Boolean, modifier: Modifier = Modifier, onConfirm: (String) -> Unit) {
    AndroidView(
        factory = { ctx -> runCatching { sandboxWebView(ctx, scripts, onConfirm).apply { loadDataWithBaseURL(null, doc, "text/html", "utf-8", null) } }.getOrElse { View(ctx) } },
        onRelease = { (it as? WebView)?.apply { stopLoading(); destroy() } },
        modifier = modifier,
    )
}

@SuppressLint("SetJavaScriptEnabled")
private fun sandboxWebView(ctx: Context, scripts: Boolean, onConfirm: (String) -> Unit): WebView = WebView(ctx).apply {
    settings.apply {
        javaScriptEnabled = scripts
        javaScriptCanOpenWindowsAutomatically = false
        setSupportMultipleWindows(false)
        domStorageEnabled = false
        allowFileAccess = false
        allowContentAccess = false
        blockNetworkLoads = true
        blockNetworkImage = true
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        cacheMode = WebSettings.LOAD_NO_CACHE
        setGeolocationEnabled(false)
        // pinch zoom for a page laid out for a desktop
        setSupportZoom(true)
        builtInZoomControls = true
        displayZoomControls = false
        loadWithOverviewMode = true
        useWideViewPort = true
    }
    CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
    webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url?.toString()
            if (url != null && request.isForMainFrame) when (CodePreview.linkAction(url, request.hasGesture(), scripts)) {
                LinkOut.OPEN -> openLink(view.context, url)
                LinkOut.CONFIRM -> onConfirm(url)
                LinkOut.NONE -> Unit
            }
            return true
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (CodePreview.allowLoad(request.url?.scheme, request.isForMainFrame)) null
            else WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        // a page that crashes its renderer (a script can) must not take the app with it
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            (view.parent as? android.view.ViewGroup)?.removeView(view)
            view.destroy()
            return true
        }
    }
    setBackgroundColor(AndroidColor.WHITE)
    isLongClickable = false
    setOnLongClickListener { true }
}
