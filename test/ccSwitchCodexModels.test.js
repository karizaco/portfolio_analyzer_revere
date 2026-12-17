'use strict';

// The tool that keeps VS Code's Agents layout honest about the model that is
// actually serving must be testable WITHOUT the machine it runs on: no
// network, no CC Switch, no VS Code, no live configuration. Every function
// that decides what to write is therefore pure -- it takes the state it was
// given and returns the state it would write.
//
// The regression these tests protect is the one that produced the original
// confusion: the Codex agent host advertised "grok-4.6" while the CC Switch
// proxy was serving MiniMax-M3.1-Flash. The fix is that the model id the
// endpoint advertises has to be the model the provider actually serves, and
// that has to keep holding after a provider switch.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const {
  parseToml,
  topLevelModel,
  replaceTopLevelModel,
  providerConfig,
  resolveEffectiveProvider,
  syncCatalog,
  buildEndpointModel,
  findCustomEndpoint,
  patchChatLanguageModels,
  endpointAdvertisedModels,
  readByokSetting,
  pruneAgentHostModelConfig,
  detectDrift,
} = require('../tools/ccSwitchCodexModels');

const PROVIDER_TOML = [
  'model = "MiniMax-M3.1-Flash"',
  'model_reasoning_effort = "high"',
  'model_provider = "custom"',
  '',
  '[model_providers]',
  '',
  '[model_providers.custom]',
  'name = "minimax_en"',
  'base_url = "https://api.minimax.io/v1"',
  'wire_api = "responses"',
].join('\n');

function providerRow(overrides) {
  return Object.assign({
    id: '1501dd17-e561-4baf-87e6-2a4ec1e06c11',
    app_type: 'codex',
    name: 'MiniMax [NEW]',
    category: 'cn_official',
    is_current: 0,
    in_failover_queue: 1,
    settings_config: JSON.stringify({ auth: { OPENAI_API_KEY: 'secret' }, config: PROVIDER_TOML }),
  }, overrides || {});
}

function baseState(overrides) {
  return Object.assign({
    realModel: 'MiniMax-M3.1-Flash',
    configModel: 'MiniMax-M3.1-Flash',
    catalogModels: ['MiniMax-M3.1-Flash', 'MiniMax-M3'],
    advertisedModels: ['MiniMax-M3.1-Flash'],
    agentHostModels: [],
    traffic: [],
    byokEnabled: false,
  }, overrides || {});
}

// ------------------------------------------------------------ toml io ----

test('parseToml reads root keys and table keys', () => {
  const parsed = parseToml(PROVIDER_TOML);
  assert.equal(parsed.root.model, 'MiniMax-M3.1-Flash');
  assert.equal(parsed.root.model_reasoning_effort, 'high');
  assert.equal(parsed.root.model_provider, 'custom');
  assert.equal(parsed.tables['model_providers.custom'].base_url, 'https://api.minimax.io/v1');
});

test('parseToml ignores comments and keeps quoted values whole', () => {
  const parsed = parseToml('# a comment\nmodel = "a # b"  # trailing\nflag = true\n');
  assert.equal(parsed.root.model, 'a # b');
  assert.equal(parsed.root.flag, true);
});

test('topLevelModel ignores a model key that lives inside a table', () => {
  const text = 'model = "top"\n\n[section]\nmodel = "inner"\n';
  assert.equal(topLevelModel(text), 'top');
});

test('replaceTopLevelModel rewrites only the top level model', () => {
  const text = 'model = "old"\n\n[agents]\ndefault_subagent_model = "old"\n';
  const result = replaceTopLevelModel(text, 'new');
  assert.equal(result.changed, true);
  assert.equal(result.previous, 'old');
  assert.equal(result.text, 'model = "new"\n\n[agents]\ndefault_subagent_model = "old"\n');
});

test('replaceTopLevelModel reports no change when the model already matches', () => {
  const result = replaceTopLevelModel('model = "same"\n', 'same');
  assert.equal(result.changed, false);
  assert.equal(result.text, 'model = "same"\n');
});

