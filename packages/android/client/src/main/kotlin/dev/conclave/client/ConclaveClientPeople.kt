package dev.conclave.client

import dev.conclave.client.model.AcceptInviteRequest
import dev.conclave.client.model.AccountUsage
import dev.conclave.client.model.AvatarSaved
import dev.conclave.client.model.Device
import dev.conclave.client.model.Person
import dev.conclave.client.model.PersonCreated
import dev.conclave.client.model.PersonInvite
import dev.conclave.client.model.ProviderGrant
import dev.conclave.client.model.WorkspaceCode
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import dev.conclave.client.model.InviteInfo
import dev.conclave.client.model.Me
import dev.conclave.client.model.MePatch
import dev.conclave.client.model.PairResponse

// Accounts (docs/design/ACCOUNTS.md), the same calls as me, updateMe, invite
// and acceptInvite in packages/core/src/client/index.ts. Managing people
// (/api/people) is the owner's: Settings, People.

/** Who this token is: name, role, and which keys their calls may use. A hub from before accounts answers 404: treat it as the owner. */
suspend fun ConclaveClient.me(): Me = get(p("api", "me"), Me.serializer())

/** Change your own name, email, default model or pinned models. */
suspend fun ConclaveClient.updateMe(patch: MePatch) = sendUnit("PATCH", p("api", "me"), MePatch.serializer(), patch)

/**
 * Your account, You (web YourAccountSection): [displayName] "" clears it and
 * null leaves it; [name] null leaves the sign-in name; an empty [email] clears it.
 */
suspend fun ConclaveClient.updateProfile(displayName: String?, name: String?, email: String) = sendUnit(
    "PATCH", p("api", "me"),
    buildJsonObject {
        if (displayName != null) put("displayName", displayName.ifEmpty { null })
        if (name != null) put("name", name)
        put("email", email.trim().ifEmpty { null })
    },
)

/** Your own tokens and cost this week and this month. */
suspend fun ConclaveClient.myUsage(): AccountUsage = get(p("api", "me", "usage"), AccountUsage.serializer())

/** Someone's profile picture: yours, or a contact's. */
suspend fun ConclaveClient.avatar(accountId: String, version: Long? = null): ByteArray =
    getBytes(p("api", "avatars", accountId), mapOf("v" to version)).first

/** Set your profile picture: a PNG, JPEG, GIF or WebP file of 512 KB at most. */
suspend fun ConclaveClient.setAvatar(bytes: ByteArray, contentType: String): AvatarSaved =
    sendBytes("PUT", p("api", "me", "avatar"), bytes, contentType, AvatarSaved.serializer())

suspend fun ConclaveClient.removeAvatar() = sendUnit("DELETE", p("api", "me", "avatar"))

/** Everyone on the hub (owner only). */
suspend fun ConclaveClient.people(): List<Person> = get(p("api", "people"), ListSerializer(Person.serializer()))

/** Add a member with a password now, or with an invite link (no password), and the hub keys they may use. */
suspend fun ConclaveClient.addPerson(
    name: String,
    displayName: String,
    email: String,
    password: String,
    providers: Map<String, ProviderGrant> = emptyMap(),
): PersonCreated = sendJson(
    "POST", p("api", "people"),
    buildJsonObject {
        put("name", name)
        if (displayName.isNotBlank()) put("displayName", displayName.trim())
        if (email.isNotBlank()) put("email", email.trim())
        if (password.isNotEmpty()) put("password", password) else put("invite", true)
        put("providers", grantsJson(providers))
    },
    PersonCreated.serializer(),
)

/** {"anthropic": {"monthlyUsd": 5}, "openai": {"monthlyUsd": null}}: null is no cap. */
fun grantsJson(grants: Map<String, ProviderGrant>): JsonObject = buildJsonObject {
    grants.forEach { (id, g) -> put(id, buildJsonObject { put("monthlyUsd", g.monthlyUsd) }) }
}

/** PATCH: displayName, email, providers ({id: {monthlyUsd}}), webSearch. */
suspend fun ConclaveClient.updatePerson(id: String, patch: JsonObject): Person = sendJson("PATCH", p("api", "people", id), patch, Person.serializer())

suspend fun ConclaveClient.removePerson(id: String) = sendUnit("DELETE", p("api", "people", id))

suspend fun ConclaveClient.setPersonDisabled(id: String, disabled: Boolean): Person =
    call("POST", p("api", "people", id, if (disabled) "disable" else "enable"), emptyMap(), null, Person.serializer())!!

suspend fun ConclaveClient.resetPersonPassword(id: String, password: String): Person =
    sendJson("POST", p("api", "people", id, "password"), buildJsonObject { put("password", password) }, Person.serializer())

suspend fun ConclaveClient.newInvite(id: String): PersonInvite = call("POST", p("api", "people", id, "invite"), emptyMap(), null, PersonInvite.serializer())!!

suspend fun ConclaveClient.workspaceCode(id: String): WorkspaceCode = call("POST", p("api", "people", id, "workspace"), emptyMap(), null, WorkspaceCode.serializer())!!

/** A member's paired computers, with Unpair. */
suspend fun ConclaveClient.personDevices(id: String): List<Device> = get(p("api", "people", id, "devices"), ListSerializer(Device.serializer()))

suspend fun ConclaveClient.removePersonDevice(id: String, device: String) = sendUnit("DELETE", p("api", "people", id, "devices", device))

/** Who an invite link is for (no token sent). */
suspend fun ConclaveClient.invite(secret: String): InviteInfo =
    call("GET", p("api", "invite", secret), emptyMap(), null, InviteInfo.serializer(), auth = false)!!

/** Set a password from an invite link and sign in (no token sent). Good once. */
suspend fun ConclaveClient.acceptInvite(secret: String, password: String, name: String, platform: String = "android"): PairResponse {
    val body = json.encodeToString(AcceptInviteRequest.serializer(), AcceptInviteRequest(password, name, platform))
    return call("POST", p("api", "invite", secret), emptyMap(), body, PairResponse.serializer(), auth = false)!!
}

/** The secret in an invite link (https://hub/invite/<secret>), or null when it is not one. */
fun inviteSecretOf(link: String): String? = Regex("""/invite/([A-Za-z0-9_-]{20,64})/?(?:[?#].*)?$""").find(link.trim())?.groupValues?.get(1)
