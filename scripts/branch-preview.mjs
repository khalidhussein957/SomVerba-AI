import {createHash, createHmac} from 'node:crypto';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
export function previewNames(branch, subdomain) {
  if (!branch || ['main', 'master', 'dev', 'codex/staging-deployment'].includes(branch)) throw Error('A feature branch is required');
  if (!/^[a-z0-9-]+$/.test(subdomain)) throw Error('Invalid workers.dev subdomain');
  const id = createHash('sha256').update(branch).digest('hex').slice(0, 16);
  const api = `somverba-api-pr-${id}`, web = `somverba-web-pr-${id}`;
  return {api, web, bucket: `somverba-files-pr-${id}`, database: `somverba-preview-${id}`, origin: `https://${web}.${subdomain}.workers.dev`};
}

export function previewConfigs(apiBase, webBase, names, account, hyperdrive) {
  const flatten = base => {
    const {env, ...config} = base;
    const {previews, ...staging} = env.staging;
    return {...config, ...staging, account_id: account};
  };
  const vars = {SOMVERBA_ENVIRONMENT: 'preview', NEON_AUTH_URL: names.origin};
  return {
    api: {...flatten(apiBase), name: names.api, workers_dev: false, preview_urls: false,
      triggers: {crons: []}, vars, hyperdrive: [{binding: 'HYPERDRIVE', id: hyperdrive}],
      r2_buckets: [{binding: 'FILES', bucket_name: names.bucket}]},
    web: {...flatten(webBase), name: names.web, workers_dev: true, preview_urls: false,
      vars: {...vars, SITE_URL: names.origin}, services: [{binding: 'API', service: names.api}]},
  };
}

async function run(command, args, cwd, input) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {cwd, stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit']});
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(Error(`${command} exited ${code}`)));
    if (input) child.stdin.end(input);
  });
}

