package dev.conclave.client.model

import kotlinx.serialization.Serializable

// A Code session's Preview (packages/core/src/client/index.ts PreviewStateDto,
// PreviewLogDto, PreviewPickDto; iPad AppPreview.swift).

/** GET /api/sessions/:id/preview. */
@Serializable
data class PreviewState(
    val running: Boolean = false,
    val name: String? = null,
    val url: String? = null,
    val targets: List<PreviewTarget> = emptyList(),
    /** How many console lines the hub keeps. */
    val logs: Int = 0,
    /** An untrusted folder's launch.json: what it would run, for the owner to confirm first. */
    val confirm: PreviewConfirm? = null,
)

@Serializable
data class PreviewTarget(val name: String = "", val url: String = "")

@Serializable
data class PreviewConfirm(val name: String = "", val command: String = "")

/** One console line. Page text: shown, never run. */
@Serializable
data class PreviewLog(
    val seq: Int = 0,
    val kind: String = "console",
    val level: String? = null,
    val text: String = "",
    val url: String? = null,
    val status: Int? = null,
)

/** POST preview/pick: the element at a point, as page data the hub fenced, and a PNG crop (base64). */
@Serializable
data class PreviewPick(
    val pick: PickedElement = PickedElement(),
    val image: String? = null,
    /** The pick for the agent, inside <untrusted_web_content>. */
    val text: String = "",
)

@Serializable
data class PickedElement(
    val selector: String = "",
    val source: String? = null,
    val components: List<String> = emptyList(),
    val url: String = "",
)
