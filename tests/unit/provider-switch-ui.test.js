// Operator switch in the dashboard: the model pickers hide switched-off
// providers, and on the providers page the existing card toggle writes the
// switch for a built-in provider without connections.
//
// buildModelGroups is exercised directly; the React components are asserted at
// the source level, in the style of model-select-deactivated-provider.test.js.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { buildModelGroups, collectModelValues } from "@/shared/utils/selectableModels.js";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf-8");
const modalSource = read("../../src/shared/components/ModelSelectModal.js");
const cardSource = read("../../src/app/(dashboard)/dashboard/cli-tools/components/GenericCliToolCard.js");
const pageSource = read("../../src/app/(dashboard)/dashboard/providers/page.js");

const prefixed = (values, prefix) => values.filter((v) => v.startsWith(`${prefix}/`));
// `extra` wins over the defaults, so a test can supply its own connections,
// providerNodes or custom models.
const groups = (extra = {}) => buildModelGroups({
  connections: [], allConnections: [], modelAliases: {}, customModels: [], disabledModels: {}, ...extra,
});
const ocCustom = [
  { providerAlias: "oc", id: "deepseek-v4.1-flash-free", type: "llm", name: "DeepSeek V4.1 Flash Free" },
  { providerAlias: "oc", id: "hy4-flash-free", type: "llm", name: "HY4 Flash Free" },
];

describe("buildModelGroups with a switched-off provider", () => {
  it("lists a noAuth provider's registry and custom models when enabled", () => {
    const values = collectModelValues(groups({ customModels: ocCustom }));
    expect(prefixed(values, "oc").length).toBeGreaterThan(2);
    expect(values).toContain("oc/deepseek-v4.1-flash-free");
    expect(values).toContain("oc/hy4-flash-free");
  });

  it("drops every model of a switched-off noAuth provider, custom models included", () => {
    const values = collectModelValues(groups({ customModels: ocCustom, disabledProviders: ["opencode"] }));
    expect(prefixed(values, "oc")).toEqual([]);
  });

  it("drops a switched-off provider that has connections", () => {
    const connections = [{ id: "c1", provider: "gemini", isActive: true }];
    const enabled = collectModelValues(groups({ connections, allConnections: connections }));
    const off = collectModelValues(groups({ connections, allConnections: connections, disabledProviders: ["gemini"] }));
    expect(prefixed(enabled, "gemini").length).toBeGreaterThan(0);
    expect(prefixed(off, "gemini")).toEqual([]);
  });

  it("an enabled provider is unaffected while another is switched off", () => {
    const connections = [{ id: "c1", provider: "openai", isActive: true }];
    const enabled = collectModelValues(groups({ connections, allConnections: connections }));
    const off = collectModelValues(groups({ connections, allConnections: connections, disabledProviders: ["opencode"] }));
    expect(prefixed(enabled, "openai").length).toBeGreaterThan(0);
    // only the opencode rows disappear; everything else is identical
    expect(off).toEqual(enabled.filter((v) => !v.startsWith("oc/")));
  });

  it("the set is addressed by canonical id and tolerates a stored alias", () => {
    const conns = [{ id: "c1", provider: "kilocode", isActive: true }];
    for (const stored of [["kilocode"], ["kc"]]) {
      const values = collectModelValues(groups({ connections: conns, allConnections: conns, disabledProviders: stored }));
      expect(prefixed(values, "kc")).toEqual([]);
    }
  });

  it("custom compatible nodes are outside the switch (no registry entry) and stay listed", () => {
    const nodeId = "openai-compatible-chat-1";
    const nodeInput = {
      providerNodes: [{ id: nodeId, type: "openai-compatible", name: "Local", prefix: "lc" }],
      customModels: [{ providerAlias: nodeId, id: "m1", type: "llm" }],
    };
    // with nothing switched off the noAuth opencode is listed next to the node
    expect(Object.keys(groups(nodeInput))).toEqual(["opencode", nodeId]);
    expect(collectModelValues(groups(nodeInput))).toContain("lc/m1");
    // switching a built-in provider off removes only that provider: the unrelated
    // node (which has no registry entry, so the switch cannot address it) stays
    const off = groups({ ...nodeInput, disabledProviders: ["opencode"] });
    expect(Object.keys(off)).toEqual([nodeId]);
    expect(collectModelValues(off)).toEqual(["lc/m1"]);
  });

  it("webSearch / webFetch pickers hide a switched-off provider", () => {
    const connections = [{ id: "c1", provider: "tavily", isActive: true }];
    for (const kindFilter of ["webSearch", "webFetch"]) {
      const enabled = groups({ connections, allConnections: connections, kindFilter });
      const off = groups({ connections, allConnections: connections, kindFilter, disabledProviders: ["tavily"] });
      expect(enabled.tavily).toBeDefined();
      expect(off.tavily).toBeUndefined();
    }
  });

  it("an empty or missing set changes nothing", () => {
    const a = collectModelValues(groups());
    expect(collectModelValues(groups({ disabledProviders: [] }))).toEqual(a);
    expect(collectModelValues(groups({ disabledProviders: undefined }))).toEqual(a);
  });

  it("a malformed set is ignored", () => {
    const a = collectModelValues(groups());
    expect(collectModelValues(groups({ disabledProviders: "opencode" }))).toEqual(a);
  });
});

