/* Cloudflare Pages Function: handles /api/*  (admin login + saving to GitHub)

   Set these in Cloudflare → your Pages project → Settings → Variables and Secrets
   (type: Secret), then redeploy:
     ADMIN_PASSWORD   the password you type at /?edit
     GITHUB_TOKEN     fine-grained token, this repo only, Contents: Read and write
   Optional:
     GITHUB_REPO      default "everythingwedoisabadidea/cottage-instagram"
     GITHUB_BRANCH    default "main"

   The GitHub token never leaves Cloudflare. The browser only gets a signed,
   HttpOnly login cookie.
*/
const COOKIE = 'vi_admin';
const SESSION_DAYS = 30;
const enc = new TextEncoder();

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
// Compare via HMAC so timing doesn't leak the secret
const safeEqual = async (a, b, secret) => (await hmac(secret, 'cmp:' + a)) === (await hmac(secret, 'cmp:' + b));
const secretOf = env => env.SESSION_SECRET || `${env.ADMIN_PASSWORD}|${env.GITHUB_TOKEN}`;
const configured = env => !!(env.ADMIN_PASSWORD && env.GITHUB_TOKEN);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
});
function getCookie(request, name) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : '';
}
async function isAdmin(request, env) {
  if (!configured(env)) return false;
  const [exp, sig] = getCookie(request, COOKIE).split('.');
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return safeEqual(sig, await hmac(secretOf(env), exp), secretOf(env));
}
function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  return !origin || origin === new URL(request.url).origin;
}

/* ----- GitHub ----- */
function repoInfo(env) {
  const [owner, repo] = (env.GITHUB_REPO || 'everythingwedoisabadidea/cottage-instagram').split('/');
  return { owner, repo, branch: env.GITHUB_BRANCH || 'main' };
}
async function gh(env, path, opts = {}) {
  const { owner, repo } = repoInfo(env);
  const r = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
    method: opts.method || 'GET',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    headers: {
      Authorization: 'Bearer ' + env.GITHUB_TOKEN,
      Accept: opts.accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'mock-instagram-admin',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {})
    }
  });
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).message || ''; } catch {}
    const err = new Error(`GitHub ${r.status}${msg ? ': ' + msg : ''}`); err.status = r.status; throw err;
  }
  return opts.accept ? r.text() : (r.status === 204 ? null : r.json());
}
async function commitFiles(env, files, message) {
  const { branch } = repoInfo(env);
  const tree = [];
  for (const f of files) {
    const body = f.text != null ? { content: f.text, encoding: 'utf-8' } : { content: f.b64, encoding: 'base64' };
    const blob = await gh(env, '/git/blobs', { method: 'POST', body });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  for (let attempt = 0; ; attempt++) {
    const ref = await gh(env, `/git/ref/heads/${branch}`);
    const head = ref.object.sha;
    const parent = await gh(env, `/git/commits/${head}`);
    const t = await gh(env, '/git/trees', { method: 'POST', body: { base_tree: parent.tree.sha, tree } });
    const c = await gh(env, '/git/commits', { method: 'POST', body: { message, tree: t.sha, parents: [head] } });
    try { await gh(env, `/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: c.sha } }); return { commit: c.sha, tree }; }
    catch (e) { if (e.status !== 422 || attempt >= 2) throw e; }
  }
}
async function dataSha(env) {
  const { branch } = repoInfo(env);
  const meta = await gh(env, `/contents/data.json?ref=${branch}`);
  return meta.sha;
}
const PATH_OK = /^(data\.json|images\/[A-Za-z0-9._-]+\.(webp|jpe?g|png))$/;

/* ----- Routes ----- */
export async function onRequest({ request, env, params }) {
  const route = (Array.isArray(params.path) ? params.path : [params.path]).join('/');
  const method = request.method;
  try {
    if (method !== 'GET' && !sameOrigin(request)) return json({ error: 'Bad origin' }, 403);

    if (route === 'session' && method === 'GET') {
      return json({ admin: await isAdmin(request, env), configured: configured(env) });
    }

    if (route === 'login' && method === 'POST') {
      if (!configured(env)) return json({ error: 'not-configured' }, 503);
      let body = {}; try { body = await request.json(); } catch {}
      const ok = await safeEqual(String(body.password || ''), env.ADMIN_PASSWORD, secretOf(env));
      if (!ok) { await sleep(1200); return json({ error: 'Wrong password' }, 401); }
      const exp = String(Date.now() + SESSION_DAYS * 864e5);
      const value = `${exp}.${await hmac(secretOf(env), exp)}`;
      const maxAge = body.remember === false ? '' : `; Max-Age=${SESSION_DAYS * 86400}`;
      return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict${maxAge}` });
    }

    if (route === 'logout' && method === 'POST') {
      return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
    }

    if (!(await isAdmin(request, env))) return json({ error: 'Not signed in' }, 401);

    if (route === 'data' && method === 'GET') {
      const { branch } = repoInfo(env);
      const [text, sha] = await Promise.all([
        gh(env, `/contents/data.json?ref=${branch}`, { accept: 'application/vnd.github.raw+json' }),
        dataSha(env)
      ]);
      return json({ sha, data: JSON.parse(text) });
    }

    if (route === 'save' && method === 'POST') {
      const body = await request.json();
      const files = Array.isArray(body.files) ? body.files : [];
      if (!files.length || files.length > 60) return json({ error: 'Bad file list' }, 400);
      for (const f of files) {
        if (!PATH_OK.test(String(f.path || ''))) return json({ error: 'Bad path: ' + f.path }, 400);
        if (f.path === 'data.json') { try { JSON.parse(f.text); } catch { return json({ error: 'data.json is not valid JSON' }, 400); } }
      }
      // Refuse to overwrite newer data saved elsewhere (another tab/device, or an older copy of this page)
      const current = await dataSha(env);
      if (!body.baseSha || body.baseSha !== current) {
        return json({ error: 'This page is out of date. Reload it to get the latest version, then make your edit again.' }, 409);
      }
      const res = await commitFiles(env, files, String(body.message || 'Update site').slice(0, 120));
      const dj = res.tree.find(t => t.path === 'data.json');
      return json({ ok: true, commit: res.commit, dataSha: dj ? dj.sha : null });
    }

    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return json({ error: e.message || String(e) }, e.status === 401 ? 502 : 500);
  }
}
