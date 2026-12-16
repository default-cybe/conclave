package dev.conclave.client

import dev.conclave.client.logic.ToolLines
import dev.conclave.client.model.Message
import dev.conclave.client.model.QuestionRequest
import dev.conclave.client.model.QueuedMessage
import dev.conclave.client.model.Session
import dev.conclave.client.model.Todo
import dev.conclave.client.model.ToolResultBlock
import kotlinx.serialization.builtins.ListSerializer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What a 0.4.132 hub sends when a chat opens (GET /api/sessions/:id, /messages, /queue, /todos,
 * /api/questions), built by hand from packages/core/src/types.ts at v0.4.132. Every chat must
 * open: a field the app added later never fails the page.
 */
class OldHubShapesTest {
    private val session = """
        {"id":"s1","accountId":"owner","title":"Fix the build","agent":"general","model":"cliproxy/a/model-1",
         "mode":"agent","permissionMode":"default","cwd":"/work/app","device":"local","status":"idle",
         "tags":[],"pinned":false,"archived":false,"createdAt":1,"updatedAt":2,
         "stats":{"messages":4,"inputTokens":10,"outputTokens":20,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":0,"apiValueUsd":0.1},
         "meta":{"workMs":5,"backgroundTasks":true,"seenAt":3,"boundAccount":{"model":"m","account":"a"},
                 "autoSwitches":[{"at":1,"from":"a","to":"b","estimateUsd":0.1,"paid":false,"costUnknown":true}]},
         "chat":{"webSearch":true,"memory":true,"thinking":"high"},"projectId":"p1","external":{"claude-code":"x"}}
    """.trimIndent()

    // runner.ts fail(..., { denied: 'user' | 'rule' | 'hook' | 'extension' }): a string, in every hub version
    private val messages = """
        [{"id":"m1","sessionId":"s1","seq":1,"role":"user","kind":"normal","createdAt":1,
          "content":[{"type":"text","text":"run it"}],
          "meta":{"signedBy":"owner","recalled":["n1"],"attachments":[{"name":"a.png","state":"ok","parts":["image"],"included":true}]}},
         {"id":"m2","sessionId":"s1","seq":2,"role":"assistant","kind":"normal","createdAt":2,"model":"cliproxy/a/model-1","agent":"general",
          "usage":{"inputTokens":1,"outputTokens":2,"cacheReadTokens":0,"cacheWriteTokens":0,"cacheWrite1hTokens":0,"costUsd":0,"apiValueUsd":0},
          "stopReason":"tool_use",
          "content":[{"type":"thinking","thinking":"t","signature":"sig","durationMs":12},
                     {"type":"tool_use","id":"b1","name":"Bash","input":{"command":"make","run_in_background":true,"offset":"2"}}]},
         {"id":"m3","sessionId":"s1","seq":3,"role":"user","kind":"normal","createdAt":3,
          "content":[{"type":"tool_result","toolUseId":"b1","content":"Permission denied: rule Bash(rm *)","isError":true,
                      "meta":{"durationMs":1,"denied":"rule"}},
                     {"type":"tool_result","toolUseId":"b2","content":"started","meta":{"shellId":"sh1","background":true,"exitCode":0,"cwd":"/w"}},
                     {"type":"tool_result","toolUseId":"b3","content":"ok","meta":{"path":"a.kt","diff":"@@","created":true,
                      "readMark":{"path":"a.kt","mtimeMs":1,"sha256":"x"},"replacements":2,"unknownTool":false,"truncated":true,"lines":3}},
                     {"type":"tool_result","toolUseId":"b4","content":"found","meta":{"provider":"brave","count":1,"results":[{"title":"t","url":"u","date":"d"}]}},
                     {"type":"tool_result","toolUseId":"b5","content":"done","meta":{"sessionId":"s2","agent":"explore",
                      "delegate":{"to":"x","device":"d","deviceName":"n","folder":"f","readOnly":true,"permissionMode":"default"},"todos":2,"completed":1}}],
          "meta":{"trimmed":[{"index":0,"bytes":10}],"agentResults":[{"type":"task","id":"s2","label":"l","agent":"explore","state":"done"}],"level":"info","auto":true}}]
    """.trimIndent()

    @Test
    fun aChatFromA0_4_132HubOpens() {
        val s = ConclaveJson.decodeFromString(Session.serializer(), session)
        assertEquals("s1", s.id)
        ConclaveJson.decodeFromString(ListSerializer(Session.serializer()), "[$session]")
        val msgs = ConclaveJson.decodeFromString(ListSerializer(Message.serializer()), messages)
        assertEquals(3, msgs.size)
        val results = msgs[2].content.filterIsInstance<ToolResultBlock>()
        assertEquals(5, results.size)
        assertTrue(ToolLines.isDenied(results[0]))
        assertEquals(false, ToolLines.isDenied(results[1]))
        assertEquals(1, results[3].meta?.results?.size)
        val q = """[{"id":"q1","text":"next","attachments":[{"mediaType":"image/png"}],"at":1,"whenBusy":"steer","held":true}]"""
        assertEquals("steer", ConclaveJson.decodeFromString(ListSerializer(QueuedMessage.serializer()), q).single().whenBusy)
        val todos = """[{"content":"a","activeForm":"doing a","status":"in_progress"}]"""
        assertEquals(1, ConclaveJson.decodeFromString(ListSerializer(Todo.serializer()), todos).size)
        val questions = """[{"id":"x","sessionId":"s1","toolUseId":"t","createdAt":1,
            "questions":[{"question":"Which?","header":"Pick","multiSelect":false,"options":[{"label":"A","description":"a"}]}]}]"""
        assertEquals(1, ConclaveJson.decodeFromString(ListSerializer(QuestionRequest.serializer()), questions).size)
    }

    @Test
    fun aMetaTheAppCannotReadLeavesTheMessage() {
        val odd = """[{"id":"m","content":[{"type":"tool_result","toolUseId":"b","content":"x","meta":{"exitCode":"two","results":7}}]}]"""
        val r = ConclaveJson.decodeFromString(ListSerializer(Message.serializer()), odd).single().content.single() as ToolResultBlock
        assertNull(r.meta)
        assertNotNull(ConclaveJson.decodeFromString(ListSerializer(Message.serializer()), """[{"id":"m","content":[{"type":"tool_result","meta":null}]}]"""))
    }
}
