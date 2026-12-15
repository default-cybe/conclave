/**
 * Account health in the CLIProxyAPI manager (SPEC §9): provider keys are
 * checked even while CLIProxyAPI is off, a ToS pause is tried again until it
 * holds, and the daily check keeps an untested plan's failure and pauses a
 * plan its test call shows refused for its terms.
 */
import { expect, test } from "bun:test";
import type { CliproxyCredentialFacts } from "@conclave/core/accounts/service.ts";
import { CliproxyManager } from "../src/cliproxy";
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