test('replaceTopLevelModel keeps the rest of the file byte for byte', () => {
  const text = 'model = "old"\r\nopenai_base_url = "http://127.0.0.1:15721/v1"\r\n\r\n[mcp_servers.x]\r\ncommand = "python"\r\n';
  const result = replaceTopLevelModel(text, 'new');
  assert.ok(result.text.includes('\r\n'));
  assert.ok(result.text.includes('command = "python"'));
  assert.equal(result.text.split('\r\n')[0], 'model = "new"');
});

// ------------------------------------------------- provider resolution ----

test('providerConfig reads the model and the upstream url from the provider toml', () => {
  const config = providerConfig(providerRow());
  assert.equal(config.model, 'MiniMax-M3.1-Flash');
  assert.equal(config.baseUrl, 'https://api.minimax.io/v1');
  assert.equal(config.modelProvider, 'custom');
});

test('providerConfig survives a provider whose settings are not json', () => {
  const config = providerConfig(providerRow({ settings_config: 'not json' }));
  assert.equal(config.model, null);
  assert.equal(config.baseUrl, null);
});

test('the live proxy route wins over the is_current flag', () => {
  const routed = providerRow({ id: 'routed', name: 'Routed' });
  const current = providerRow({ id: 'current', name: 'Current', is_current: 1 });
  const resolved = resolveEffectiveProvider([current, routed], {
    apps: { codex: { proxy_route: 'routed' } },
  }, {});
  assert.equal(resolved.provider.id, 'routed');
  assert.match(resolved.source, /live-state/);
});

test('is_current is the fallback when there is no live proxy route', () => {
  const current = providerRow({ id: 'current', name: 'Current', is_current: 1 });
  const resolved = resolveEffectiveProvider([current], { apps: {} }, {});
  assert.equal(resolved.provider.id, 'current');
  assert.match(resolved.source, /is_current/);
});

test('the settings.json provider name is the last fallback', () => {
  const named = providerRow({ id: 'named', name: 'Named' });
  const resolved = resolveEffectiveProvider([named], null, { currentProviderCodex: 'named' });
  assert.equal(resolved.provider.id, 'named');
  assert.match(resolved.source, /currentProviderCodex/);
});

test('an unknown live route falls through instead of resolving to nothing', () => {
  const current = providerRow({ id: 'current', name: 'Current', is_current: 1 });
  const resolved = resolveEffectiveProvider([current], { apps: { codex: { proxy_route: 'gone' } } }, {});
  assert.equal(resolved.provider.id, 'current');
});

// ------------------------------------------------------------- catalog ----

test('syncCatalog adds the live model when the catalog does not have it', () => {
  const catalog = { models: [{ slug: 'MiniMax-M3', display_name: 'MiniMax-M3', description: 'MiniMax-M3', priority: 1001 }] };
  const result = syncCatalog(catalog, 'MiniMax-M3.1-Flash');
  assert.equal(result.changed, true);
  assert.equal(result.added, true);
  const slugs = result.catalog.models.map((m) => m.slug);
  assert.deepEqual(slugs, ['MiniMax-M3', 'MiniMax-M3.1-Flash']);
  const added = result.catalog.models[1];
  assert.equal(added.display_name, 'MiniMax-M3.1-Flash');
  assert.equal(added.description, 'MiniMax-M3.1-Flash');
  assert.ok(added.priority > 1001);
});

test('syncCatalog rebuilds the base instructions for the model it adds', () => {
  const catalog = { models: [{ slug: 'Old', display_name: 'Old', base_instructions: 'You are Codex, a coding agent based on Old.' }] };
  const result = syncCatalog(catalog, 'New');
  assert.equal(result.catalog.models[1].base_instructions, 'You are Codex, a coding agent based on New.');
});

