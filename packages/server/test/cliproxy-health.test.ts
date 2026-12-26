/**
 * Account health in the CLIProxyAPI manager (SPEC §9): provider keys are
 * checked even while CLIProxyAPI is off, a ToS pause is tried again until it
 * holds, and the daily check keeps an untested plan's failure and pauses a
 * plan its test call shows refused for its terms.
 */
import { expect, test } from "bun:test";
import type { CliproxyCredentialFacts } from "@conclave/core/accounts/service.ts";
import { CliproxyManager } from "../src/cliproxy";
import { SUBSCRIPTION_PLUGINS } from "../src/cliproxy/management";
import { createFakeEngine } from "./fake-engine";

const KEY = "sk-hub-openai-test-0123456789wxyz";
const cred = (
  name: string,
  over: Partial<CliproxyCredentialFacts> = {},
): CliproxyCredentialFacts => ({
  name,
  provider: "codex",
  email: `${name}@example.test`,
  disabled: false,
  windows: [],
  cooldowns: [],
  models: [{ id: "gpt-5" }],
  authIndex: name,
  ...over,
});

function setup(
  creds: CliproxyCredentialFacts[],
  probe: (name: string) => { status: number; text: string } = () => ({
    status: 200,
    text: '{"status":"ok","verified":true}',
  }),
) {
  const engine = createFakeEngine({
    models: { cliproxy: { mode: "external" } },
  });
  const m = new CliproxyManager({ engine });
  const internal = m as any;
  internal.updater = {};
  internal.root = "http://unused.test";
  internal.state = "on";
  internal.readCredentials = async () => {};
  const probed: string[] = [];
  internal.mgmt = {
    apiVersion: "v8",
    async probeModel(name: string) {
      probed.push(name);
      return probe(name);
    },
  };
  const pauses: string[] = [];
  let failPauses = 0;
  internal.setPaused = async (id: string) => {
    pauses.push(id);
    if (failPauses-- > 0) throw new Error("CLIProxyAPI did not answer");
  };
  m.accountService.setCliproxy({
    provider: "cliproxy",
    management: true,
    refreshedAt: Date.now(),
    credentials: creds,
  });
  const idOf = (name: string) =>
    m.accountService.status().accounts.find((a) => a.credential === name)!.id;
  const notes = () =>
    engine.calls
      .filter((c) => c.method === "notifyEvent")
      .map((c) => c.args[1] as { title: string; body: string });
  return {
    engine,
    m,
    internal,
    probed,
    pauses,
    idOf,
    notes,
    failNext: (n: number) => (failPauses = n),
  };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

test("a rejected provider key is told while CLIProxyAPI is off", async () => {
  const { engine, m, internal, notes } = setup([]);
  try {
    internal.state = "off";
    internal.mgmt = undefined;
    engine.config.setSecret("providers", "openai", KEY);
    engine
      .providersFor(undefined)
      .keyPool()
      .mark("openai", KEY, { status: "rejected", at: Date.now() });
    await internal.credTick();
    expect(notes().map((n) => n.title)).toEqual(["openai key …wxyz: rejected"]);
  } finally {
    await m.close();
    engine.cleanup();
  }
});

test("a ToS pause that failed is tried again on the next pass, and the notice does not claim it held", async () => {
  const { engine, m, internal, pauses, idOf, notes, failNext } = setup([
    cred("a.json", {
      error: "Your account was suspended for violating the terms of service",
    }),
  ]);
  try {
    failNext(1);
    internal.watchHealth();
    await settle();
    internal.watchHealth();
    await settle();
    expect(pauses).toEqual([idOf("a.json"), idOf("a.json")]);
    const told = notes().filter((n) => n.title.includes("refused"));
    expect(told).toHaveLength(1);
    expect(told[0].body).not.toContain("paused it");
  } finally {
    await m.close();
    engine.cleanup();
  }
});

test("a test call tries another model when the plan lacks the first, and a limit is no failure", async () => {
  const models = [{ id: "gpt-5" }, { id: "gpt-5-mini" }, { id: "gpt-6" }];
  const { engine, m, internal, idOf, notes } = setup([
    cred("copilot.json", { models }),
    cred("limited.json"),
    cred("gone.json", { models }),
  ]);
  const asked: string[] = [];
  internal.mgmt.probeModel = async (name: string, model: string) => {
    asked.push(`${name}:${model}`);
    if (name === "limited.json")
      return { status: 429, text: '{"error":"The usage limit has been reached"}' };
    if (name === "copilot.json" && model === "gpt-5")
      return { status: 200, text: '{"status":"ok"}' };
    return { status: 404, text: '{"error":"no such thing"}' };
  };
  try {
    const r = await m.healthCheck();
    const ok = (name: string) =>
      r.checked.find((c) => c.account === idOf(name))?.ok;
    expect([ok("copilot.json"), ok("limited.json"), ok("gone.json")]).toEqual([
      true,
      true,
      false,
    ]);
    // the small model first, then the next one
    expect(asked.filter((a) => a.startsWith("copilot.json"))).toEqual([
      "copilot.json:gpt-5-mini",
      "copilot.json:gpt-5",
    ]);
    // a failed test shows on the Accounts page only
    expect(m.healthAlerts().map((a) => a.reason)).toEqual(["probe"]);
    expect(notes()).toEqual([]);
  } finally {
    await m.close();
    engine.cleanup();
  }
});

test("a credential CLIProxyAPI marks as an error for its limit is limited, not signed out", async () => {
  const { engine, m, internal, notes } = setup([]);
  try {
    const until = Date.now() + 3_600_000;
    internal.raw = [
      {
        name: "codex-a.json",
        provider: "codex",
        email: "a@example.test",
        status: "error",
        statusMessage: '{"error":{"type":"usage_limit_reached"}}',
        unavailable: true,
        cooldowns: [{ scope: "credential", reason: "quota", retryAt: until }],
      },
      {
        name: "codex-b.json",
        provider: "codex",
        email: "b@example.test",
        status: "error",
        statusMessage: "refresh token expired",
      },
    ];
    internal.feedAccounts();
    internal.watchHealth();
    const by = (name: string) =>
      m.accountService.status().accounts.find((a) => a.credential === name)!;
    expect(by("codex-a.json")).toMatchObject({
      state: "cooldown",
      detail: "Hit its limit",
      until,
    });
    expect(internal.toAccount(internal.raw[0]).state).toBe("unavailable");
    expect(by("codex-b.json").state).toBe("error");
    expect(internal.toAccount(internal.raw[1]).state).toBe("error");
    expect(notes().map((n) => n.title)).toEqual([
      "b@example.test: sign-in expired",
    ]);
  } finally {
    await m.close();
    engine.cleanup();
  }
});

test("an old plugin is updated to its reviewed version, once a day", async () => {
  const { engine, m, internal, notes } = setup([]);
  const updated: string[] = [];
  let version = "1.0.5";
  internal.mode = () => "builtin";
  internal.pluginInstallProblem = () => undefined;
  internal.plugins = [{ id: "kiro4cpa", name: "Kiro", version }];
  internal.mgmt.oauthPlugins = async () => [
    { id: "kiro4cpa", name: "Kiro", version },
  ];
  internal.mgmt.ensureSubscriptionPlugin = async (id: string) => {
    updated.push(id);
    if (updated.length === 1) throw new Error("the store did not answer");
    version = SUBSCRIPTION_PLUGINS.kiro4cpa.version;
  };
  try {
    internal.watchHealth();
    await settle();
    internal.watchHealth();
    await settle();
    // it failed: not again today
    expect(updated).toEqual(["kiro4cpa"]);
    expect(m.healthAlerts().map((a) => a.reason)).toEqual(["plugin"]);
    internal.updatePlugins(Date.now() + 25 * 3_600_000);
    await settle();
    internal.watchHealth();
    expect(updated).toHaveLength(2);
    expect(m.healthAlerts()).toEqual([]);
    expect(notes()).toEqual([]);
  } finally {
    await m.close();
    engine.cleanup();
  }
});

test("the daily check keeps an untested failure and pauses a plan refused for its terms", async () => {
  const probes: Record<string, { status: number; text: string }> = {
    "a.json": { status: 500, text: '{"error":"upstream"}' },
    "b.json": {
      status: 403,
      text: '{"error":"403 Forbidden: model not allowed for this plan"}',
    },
    "c.json": {
      status: 403,
      text: '{"error":"account banned: terms of service violation"}',
    },
  };
  const { engine, m, probed, pauses, idOf, notes } = setup(
    [cred("a.json"), cred("b.json"), cred("c.json")],
    (n) => probes[n],
  );
  try {
    const first = await m.healthCheck();
    expect(first.checked.map((c) => c.ok)).toEqual([false, false, false]);
    // a bare 403 is a failed test, not a ban: only the explicit refusal is paused
    await settle();
    expect(pauses).toEqual([idOf("c.json")]);
    expect(
      m
        .healthAlerts()
        .map((a) => `${a.key.split(":")[1]}`)
        .sort(),
    ).toEqual(["probe", "probe", "tos"]);
    // a.json had a successful call since: not tested again, so its failure stays open and no recovery is told
    engine.repos.usage.insert({
      id: "u1",
      ts: Date.now(),
      source: "api",
      provider: "cliproxy",
      model: "gpt-5",
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      costUsd: 0,
      account: idOf("a.json"),
    });
    probed.length = 0;
    await m.healthCheck();
    expect(probed).not.toContain("a.json");
    expect(
      m.healthAlerts().some((a) => a.key === `${idOf("a.json")}:probe`),
    ).toBe(true);
    expect(
      notes()
        .map((n) => n.title)
        .filter((t) => t.includes("working again")),
    ).toEqual([]);
  } finally {
    await m.close();
    engine.cleanup();
  }
});
