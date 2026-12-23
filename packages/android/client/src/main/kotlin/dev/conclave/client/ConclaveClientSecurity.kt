package dev.conclave.client

import dev.conclave.client.model.MailAccount
import dev.conclave.client.model.MailAccounts
import dev.conclave.client.model.SecurityBug
import dev.conclave.client.model.SecurityBugList
import dev.conclave.client.model.SecurityLogin
import dev.conclave.client.model.SecurityLoginInput
import dev.conclave.client.model.SecurityProject
import dev.conclave.client.model.SecurityProjectDetail
import dev.conclave.client.model.SecurityProjectInput
import dev.conclave.client.model.SecurityProjectItem
import dev.conclave.client.model.SecurityProjectList
import dev.conclave.client.model.SecurityProjectPatch

// The hub's Security projects (server routes-review.ts). An older hub answers 404 to all of them.

/** The account's own projects, last worked in first, archived ones among them. */
suspend fun ConclaveClient.securityProjects(): List<SecurityProjectItem> =
    get(p("api", "security", "projects"), SecurityProjectList.serializer()).items

/** The Bug dashboard's list: every bug of the account. */
suspend fun ConclaveClient.bugs(): List<SecurityBug> = get(p("api", "bugs"), SecurityBugList.serializer()).items

suspend fun ConclaveClient.securityProject(id: String): SecurityProjectDetail =
    get(p("api", "security", "projects", id), SecurityProjectDetail.serializer())

/** Makes the folder and its scope.yaml when they are missing. 409: the device is offline, or the folder is a project already. */
suspend fun ConclaveClient.createSecurityProject(input: SecurityProjectInput): SecurityProject =
    send("POST", p("api", "security", "projects"), SecurityProjectInput.serializer(), input, SecurityProject.serializer())

/** 409: the project changed since [SecurityProjectPatch.updatedAt]. */
suspend fun ConclaveClient.updateSecurityProject(id: String, patch: SecurityProjectPatch): SecurityProject =
    send("PATCH", p("api", "security", "projects", id), SecurityProjectPatch.serializer(), patch, SecurityProject.serializer())

/** Adds a role login, or changes [loginId]. The answer names what is saved, never a value. */
suspend fun ConclaveClient.saveSecurityLogin(projectId: String, input: SecurityLoginInput, loginId: String? = null): SecurityLogin =
    if (loginId == null) {
        sendJson("POST", p("api", "security", "projects", projectId, "logins"), input.body(), SecurityLogin.serializer())
    } else {
        sendJson("PATCH", p("api", "security", "projects", projectId, "logins", loginId), input.body(), SecurityLogin.serializer())
    }

suspend fun ConclaveClient.removeSecurityLogin(projectId: String, loginId: String) =
    sendUnit("DELETE", p("api", "security", "projects", projectId, "logins", loginId))

/** The connected accounts that read mail, for a project's test inbox. */
suspend fun ConclaveClient.mailAccounts(): List<MailAccount> =
    get(p("api", "pim"), MailAccounts.serializer()).accounts.filter { it.mail }