test('syncCatalog refreshes a stale display name without touching anything else', () => {
  const catalog = { models: [{ slug: 'Real', display_name: 'stale name', description: 'stale name', priority: 7 }] };
  const result = syncCatalog(catalog, 'Real');
  assert.equal(result.changed, true);
  assert.equal(result.added, false);
  assert.equal(result.catalog.models.length, 1);
  assert.equal(result.catalog.models[0].display_name, 'Real');
  assert.equal(result.catalog.models[0].priority, 7);
});

test('syncCatalog is a no-op when the catalog already agrees', () => {
  const catalog = { models: [{ slug: 'Real', display_name: 'Real', description: 'Real' }] };
  const result = syncCatalog(catalog, 'Real');
  assert.equal(result.changed, false);
});

// ------------------------------------------------- vs code byok endpoint ----

test('the endpoint model id follows the live model', () => {
  const model = buildEndpointModel('MiniMax-M3.1-Flash', {
    id: 'grok-4.6',
    name: 'CC Switch \u00b7 Grok 4.6',
    url: 'http://127.0.0.1:15721/v1/chat/completions',
    toolCalling: true,
    vision: true,
    maxInputTokens: 128000,
    maxOutputTokens: 16000,
  });
  assert.equal(model.id, 'MiniMax-M3.1-Flash');
  assert.equal(model.name, 'CC Switch \u00b7 MiniMax-M3.1-Flash');
  assert.equal(model.url, 'http://127.0.0.1:15721/v1/chat/completions');
  assert.equal(model.toolCalling, true);
});

test('the endpoint keeps its url and capabilities when the model changes', () => {
  const model = buildEndpointModel('New-Model', {
    id: 'grok-4.5',
    url: 'http://127.0.0.1:15721/v1/chat/completions',
    toolCalling: true,
    vision: true,
    maxInputTokens: 128000,
    maxOutputTokens: 16000,
  });
  assert.equal(model.url, 'http://127.0.0.1:15721/v1/chat/completions');
  assert.equal(model.maxInputTokens, 128000);
  assert.equal(model.maxOutputTokens, 16000);
});

test('patchChatLanguageModels replaces the advertised model ids', () => {
  const doc = [
    { name: 'xAI', vendor: 'xai', apiKey: '${input:chat.lm.secret.-16170b51}' },
    {
      name: 'CC Switch',
      vendor: 'customendpoint',
      apiType: 'chat-completions',
      models: [
        { id: 'grok-4.5', name: 'CC Switch \u00b7 Grok 4.5', url: 'http://127.0.0.1:15721/v1/chat/completions' },
        { id: 'grok-4.6', name: 'CC Switch \u00b7 Grok 4.6', url: 'http://127.0.0.1:15721/v1/chat/completions' },
      ],
      apiKey: '${input:chat.lm.secret.cc-switch}',
    },
  ];
  const result = patchChatLanguageModels(doc, 'MiniMax-M3.1-Flash');
  assert.equal(result.changed, true);
  assert.deepEqual(endpointAdvertisedModels(result.doc), ['MiniMax-M3.1-Flash']);
  assert.equal(result.doc[0].name, 'xAI');
  assert.equal(result.doc[1].apiKey, '${input:chat.lm.secret.cc-switch}');
  assert.equal(result.doc[1].apiType, 'chat-completions');
});

test('patchChatLanguageModels reports no change when the endpoint is already right', () => {
  const doc = [{
    name: 'CC Switch',
    vendor: 'customendpoint',
    models: [{
      id: 'Real',
      name: 'CC Switch \u00b7 Real',
      url: 'http://127.0.0.1:15721/v1/chat/completions',
      toolCalling: true,
      vision: true,
      maxInputTokens: 128000,
      maxOutputTokens: 16000,
    }],
  }];
  const result = patchChatLanguageModels(doc, 'Real');
  assert.equal(result.changed, false);
});

test('patchChatLanguageModels leaves a document without a custom endpoint alone', () => {
  const doc = [{ name: 'xAI', vendor: 'xai' }];
  const result = patchChatLanguageModels(doc, 'Real');
  assert.equal(result.changed, false);
  assert.equal(findCustomEndpoint(result.doc), null);
});