describe("ModelSelectModal learns the switched-off set from /api/providers", () => {
  it("reads disabledProviders from the response it already fetches", () => {
    expect(modalSource).toContain('fetch("/api/providers")');
    expect(modalSource).toContain("setSwitchedOffProviders(");
    expect(modalSource).toContain("data.disabledProviders");
  });

  it("applies the switch once, on the union of all three provider lists", () => {
    // connected + noAuth + compatible-node providers are gathered into one list,
    // and that list is filtered for the switch. The union is the only place the
    // term is needed: noAuth providers and compatible nodes reach the result
    // through it and nowhere else (each list is used exactly once, in the union).
    expect(modalSource).toMatch(/\]\.filter\(\(id\) => !deactivatedProviderIds\.has\(id\) && !isSwitchedOff\(id\)\)\);/);
    expect(modalSource.match(/!isSwitchedOff\(/g)).toHaveLength(1);
    // the inner lists carry no switch term of their own: one filter, on the union
  });

  it("uses the shared comparison, so an alias on either side addresses the same switch", () => {
    expect(modalSource).toContain("isProviderInDisabledSet(switchedOffProviders, idOrAlias, resolveProviderId)");
  });

  it("keeps the grouping memo reactive to the set", () => {
    const memo = modalSource.match(/const groupedModels = useMemo\(\(\) => \{[\s\S]*?\n  \}, \[([^\]]*)\]\);/);
    expect(memo).toBeDefined();
    expect(memo[1]).toContain("isSwitchedOff");
  });

  it("isSwitchedOff is memoised, so the memo above does not recompute every render", () => {
    expect(modalSource).toMatch(/const isSwitchedOff = useCallback\(/);
  });
});

describe("CLI tool cards pass the set into the shared builder", () => {
  it("hands disabledProviders from /api/providers to buildModelGroups", () => {
    expect(cardSource).toContain('readJson("/api/providers")');
    expect(cardSource).toContain("disabledProviders: providersData?.disabledProviders || [],");
    const call = cardSource.match(/buildModelGroups\(\{[\s\S]*?\}\);/)?.[0];
    expect(call).toContain("disabledProviders");
  });
});

