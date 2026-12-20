// ArzPulse market-data updater Worker.
// This is NOT the Telegram bot Worker. It only dispatches the GitHub data workflow.
const GITHUB_API_VERSION = '2022-11-28';
const REQUEST_TIMEOUT_MS = 12000;
const MAX_DISPATCH_ATTEMPTS = 4;

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function retryDelay(response, attempt) {
  const retryAfter = Number(response?.headers?.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(10000, Math.max(1000, retryAfter * 1000));
  return Math.min(8000, 1000 * (2 ** (attempt - 1)));
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  });
}

function secureEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAuthorized(request, env) {
  if (!env.ADMIN_SECRET) return false;
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const header = request.headers.get('x-admin-secret') || '';
  return secureEqual(bearer, env.ADMIN_SECRET) || secureEqual(header, env.ADMIN_SECRET);
}

async function triggerGitHubWorkflow(env, reason = 'cloudflare-cron') {
  const owner = String(env.GITHUB_OWNER || 'mehrdadmb2').trim();
  const repo = String(env.GITHUB_REPO || 'ArzPulse').trim();
  const workflow = String(env.GITHUB_WORKFLOW || 'update-prices.yml').trim();
  const ref = String(env.GITHUB_REF || 'main').trim();
  if (!env.GITHUB_TOKEN) throw new Error('Secret GITHUB_TOKEN is not configured.');
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo) || !/^[A-Za-z0-9_.-]+\.ya?ml$/.test(workflow) || !/^[A-Za-z0-9_./-]+$/.test(ref)) {
    throw new Error('GitHub workflow owner, repository, filename or ref is invalid.');
  }

  const endpoint = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  let lastError;
  for (let attempt = 1; attempt <= MAX_DISPATCH_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('GitHub API timeout'), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${env.GITHUB_TOKEN}`,
          'x-github-api-version': GITHUB_API_VERSION,
          'content-type': 'application/json',
          'user-agent': 'ArzPulse-Cloudflare-Updater'
        },
        body: JSON.stringify({ ref, inputs: { reason: String(reason || 'cloudflare-cron').slice(0, 100) } })
      });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      console.error(`[dispatch] network failure attempt ${attempt}/${MAX_DISPATCH_ATTEMPTS}: ${lastError.message}`);
      if (attempt < MAX_DISPATCH_ATTEMPTS) await delay(Math.min(8000, 1000 * (2 ** (attempt - 1))));
      continue;
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 204) {
      console.log(JSON.stringify({
        event: 'github_workflow_dispatch_accepted',
        repository: `${owner}/${repo}`,
        workflow,
        ref,
        reason,
        attempts: attempt,
        at: new Date().toISOString()
      }));
      return { accepted: true, attempts: attempt, httpStatus: 204 };
    }

    const detail = (await response.text().catch(() => '')).slice(0, 400);
    lastError = new Error(`GitHub workflow dispatch failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
    lastError.httpStatus = response.status;
    console.error(`[dispatch] GitHub API attempt ${attempt}/${MAX_DISPATCH_ATTEMPTS} returned ${response.status}: ${detail}`);

    if (response.status === 401) throw new Error('GitHub authentication failed (401); replace GITHUB_TOKEN with a valid token.');
    if (response.status === 404) throw new Error('Workflow not found; verify GITHUB_OWNER, GITHUB_REPO and GITHUB_WORKFLOW.');
    const retryable = [408, 425, 429, 500, 502, 503, 504].includes(response.status) ||
      (response.status === 403 && (Boolean(response.headers.get('retry-after')) ||
        response.headers.get('x-ratelimit-remaining') === '0' ||
        /secondary rate limit|abuse detection|rate limit exceeded/i.test(detail)));
    if (!retryable) {
      if (response.status === 403) throw new Error('GitHub denied workflow_dispatch (403); grant GITHUB_TOKEN Actions: write access to this repository.');
      throw lastError;
    }
    if (attempt < MAX_DISPATCH_ATTEMPTS) await delay(retryDelay(response, attempt));
  }

  throw new Error(`GitHub workflow dispatch failed after ${MAX_DISPATCH_ATTEMPTS} attempts: ${String(lastError?.message || 'unknown error').slice(0, 240)}`);
}

export default {
  async scheduled(event, env) {
    const scheduledAt = new Date(event?.scheduledTime || Date.now()).toISOString();
    console.log(JSON.stringify({ event: 'cron_started', cron: event?.cron || 'unknown', scheduledAt }));
    try {
      await triggerGitHubWorkflow(env, 'cloudflare-cron');
      console.log(JSON.stringify({ event: 'cron_dispatch_completed', scheduledAt, at: new Date().toISOString() }));
    } catch (error) {
      console.error(JSON.stringify({ event: 'cron_dispatch_failed', scheduledAt, error: String(error?.message || error).slice(0, 260) }));
      throw error;
    }
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/health') {
      return json({
        status: 'ok',
        service: 'ArzPulse market-data updater',
        timestamp: new Date().toISOString(),
        githubTokenConfigured: Boolean(env.GITHUB_TOKEN),
        target: `${env.GITHUB_OWNER || 'mehrdadmb2'}/${env.GITHUB_REPO || 'ArzPulse'}`,
        workflow: env.GITHUB_WORKFLOW || 'update-prices.yml',
        scheduledEveryMinutes: 5,
        cronExpression: '*/5 * * * *',
        githubOwnerConfigured: Boolean(env.GITHUB_OWNER || 'mehrdadmb2'),
        githubRepoConfigured: Boolean(env.GITHUB_REPO || 'ArzPulse'),
        githubRef: env.GITHUB_REF || 'main'
      });
    }
    if (url.pathname === '/trigger') {
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
      if (!env.ADMIN_SECRET) return json({ error: 'manual trigger is disabled until ADMIN_SECRET is configured' }, 503);
      if (!isAuthorized(request, env)) return json({ error: 'unauthorized' }, 401);
      try {
        await triggerGitHubWorkflow(env, 'manual-worker-trigger');
        return json({ ok: true, message: 'Workflow dispatch accepted. Data collection runs asynchronously.' });
      } catch (error) {
        return json({ ok: false, error: error.message }, 502);
      }
    }
    return json({ error: 'not-found' }, 404);
  }
};