// ------------------------------------------------ vs code settings / state ----

test('readByokSetting reads the flag out of a jsonc settings file', () => {
  const file = path.join(os.tmpdir(), `cc-switch-models-settings-${process.pid}.json`);
  fs.writeFileSync(file, '{\n  /* a comment */\n  "chat.agentHost.byokModels.enabled": false,\n}\n');
  try {
    assert.equal(readByokSetting(file), false);
  } finally {
    fs.unlinkSync(file);
  }
});

test('readByokSetting returns null when the setting is absent', () => {
  const file = path.join(os.tmpdir(), `cc-switch-models-nosetting-${process.pid}.json`);
  fs.writeFileSync(file, '{ "chat.something.else": true }\n');
  try {
    assert.equal(readByokSetting(file), null);
  } finally {
    fs.unlinkSync(file);
  }
});

test('pruneAgentHostModelConfig drops stale model entries and keeps the rest', () => {
  const config = {
    'agent-host-codex:@provider=vscode-proxy:gpt-5.3-codex': {},
    'agent-host-codex:@provider=vscode-proxy:gpt-5.2': { thinkingLevel: 'xhigh' },
    'agent-host-codex:@provider=openai:grok-4.6': {},
  };
  const result = pruneAgentHostModelConfig(config, ['MiniMax-M3.1-Flash']);
  assert.equal(result.changed, true);
  assert.deepEqual(result.removed, ['grok-4.6']);
  assert.deepEqual(Object.keys(result.config), [
    'agent-host-codex:@provider=vscode-proxy:gpt-5.3-codex',
    'agent-host-codex:@provider=vscode-proxy:gpt-5.2',
  ]);
});

test('pruneAgentHostModelConfig keeps an entry for the live model', () => {
  const config = { 'agent-host-codex:@provider=openai:MiniMax-M3.1-Flash': {} };
  const result = pruneAgentHostModelConfig(config, ['MiniMax-M3.1-Flash']);
  assert.equal(result.changed, false);
  assert.equal(Object.keys(result.config).length, 1);
});

// ---------------------------------------------------------------- drift ----

test('detectDrift reports the stale endpoint model', () => {
  const drift = detectDrift(baseState({ advertisedModels: ['grok-4.5', 'grok-4.6', 'grok-4.7'] }));
  const messages = drift.map((d) => d.message).join('\n');
  assert.match(messages, /VS Code advertises grok-4.5, grok-4.6, grok-4.7/);
});

test('detectDrift reports a config.toml that names another model', () => {
  const drift = detectDrift(baseState({ configModel: 'grok-4.6' }));
  assert.ok(drift.some((d) => /config\.toml model is "grok-4\.6"/.test(d.message)));
});

test('detectDrift reports the stale entries the Agents layout still lists', () => {
  const drift = detectDrift(baseState({
    agentHostModels: [{ identifier: 'agent-host-codex:@provider=openai:grok-4.6', name: 'grok-4.6' }],
  }));
  assert.ok(drift.some((d) => /still lists .*grok-4\.6/.test(d.message)));
});

test('detectDrift is quiet when every surface agrees', () => {
  const drift = detectDrift(baseState());
  assert.deepEqual(drift, []);
});

test('detectDrift says the traffic asked for another model without calling it an error', () => {
  const drift = detectDrift(baseState({
    traffic: [{ requestedModel: 'grok-4.6', servedModel: 'MiniMax-M3.1-Flash' }],
  }));
  const info = drift.filter((d) => d.level === 'info');
  assert.equal(info.length, 1);
  assert.match(info[0].message, /asked for "grok-4\.6"/);
});

test('detectDrift is an error when no live model can be resolved at all', () => {
  const drift = detectDrift(baseState({ realModel: null }));
  assert.equal(drift.length, 1);
  assert.equal(drift[0].level, 'error');
});
