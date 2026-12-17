package dev.conclave.client

import dev.conclave.client.logic.ChatUsageWords
import dev.conclave.client.model.TokenShare
import dev.conclave.client.model.UsageBucket
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** Usage by chat: GET /api/usage/chats decodes, the filter goes in the query, and the words match the web's. */
class UsageByChatTest {
    private lateinit var server: MockWebServer

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @AfterTest
    fun tearDown() {
        server.close()
    }

    @Test
    fun decodesAndSendsTheFilter() = runBlocking {
        server.enqueue(MockResponse(body = """{"from":1,"to":2,"totalTokens":700,"chats":[{"id":"c1","kind":"chat","title":"Conclave Update","inputTokens":600,"outputTokens":100,"costUsd":0,"calls":3,"lastTs":5,"models":[{"key":"gpt-6.1-sol","tokens":700}],"accounts":[{"key":"gpt1","tokens":700}],"children":[{"id":"s1","title":"PR 2","inputTokens":500,"outputTokens":0,"costUsd":0,"calls":1,"lastTs":5,"models":[]}],"sessions":2},{"kind":"incognito","title":"Incognito","inputTokens":1,"outputTokens":0,"costUsd":0,"calls":1,"lastTs":1,"models":[],"accounts":[],"children":[],"sessions":1}]}"""))
        val r = ConclaveClient(server.url("/").toString(), "t").usageByChat(from = 1, to = 2, models = listOf("a/gpt-6.1-sol", "gpt-6.2-sol"))
        val req = server.takeRequest()
        assertEquals("/api/usage/chats", req.url.encodedPath)
        assertEquals("a/gpt-6.1-sol,gpt-6.2-sol", req.url.queryParameter("models"))
        assertEquals(700L, r.chats[0].tokens)
        assertEquals("PR 2", r.chats[0].children[0].title)
        assertEquals(null, r.chats[1].id)
    }

    @Test
    fun wordsMatchTheWeb() {
        assertEquals("gpt-6.1-sol 70%, claude-opus-5-5 30%", ChatUsageWords.mix(listOf(TokenShare("personal-gpt/gpt-6.1-sol", 40), TokenShare("backup-gpt/gpt-6.1-sol", 30), TokenShare("claude-opus-5-5", 30))))
        val f = ChatUsageWords.families(listOf(UsageBucket("claude-opus-5-5", inputTokens = 10), UsageBucket("personal-gpt/gpt-6.1-sol", inputTokens = 50), UsageBucket("gpt-6.2-sol", inputTokens = 20)))
        assertEquals(listOf("GPT", "Opus"), f.keys.toList())
        assertEquals(listOf("personal-gpt/gpt-6.1-sol", "gpt-6.2-sol"), f["GPT"])
    }

    @Test
    fun familyFilterUsesThisRangesModels() {
        val week = listOf(UsageBucket("personal-gpt/gpt-6.1-sol", inputTokens = 5))
        assertEquals(listOf("personal-gpt/gpt-6.1-sol"), ChatUsageWords.modelsFor("f:GPT", week))
        // a family the new range never used: no model list, so the screen falls back to All
        assertEquals(null, ChatUsageWords.modelsFor("f:Opus", week))
        assertEquals(null, ChatUsageWords.modelsFor("a:gpt1", week))
    }

    @Test
    fun readShareIsReadsOverAllPromptTokens() {
        // reads / (input + reads + writes), as the web's cacheRate: 25 / (60 + 25 + 15)
        assertEquals(0.25, ChatUsageWords.readShare(UsageBucket(inputTokens = 60, cacheReadTokens = 25, cacheWriteTokens = 15, outputTokens = 999)))
        assertEquals(0.0, ChatUsageWords.readShare(UsageBucket(inputTokens = 10)))
        assertEquals(null, ChatUsageWords.readShare(UsageBucket(outputTokens = 5, calls = 1)))
    }
}