export async function deployPreview(env = process.env) {
  if (process.platform === 'win32') throw Error('Run preview provisioning on Linux/WSL or the GitHub Actions runner');
  const required = key => {if (!env[key]) throw Error(`Configure ${key}`); return env[key];};
  const names = previewNames(required('PREVIEW_BRANCH'), required('CLOUDFLARE_WORKERS_SUBDOMAIN'));
  const account = required('CLOUDFLARE_ACCOUNT_ID');
  const cfToken = required('CLOUDFLARE_API_TOKEN');
  const neonKey = required('NEON_API_KEY'), project = required('NEON_PROJECT_ID');
  const parentId = required('NEON_PREVIEW_PARENT_BRANCH_ID');
  const role = required('NEON_PREVIEW_ROLE'), database = required('NEON_PREVIEW_DATABASE');
  let secrets;
  try {secrets = JSON.parse(required('PREVIEW_API_SECRETS'));}
  catch {throw Error('Configure PREVIEW_API_SECRETS as a valid JSON object');}
  if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) throw Error('PREVIEW_API_SECRETS must be a JSON object');
  for (const key of ['NEON_AUTH_SECRET', 'AUTH_RESEND_KEY', 'NEON_EMAIL_FROM']) {
    if (typeof secrets[key] !== 'string' || !secrets[key]) throw Error(`PREVIEW_API_SECRETS requires ${key}`);
  }
  if (secrets.NEON_AUTH_SECRET.length < 32) throw Error('Preview auth secret must contain at least 32 characters');
  const allowed = /^(NEON_AUTH_SECRET|AUTH_RESEND_KEY|NEON_EMAIL_FROM|NEON_ADMIN_EMAILS|NEON_GOOGLE_CLIENT_ID|NEON_GOOGLE_CLIENT_SECRET|OPENROUTER_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|AI_DEFAULT_MODEL|NEXT_PUBLIC_EXTENSION_IDS)$/;
  for (const [key, value] of Object.entries(secrets)) {
    if (!allowed.test(key) || typeof value !== 'string') throw Error(`Unsupported preview secret: ${key}`);
  }
  // Stable per-branch signing keys prevent cookies from another preview being accepted.
  secrets.NEON_AUTH_SECRET = createHmac('sha256', secrets.NEON_AUTH_SECRET).update(names.web).digest('hex');
  async function api(base, token, resource, method = 'GET', body) {
    const response = await fetch(base + resource, {method, signal: AbortSignal.timeout(30000), headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body)});
    if (!response.ok) throw Error(`${method} ${resource.split('?')[0]} failed (${response.status})`);
    const result = await response.json();
    if (result.success === false) throw Error(`Cloudflare rejected ${method} ${resource.split('?')[0]}`);
    return result;
  }
  const neon = (resource, method, body) => api(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(project)}`, neonKey, resource, method, body);
  const cf = async (resource, method, body) => (await api(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}`, cfToken, resource, method, body)).result;
  const parent = (await neon(`/branches/${encodeURIComponent(parentId)}`)).branch;
  if (parent.name !== 'preview-template' || parent.default) throw Error('Neon parent must be a non-default branch named preview-template with sanitized data');
  const branches = (await neon('/branches?limit=1000')).branches;
  let branch = branches.find(item => item.name === names.database);
  if (branch && branch.parent_id !== parentId) throw Error('Existing preview database has a different parent');
  if (!branch) branch = (await neon('/branches', 'POST', {branch: {name: names.database, parent_id: parentId}, endpoints: [{type: 'read_write'}]})).branch;
  const query = new URLSearchParams({branch_id: branch.id, database_name: database, role_name: role, pooled: 'false'});
  const connection = new URL((await neon(`/connection_uri?${query}`)).uri);
  if (!connection.hostname.endsWith('.neon.tech')) throw Error('Expected a Neon database connection');
  const configs = await cf('/hyperdrive/configs');
  let hyperdrive = configs.find(item => item.name === names.database);
  if (hyperdrive && hyperdrive.origin.host !== connection.hostname) throw Error('Existing preview Hyperdrive points to a different database');
  if (!hyperdrive) hyperdrive = await cf('/hyperdrive/configs', 'POST', {name: names.database,
    caching: {disabled: true}, origin: {scheme: 'postgresql', host: connection.hostname, port: Number(connection.port || 5432),
      database: decodeURIComponent(connection.pathname.slice(1)), user: decodeURIComponent(connection.username), password: decodeURIComponent(connection.password)}});
  const buckets = await cf('/r2/buckets');
  if (!buckets.buckets.some(bucket => bucket.name === names.bucket)) await cf('/r2/buckets', 'POST', {name: names.bucket});
  const publicAccess = await cf(`/r2/buckets/${names.bucket}/domains/managed`);
  if (publicAccess.enabled) throw Error('Preview files bucket must remain private');
  const customDomains = await cf(`/r2/buckets/${names.bucket}/domains/custom`);
  if (customDomains.domains.length) throw Error('Preview files bucket must not have public custom domains');

  const apiDir = path.join(root, 'apps/api'), webDir = path.join(root, 'apps/website');
  const configsForBranch = previewConfigs(JSON.parse(await readFile(path.join(apiDir, 'wrangler.jsonc'), 'utf8')),
    JSON.parse(await readFile(path.join(webDir, 'wrangler.jsonc'), 'utf8')), names, account, hyperdrive.id);
  const apiConfig = configsForBranch.api, webConfig = configsForBranch.web;
  apiConfig.main = path.join(apiDir, apiConfig.main);
  apiConfig.alias = Object.fromEntries(Object.entries(apiConfig.alias).map(([name, value]) => [name, path.resolve(apiDir, value)]));
  webConfig.main = path.join(webDir, webConfig.main);
  webConfig.assets.directory = path.resolve(webDir, webConfig.assets.directory);
  const configDir = path.join(root, '.wrangler/branch-preview');
  await mkdir(configDir, {recursive: true});
  const apiPath = path.join(configDir, 'api.json'), webPath = path.join(configDir, 'web.json');
  await writeFile(apiPath, JSON.stringify(apiConfig));
  await writeFile(webPath, JSON.stringify(webConfig));
  const pnpm = 'pnpm';
  await run(pnpm, ['exec', 'wrangler', 'deploy', '--config', apiPath], apiDir);
  await run(pnpm, ['exec', 'wrangler', 'secret', 'bulk', '--config', apiPath], apiDir, JSON.stringify(secrets));
  // Build with preview metadata. No server secrets are needed by the web build.
  process.env.NEON_AUTH_URL = names.origin;
  process.env.SITE_URL = names.origin;
  await run(pnpm, ['exec', 'opennextjs-cloudflare', 'build', '--env', 'staging'], webDir);
  await run(pnpm, ['exec', 'wrangler', 'deploy', '--config', webPath], webDir);
  const session = await fetch(`${names.origin}/api/postgres/auth/get-session`, {signal: AbortSignal.timeout(30000)});
  if (!session.ok) throw Error(`Preview session smoke check failed (${session.status}); check template migrations and API secrets`);
  console.log(`Branch preview: ${names.origin}/en`);
  if (env.GITHUB_STEP_SUMMARY) await writeFile(env.GITHUB_STEP_SUMMARY, `Website preview: ${names.origin}/en\n\nGoogle callback: ${names.origin}/api/postgres/auth/callback/google\n`);
  return names;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  deployPreview().catch(error => {console.error(error.message); process.exitCode = 1;});
}
