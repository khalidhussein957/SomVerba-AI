import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {previewNames, previewConfigs, deployPreview} from './branch-preview.mjs';

test('branch identities cannot collide through slug normalization or target staging', () => {
  const first = previewNames('feature/a', 'somalia'), second = previewNames('feature-a', 'somalia');
  assert.notEqual(first.web, second.web);
  assert.notEqual(first.bucket, second.bucket);
  assert.notEqual(first.database, second.database);
  assert.deepEqual(first, previewNames('feature/a', 'somalia'));
  for (const branch of ['', 'main', 'master', 'dev', 'codex/staging-deployment']) assert.throws(() => previewNames(branch, 'somalia'));
  assert.throws(() => previewNames('feature/a', 'evil.example/path'));
});

test('every deployment binds its own private API, database, files and exact auth origin', () => {
  const base = {name: 'production', workers_dev: true, env: {staging: {name: 'staging', previews: {services: ['staging']}}}};
  const first = previewNames('feature/a', 'somalia'), second = previewNames('feature/b', 'somalia');
  for (const names of [first, second]) {
    const {api, web} = previewConfigs(base, base, names, 'account', `hd-${names.database}`);
    assert.deepEqual(web.services, [{binding: 'API', service: names.api}]);
    assert.deepEqual(api.hyperdrive, [{binding: 'HYPERDRIVE', id: `hd-${names.database}`}]);
    assert.deepEqual(api.r2_buckets, [{binding: 'FILES', bucket_name: names.bucket}]);
    assert.equal(api.vars.NEON_AUTH_URL, names.origin);
    assert.equal(web.vars.NEON_AUTH_URL, names.origin);
    assert.equal(api.workers_dev, false);
    assert.equal(api.preview_urls, false);
    assert.deepEqual(api.triggers.crons, []);
    assert.equal(api.env, undefined);
    assert.equal(web.previews, undefined);
  }
});

test('missing provisioning credentials fails before any remote request', async () => {
  await assert.rejects(deployPreview({PREVIEW_BRANCH: 'feature/test', CLOUDFLARE_WORKERS_SUBDOMAIN: 'somalia'}), /CLOUDFLARE_ACCOUNT_ID|Linux\/WSL/);
});

test('actual config preserves staging while native previews have no shared backend fallback', async () => {
  const apiBase = JSON.parse(await readFile(new URL('../apps/api/wrangler.jsonc', import.meta.url), 'utf8'));
  const webBase = JSON.parse(await readFile(new URL('../apps/website/wrangler.jsonc', import.meta.url), 'utf8'));
  assert.deepEqual(webBase.env.staging.services, [{binding: 'API', service: 'somverba-api-staging'}]);
  assert.deepEqual(webBase.env.staging.previews.services, []);
  const before = JSON.stringify([apiBase, webBase]);
  const names = previewNames('codex/test', 'somalia');
  const configs = previewConfigs(apiBase, webBase, names, 'account', 'hyperdrive');
  assert.equal(configs.web.assets.binding, 'ASSETS');
  assert.equal(configs.api.vars.NEON_AUTH_URL, configs.web.vars.NEON_AUTH_URL);
  assert.equal(JSON.stringify([apiBase, webBase]), before);
});