describe("providers page: the existing corner toggle, now usable for OpenCode Free", () => {
  // ---- helpers ---------------------------------------------------------------------
  // a card component's source: from its `function` line up to its propTypes
  const card = (name) => {
    const start = pageSource.indexOf(`function ${name}(`);
    const end = pageSource.indexOf(`${name}.propTypes = {`);
    expect(start, `${name}: function`).toBeGreaterThan(-1);
    expect(end, `${name}: propTypes`).toBeGreaterThan(start);
    return pageSource.slice(start, end);
  };
  const bothCards = () => [card("ProviderCard"), card("ApiKeyProviderCard")];
  // the one corner toggle of a card: the `{… && ( <div …><Toggle …/></div> )}` block
  const cornerToggle = (source) => source.match(/\n      \{\(stats\.total > 0 \|\| isNoAuth\) && \([\s\S]*?\n      \)\}\n/)?.[0] || "";
  const count = (haystack, needle) => haystack.split(needle).length - 1;
  const BASE_STATUS_LINE = '<div className="flex min-w-0 items-center gap-1.5 text-xs flex-wrap">';
  const BASE_TOGGLE_WRAPPER = 'className="absolute right-3 top-1/2 z-10 -translate-y-1/2 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"';
  const switchHandler = () => pageSource.match(/const handleProviderSwitch = async \(providerId, \w+\) => \{[\s\S]*?\n  \};/)?.[0];

  // ---- no second control, no new copy ---------------------------------------------
  it("adds no control of its own: one toggle per card, and it is the base corner toggle", () => {
    for (const source of bothCards()) {
      expect(count(source, "<Toggle")).toBe(1);                       // exactly one toggle …
      expect(count(source, "<button")).toBe(0);                       // … and no button
      // exactly one icon span, the base "Disabled" badge's, in the base form
      expect(source.split("material-symbols-outlined").length - 1).toBe(1);
      expect(count(source, '<span className="material-symbols-outlined text-[12px]">')).toBe(1);
    }
  });

  it("uses only the base title strings — no new user-facing string", () => {
    for (const source of bothCards()) {
      expect(cornerToggle(source)).toContain('title={off ? "Enable provider" : "Disable provider"}');
      expect(source).not.toMatch(/title=\{`|title=\{[^}]*\$\{/);
    }
    // the two base literals, once per card component, and nothing else
    expect(count(pageSource, '"Disable provider"')).toBe(2);
    expect(count(pageSource, '"Enable provider"')).toBe(2);
  });

  it("leaves the status line and the title row exactly as in the base markup", () => {
    expect(count(pageSource, BASE_STATUS_LINE)).toBe(2);
    expect(count(pageSource, 'justify-between gap-3 pr-12">')).toBe(2);
    // the status line offers the base alternatives only: Disabled | Ready | status
    for (const source of bothCards()) expect(source).toMatch(/\{off \? \(\s*<Badge variant="default" size="sm">/);
    expect(card("ProviderCard")).toMatch(/\) : isNoAuth \? \(\s*<Badge variant="success" size="sm" dot>Ready<\/Badge>/);
  });

  // ---- when the toggle renders -----------------------------------------------------
  it("renders the corner toggle when the provider has connections (base condition kept)", () => {
    for (const source of bothCards()) {
      const toggle = cornerToggle(source);
      expect(toggle, "the toggle block").not.toBe("");
      expect(toggle.split("\n")[1]).toBe("      {(stats.total > 0 || isNoAuth) && (");
      // same wrapper as in the base: shown when the card is hovered / focused
      expect(toggle).toContain(BASE_TOGGLE_WRAPPER);
    }
  });

  it("renders it as well for a built-in provider that needs no credentials and has no connections", () => {
    // noAuth = FREE_PROVIDERS[id].noAuth (OpenCode Free): served through a virtual
    // connection, so it has no connection rows and stats.total is always 0.
    for (const source of bothCards()) {
      expect(source).toContain("const isNoAuth = !!provider.noAuth;");
      expect(cornerToggle(source)).toContain("(stats.total > 0 || isNoAuth)");
    }
  });

  it("a custom compatible card without connections still gets no toggle", () => {
    // The page builds each compatible node as a new object literal inside
    // `.map((node) => ({ … }))`, without noAuth — so for them the condition stays
    // the base `stats.total > 0`.
    const builtFields = (varName) => {
      const at = pageSource.indexOf(`const ${varName} = providerNodes`);
      expect(at, varName).toBeGreaterThan(-1);
      const open = pageSource.indexOf(".map((node) => ({", at);
      const close = pageSource.indexOf("}))", open);
      expect(open, `${varName}: map`).toBeGreaterThan(at);
      expect(close, `${varName}: literal end`).toBeGreaterThan(open);
      const literal = pageSource.slice(open, close);
      return { literal, fields: [...literal.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]) };
    };
    const openai = builtFields("compatibleProviders");
    const anthropic = builtFields("anthropicCompatibleProviders");
    expect(openai.fields).toEqual(["id", "name", "color", "textIcon", "apiType"]);
    expect(anthropic.fields).toEqual(["id", "name", "color", "textIcon"]);
    for (const { literal } of [openai, anthropic]) expect(literal).not.toContain("noAuth");
    // …and the switch API would reject such an id anyway: it is not in AI_PROVIDERS
    expect(read("../../src/app/api/providers/disabled/route.js")).toContain("Object.prototype.hasOwnProperty.call(AI_PROVIDERS, canonical)");
  });

  it("every built-in card passes its switch state to the card; the compatible node does not", () => {
    // 2 x ProviderCard (oauth, free) + 3 x ApiKeyProviderCard (free-tier, apikey, web-cookie)
    expect(count(pageSource, "switchedOff={isProviderSwitchedOff(key)}")).toBe(5);
    expect(count(pageSource, "onSwitch={(next) => handleProviderSwitch(key, next)}")).toBe(5);
    expect(count(pageSource, "providerId={info.id}")).toBe(1);
    expect(pageSource).not.toContain("isProviderSwitchedOff(info.id)");
    expect(pageSource).not.toContain("handleProviderSwitch(info.id");
  });

  // ---- what the toggle does --------------------------------------------------------
  it("a card WITH connections keeps the base behaviour: the toggle pauses its connections", () => {
    for (const source of bothCards()) {
      expect(cornerToggle(source)).toContain("onChange={(next) => (switchedOff || stats.total === 0 ? onSwitch?.(next) : onToggle?.(next))}");
    }
    // …through the untouched bulk PUT /api/providers/{id} { isActive } per connection
    const toggle = pageSource.match(/const handleToggleProvider = async \(providerId, authType, newActive\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(toggle).toBeDefined();
    expect(toggle).toContain("fetch(`/api/providers/${c.id}`, {");
    expect(toggle).toContain("body: JSON.stringify({ isActive: newActive })");
    expect(toggle).not.toContain("/api/providers/disabled");
    // every call site still wires onToggle to it: the 5 built-in cards …
    expect(pageSource.match(/onToggle=\{\(active\) =>\s*handleToggleProvider\(key,/g)?.length).toBe(5);
    // … and the compatible node, whose toggle keeps its base meaning
    expect(count(pageSource, "onToggle={(active) =>")).toBe(6);
  });

  // ---- the switch path, executed ---------------------------------------------------
  // The real source of `handleProviderSwitch` is taken out of page.js and run with stubbed
  // fetch, notify and the state setter, so these tests observe behaviour, not text. The real
  // corner toggle of each card decides what the handler is given: its `onChange` expression is
  // evaluated with the Toggle contract (onChange(!checked)).
  // the card's own `off` expression, run with the two inputs it has in the component
  const cardOff = (name, allDisabled, switchedOff) => new Function(
    "allDisabled", "switchedOff",
    `const off = ${card(name).match(/const off = ([^;]+);/)[1]}; return off;`,
  )(allDisabled, switchedOff);
  // a responder for the stubbed fetch: () => Promise<{ ok, status, json }>
  const response = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const ok = (disabled) => response(200, { disabled });
  // runs the handler for `provider`, with the argument the card's own toggle passes for a click
  // on a card whose connections/switch state is `off`
  const clickToggle = async ({ name, off, total = 0, switchedOff = false, current = [], respond = ok([]) }) => {
    const requests = [];
    const notifications = [];
    const toggles = [];
    const notify = { error: (message) => notifications.push(message) };
    let state = [...current];
    const setDisabledProviders = (update) => { state = typeof update === "function" ? update(state) : update; };
    const fetchMock = async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ url, method: init.method, contentType: init.headers["Content-Type"], body, optimistic: [...state] });
      return respond(body);
    };
    const handle = new Function(
      "fetch", "notify", "setDisabledProviders", "disabledProviders",
      `${switchHandler()}; return handleProviderSwitch;`,
    )(fetchMock, notify, setDisabledProviders, [...current]);
    const onChange = cornerToggle(card(name)).match(/onChange=\{(.*)\}/)?.[1];
    const onToggle = (next) => toggles.push(next);
    const onSwitch = (next) => handle("opencode", next);
    // the card's own arrow function, evaluated with the props and the consts it closes over
    const switchClick = new Function("stats", "onToggle", "onSwitch", "switchedOff", `return (${onChange});`)(
      { total }, onToggle, onSwitch, switchedOff,
    );
    // Toggle: checked={!off}  ->  onChange(!checked) = onChange(off)
    await switchClick(off);
    return { requests, notifications, state, toggles };
  };

  it("a card WITHOUT connections: clicking the toggle of an enabled card writes PUT /api/providers/disabled { provider, disabled: true }", async () => {
    for (const name of ["ProviderCard", "ApiKeyProviderCard"]) {
      const { requests, state, toggles, notifications } = await clickToggle({ name, off: false, respond: ok(["opencode"]) });
      expect(toggles, name).toEqual([]);                                // not the connection handler
      expect(notifications, name).toEqual([]);
      expect(requests, name).toHaveLength(1);
      expect(requests[0], name).toMatchObject({ url: "/api/providers/disabled", method: "PUT", contentType: "application/json", body: { provider: "opencode", disabled: true } });
      expect(state, name).toEqual(["opencode"]);
    }
  });

  it("a switched-off card: clicking its toggle enables it again (writes disabled: false)", async () => {
    for (const name of ["ProviderCard", "ApiKeyProviderCard"]) {
      const { requests, state } = await clickToggle({ name, off: true, current: ["opencode"], respond: ok([]) });
      expect(requests[0].body, name).toEqual({ provider: "opencode", disabled: false });
      expect(state, name).toEqual([]);
    }
  });

  it("updates optimistically and restores the previous set on failure", async () => {
    for (const name of ["ProviderCard", "ApiKeyProviderCard"]) {
      const { requests, state, notifications } = await clickToggle({
        name, off: false,
        respond: response(500, { error: "Failed to update disabled providers" }),
      });
      expect(requests[0].optimistic, name).toEqual(["opencode"]);       // already off when the request goes out
      expect(state, name).toEqual([]);                                  // …and back to the previous set
      expect(notifications, name).toEqual(["Failed to update disabled providers"]);
    }
  });

  it("restores the previous set and notifies when the request itself fails", async () => {
    const { requests, state, notifications } = await clickToggle({ name: "ProviderCard", off: false, current: ["kimi"], respond: () => Promise.reject(new TypeError("Failed to fetch")) });
    expect(requests[0].optimistic).toEqual(["kimi", "opencode"]);
    expect(state).toEqual(["kimi"]);
    expect(notifications).toEqual(["Failed to fetch"]);
  });

  it("trusts the server's list after a successful write", async () => {
    // the server returns the whole canonical list; whatever it says is the new state
    const { state } = await clickToggle({ name: "ProviderCard", off: false, current: ["kimi"], respond: ok(["opencode"]) });
    expect(state).toEqual(["opencode"]);
  });

  it("a non-array answer leaves the optimistic state in place", async () => {
    const { state } = await clickToggle({ name: "ProviderCard", off: false, respond: response(200, { disabled: "opencode" }) });
    expect(state).toEqual(["opencode"]);
  });

  it("a card WITH connections: the same click still goes to the connection handler only", async () => {
    for (const name of ["ProviderCard", "ApiKeyProviderCard"]) {
      const { requests, state, toggles } = await clickToggle({ name, off: false, total: 2, respond: ok(["opencode"]) });
      expect(toggles, name).toEqual([false]);                           // pause both connections
      expect(requests, name).toEqual([]);                               // no switch write
      expect(state, name).toEqual([]);
    }
  });
  // ---- routing of the corner toggle: connection pause or provider switch? ---------------
  // A card WITH connections whose provider the operator switched off. The toggle reads
  // `checked={!off}` = off. The click must clear the OPERATOR switch (otherwise a provider with
  // connections could never be switched on again from the UI) and must not touch the connections.
  const routes = (toggles, requests) => ({
    toConnections: toggles,                                           // what onToggle received
    toSwitch: requests.map((r) => [r.method, r.url, r.body]),         // the PUT to the switch route
  });
  const BOTH = ["ProviderCard", "ApiKeyProviderCard"];

  it("provider WITH connections, switched off: the toggle is off and one click clears the provider switch, not the connections", async () => {
    for (const name of BOTH) {
      // checked={!off}, and off is true here -> the toggle is OFF for this card
      expect(card(name)).toContain("checked={!off}");
      expect(cardOff(name, false, true), name).toBe(true);
      const { toggles, requests, state } = await clickToggle({ name, off: true, total: 2, switchedOff: true, current: ["opencode"], respond: ok([]) });
      expect(routes(toggles, requests), name).toEqual({ toConnections: [], toSwitch: [["PUT", "/api/providers/disabled", { provider: "opencode", disabled: false }]] });
      expect(state, name).toEqual([]);
    }
  });

  it("provider WITH connections, NOT switched off: the toggle keeps its base routing to the connections", async () => {
    for (const name of BOTH) {
      expect(cardOff(name, false, false), name).toBe(false);
      const { toggles, requests } = await clickToggle({ name, off: false, total: 2, switchedOff: false });
      expect(routes(toggles, requests), name).toEqual({ toConnections: [false], toSwitch: [] });   // pause both
    }
  });

  it("provider WITH connections, all paused, NOT switched off: the click resumes the connections (base)", async () => {
    for (const name of BOTH) {
      expect(cardOff(name, true, false), name).toBe(true);
      const { toggles, requests } = await clickToggle({ name, off: true, total: 2, switchedOff: false });
      expect(routes(toggles, requests), name).toEqual({ toConnections: [true], toSwitch: [] });
    }
  });

  it("provider WITH connections, switched off AND all its connections paused: the click clears the provider switch; the card still shows Disabled until the connections are resumed", async () => {
    // End state agreed with the reviewer: the provider switch is cleared, the connections stay
    // paused, so `off` stays true through allDisabled and the card keeps the "Disabled" badge;
    // the NEXT click is an ordinary base click and resumes the connections.
    for (const name of BOTH) {
      expect(cardOff(name, true, true), name).toBe(true);
      const { toggles, requests, state } = await clickToggle({ name, off: true, total: 2, switchedOff: true, current: ["opencode"], respond: ok([]) });
      expect(routes(toggles, requests), name).toEqual({ toConnections: [], toSwitch: [["PUT", "/api/providers/disabled", { provider: "opencode", disabled: false }]] });
      expect(state, name).toEqual([]);                                // provider switch cleared …
      expect(cardOff(name, true, false), name).toBe(true);             // … but allDisabled still makes the card off
      // the badge branch the card takes while off: the base "Disabled" badge
      const offBranch = card(name).match(/\{off \? \(\s*<Badge variant="default" size="sm">[\s\S]*?Disabled[\s\S]*?<\/Badge>/)?.[0];
      expect(offBranch, name).toBeTruthy();
      expect(count(offBranch, "Disabled"), name).toBe(1);
      // the next click (switch cleared, allDisabled unchanged) routes to the connections again
      const next = await clickToggle({ name, off: true, total: 2, switchedOff: false });
      expect(routes(next.toggles, next.requests), name).toEqual({ toConnections: [true], toSwitch: [] });
    }
  });

  it("loads the switched-off set together with the connections (no third request)", () => {
    const effect = pageSource.match(/const fetchData = async \(\) => \{[\s\S]*?\n    \};/)?.[0];
    expect(effect).toBeDefined();
    expect(effect).toContain("connectionsData.disabledProviders");
    // guarded by the response's own ok, like the connections are
    expect(effect).toMatch(/if \(connectionsRes\.ok\) \{\s*setConnections\(connectionsData\.connections \|\| \[\]\);\s*setDisabledProviders\(/);
    expect(effect).not.toContain('fetch("/api/providers/disabled")');
    expect(count(effect, 'fetch("')).toBe(2);
  });

  // ---- the initial load, executed --------------------------------------------------
  // runs the page's `fetchData` with a stubbed fetch and recording state setters
  const runFetchData = async ({ providers, nodes = { ok: true, body: { nodes: [{ id: "n1" }] } } }) => {
    const calls = { fetch: [], setConnections: [], setDisabledProviders: [], setProviderNodes: [] };
    calls.setLoading = [];
    const fetchMock = async (url) => {
      calls.fetch.push(url);
      const spec = url === "/api/providers" ? providers : nodes;
      return { ok: spec.ok, status: spec.ok ? 200 : 500, json: async () => spec.body };
    };
    const fetchData = new Function(
      "fetch", "setConnections", "setDisabledProviders", "setProviderNodes", "setLoading",
      `${pageSource.match(/const fetchData = async \(\) => \{[\s\S]*?\n    \};/)?.[0]}; return fetchData;`,
    )(fetchMock, (v) => calls.setConnections.push(v), (v) => calls.setDisabledProviders.push(v), (v) => calls.setProviderNodes.push(v), (v) => calls.setLoading.push(v));
    await fetchData();
    return calls;
  };

  it("loads the switched-off set together with the connections, from the same two requests", async () => {
    const calls = await runFetchData({ providers: { ok: true, body: { connections: [{ id: "c1" }], disabledProviders: ["opencode"] } } });
    expect(calls.fetch).toEqual(["/api/providers", "/api/provider-nodes"]);
    expect(calls.setConnections).toEqual([[{ id: "c1" }]]);
    expect(calls.setDisabledProviders).toEqual([["opencode"]]);
    expect(calls.setProviderNodes).toEqual([[{ id: "n1" }]]);
  });

  it("an answer without the list leaves nothing switched off", async () => {
    const calls = await runFetchData({ providers: { ok: true, body: { connections: [] } } });
    expect(calls.setDisabledProviders).toEqual([[]]);
  });

  it("a failed /api/providers answer touches neither the connections nor the switched-off set", async () => {
    const calls = await runFetchData({ providers: { ok: false, body: { error: "boom" } } });
    expect(calls.setConnections).toEqual([]);
    expect(calls.setDisabledProviders).toEqual([]);
    expect(calls.setProviderNodes).toEqual([[{ id: "n1" }]]);
  });

  it("a switched-off list that is not an array loads as an empty list", async () => {
    // a string or an object must not reach the state: the page calls .includes on it
    for (const bad of ["opencode", { opencode: true }, null]) {
      const calls = await runFetchData({ providers: { ok: true, body: { connections: [], disabledProviders: bad } } });
      expect(calls.setDisabledProviders, JSON.stringify(bad)).toEqual([[]]);
    }
  });

  it("the page's switched-off check follows the list that was loaded", async () => {
    // the real isProviderSwitchedOff, run against what fetchData put into the state
    const calls = await runFetchData({ providers: { ok: true, body: { connections: [], disabledProviders: ["opencode"] } } });
    const state = calls.setDisabledProviders.at(-1);
    const isProviderSwitchedOff = new Function(
      "disabledProviders",
      `${pageSource.match(/const isProviderSwitchedOff = \(providerId\) => [^\n]+/)?.[0]}; return isProviderSwitchedOff;`,
    )(state);
    expect(state).toEqual(["opencode"]);
    expect(isProviderSwitchedOff("opencode")).toBe(true);
    expect(isProviderSwitchedOff("kimi")).toBe(false);
  });

  // ---- what the card shows ---------------------------------------------------------
  it("the toggle is on unless the connections are paused or the provider is switched off", () => {
    for (const source of bothCards()) {
      expect(source).toContain("const off = allDisabled || !!switchedOff;");
      expect(cornerToggle(source)).toContain("checked={!off}");
    }
  });

  it("a switched-off noAuth card shows the base \"Disabled\" badge and is de-emphasised", () => {
    // the base used allDisabled (always false without connections) for both
    for (const source of bothCards()) {
      expect(source).toContain('${off ? "opacity-50" : ""}');
      expect(source).not.toContain('${allDisabled ? "opacity-50" : ""}');
      expect(source).not.toMatch(/\{allDisabled \? \(/);
    }
    const disabled = card("ProviderCard").match(/\{off \? \(\s*<Badge variant="default" size="sm">[\s\S]*?<\/Badge>/)?.[0];
    expect(disabled).toBeDefined();
    expect(disabled).toContain("pause_circle");
    expect(count(disabled, "Disabled")).toBe(1);
  });

  it("an enabled noAuth card still shows the green \"Ready\" badge", () => {
    expect(card("ProviderCard")).toMatch(/\) : isNoAuth \? \(\s*<Badge variant="success" size="sm" dot>Ready<\/Badge>/);
  });

  it("the two optional props are declared for both cards", () => {
    for (const name of ["ProviderCard", "ApiKeyProviderCard"]) {
      const pt = pageSource.match(new RegExp(`${name}\\.propTypes = \\{[\\s\\S]*?\\n\\};`))?.[0];
      expect(pt, name).toBeDefined();
      expect(pt).toContain("switchedOff: PropTypes.bool,");
      expect(pt).toContain("onSwitch: PropTypes.func,");
    }
    expect(card("ProviderCard")).toContain("function ProviderCard({ providerId, provider, stats, authType, onToggle, switchedOff, onSwitch }) {");
  });
});
