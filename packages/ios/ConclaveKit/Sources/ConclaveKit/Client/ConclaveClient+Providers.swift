import Foundation

// Provider keys and plan sign-in (Settings > Providers and Subscriptions; Android
// ConclaveClientProviders.kt). Keys go to the hub and never come back.
extension ConclaveClient {
    /// Save a provider key, or remove it with nil (PUT /api/secrets kind providers).
    public func setProviderKey(_ provider: String, _ value: String?) async throws {
        try await sendUnit("PUT", ["api", "secrets"], JSONValue.object(["kind": .string("providers"), "key": .string(provider), "value": value.map(JSONValue.string) ?? .null]))
    }

    public func testProvider(_ provider: String) async throws -> ProviderTestResult {
        try await call("POST", ["api", "providers", provider, "test"])
    }

    /// The whole GET /api/config answer: `secrets` lists which providers have a key.
    public func configSecrets() async throws -> JSONValue {
        let r: JSONValue = try await get(["api", "config"])
        return r["secrets"] ?? .null
    }

    /// POST /api/providers/probe: the models a custom endpoint lists (no paid request).
    public func probeProvider(type: String, baseUrl: String, apiKey: String?) async throws -> ProviderProbe {
        try await send("POST", ["api", "providers", "probe"], Providers.probeBody(type: type, baseUrl: baseUrl, apiKey: apiKey))
    }

    /// POST /api/providers/probe-model: one tiny real request to one model on that endpoint.
    public func probeProviderModel(type: String, baseUrl: String, apiKey: String?, model: String) async throws -> ProviderTestResult {
        try await send("POST", ["api", "providers", "probe-model"], Providers.probeBody(type: type, baseUrl: baseUrl, apiKey: apiKey, model: model))
    }

    /// POST /api/models/refresh: every source asked again; `failed` names the ones that did not answer.
    public func refreshModels() async throws -> JSONValue { try await call("POST", ["api", "models", "refresh"]) }

    public func subscriptions() async throws -> SubscriptionsStatus { try await get(["api", "subscriptions"]) }

    /// PUT /api/subscriptions: mode, and for external the address and keys (empty keeps a saved key).
    public func setSubscriptions(mode: String, url: String? = nil, key: String? = nil, managementKey: String? = nil) async throws -> SubscriptionsStatus {
        var b: [String: JSONValue] = ["mode": .string(mode)]
        if let url { b["url"] = .string(url) }
        if let key, !key.isEmpty { b["key"] = .string(key) }
        if let managementKey, !managementKey.isEmpty { b["managementKey"] = .string(managementKey) }
        return try await send("PUT", ["api", "subscriptions"], JSONValue.object(b))
    }

    /// POST /api/cliproxy/update: install `tag`, or the newest stable release; it goes back when a check fails.
    public func updateSubscriptions(tag: String? = nil) async throws -> SubscriptionsStatus {
        try await send("POST", ["api", "cliproxy", "update"], JSONValue.object(tag.map { ["tag": .string($0)] } ?? [:]))
    }

    /// Put the copy before the last update back.
    public func rollbackCpa() async throws -> SubscriptionsStatus { try await call("POST", ["api", "cliproxy", "rollback"]) }

    /// "Install stable releases by itself": on is channel stable and trusted.
    public func setCpaChannel(auto: Bool) async throws -> CpaUpdater {
        try await send("PUT", ["api", "cliproxy", "update", "channel"], JSONValue.object(["channel": .string(auto ? "stable" : "off"), "trust": .bool(auto)]))
    }

    public func modelExtras() async throws -> ModelExtras { try await get(["api", "subscriptions", "models", "extra"]) }

    /// Add model by hand: the hub checks the model before it saves.
    public func addModelExtra(_ m: ModelExtra) async throws -> ModelExtras { try await send("POST", ["api", "subscriptions", "models", "extra"], m.body) }

    public func removeModelExtra(vendor: String, id: String) async throws -> ModelExtras {
        try await call("DELETE", ["api", "subscriptions", "models", "extra", vendor, id])
    }

    /// Find new models: the last run (GET) or a run now (POST).
    public func modelDiscovery() async throws -> ModelDiscovery { try await get(["api", "models", "discover"]) }
    public func discoverModels() async throws -> ModelDiscovery { try await send("POST", ["api", "models", "discover"], JSONValue.object([:])) }

    /// Install the release the research named for this model. A release that fails the updater's
    /// gates comes back as a confirm (nothing installed); `confirm` installs it anyway.
    public func updateCpaForModel(_ id: String, confirm: Bool = false) async throws -> ModelUpdateConfirm? {
        struct R: Decodable { var confirm: ModelUpdateConfirm? }
        let r: R = try await send("POST", ["api", "models", "discover", id, "update"], JSONValue.object(confirm ? ["confirm": .bool(true)] : [:]))
        return r.confirm
    }

    public func waitForModel(_ id: String) async throws -> ModelDiscovery { try await send("POST", ["api", "models", "discover", id, "wait"], JSONValue.object([:])) }

    /// A provider's keys, last 4 and state only (GET /api/providers/:id/keys).
    public func providerKeys(_ provider: String) async throws -> [ProviderKey] {
        struct R: Decodable { var keys: [ProviderKey] }
        let r: R = try await get(["api", "providers", provider, "keys"])
        return r.keys
    }

    /// Edit a provider's keys (core ProviderKeysUpdate): { key, label?, add: true } adds one, { key: null,
    /// index } removes one (PUT); { order }, { index, label } or { index, retry: true } (PATCH). The list comes back.
    public func editProviderKeys(_ provider: String, _ u: JSONObject) async throws -> [ProviderKey] {
        struct R: Decodable { var keys: [ProviderKey] }
        let r: R = try await send(u["key"] != nil ? "PUT" : "PATCH", ["api", "providers", provider, "keys"], JSONValue.object(u))
        return r.keys
    }

    public func startBuiltinSubscriptions() async throws -> SubscriptionsStatus {
        try await send("PUT", ["api", "subscriptions"], JSONValue.object(["mode": .string("builtin")]))
    }

    public func startSignIn(_ provider: String) async throws -> SignInStart {
        try await send("POST", ["api", "subscriptions", "signin"], JSONValue.object(["provider": .string(provider)]))
    }

    public func signInStatus(_ state: String) async throws -> SignInStatus { try await get(["api", "subscriptions", "signin", state]) }

    /// A redirect the hub could not catch: the address pasted from the browser bar.
    public func finishSignIn(_ state: String, url: String) async throws -> SignInStatus {
        try await send("POST", ["api", "subscriptions", "signin", state, "callback"], JSONValue.object(["url": .string(url)]))
    }

    public func cancelSignIn(_ state: String) async throws { try await sendUnit("DELETE", ["api", "subscriptions", "signin", state]) }

    public func removeSubscriptionAccount(_ name: String) async throws -> SubscriptionsStatus {
        try await call("DELETE", ["api", "subscriptions", "accounts", name])
    }

    public func refreshSubscriptionAccount(_ name: String) async throws -> SubscriptionsStatus {
        try await call("POST", ["api", "subscriptions", "accounts", name, "refresh"])
    }
}
