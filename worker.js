// Cloudflare Worker: serves the site behind a 6-digit visitor code, plus a tiny private API.
// Needs: KV binding DIARY, secret ADMIN_PASSWORD (you, for editing), secret VISITOR_CODE (6 digits, for visitors).
const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };
const enc = new TextEncoder();

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const token = env => sha('gate-v1:' + env.VISITOR_CODE + ':' + (env.ADMIN_PASSWORD || ''));
function cookie(request, name) {
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? m[1] : '';
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: JSON_HEADERS });

async function adminOk(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  if (same(request.headers.get('x-admin-password') || '', env.ADMIN_PASSWORD)) return true;
  await sleep(800);
  return false;
}

async function handleGate(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const key = 'rl:' + ip;
  const tries = parseInt((await env.DIARY.get(key)) || '0', 10);
  if (tries >= 5) return json({ error: 'blocked' }, 429);
  let code = '';
  try { code = String((await request.json()).code || ''); } catch (e) {}
  if (/^[0-9]{6}$/.test(code) && same(code, String(env.VISITOR_CODE))) {
    const res = json({ ok: true });
    res.headers.append('set-cookie', 'gate=' + (await token(env)) + '; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax');
    return res;
  }
  await env.DIARY.put(key, String(tries + 1), { expirationTtl: 900 });
  await sleep(600);
  return json({ error: 'wrong' }, 401);
}

const GATE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>Enter code</title>
<style>
:root{box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{height:100%;margin:0}
body{background:#fff;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Inter','Helvetica Neue',sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;text-align:center;padding:24px;user-select:none;-webkit-user-select:none}
h1{margin:0;font-size:1.5rem;font-weight:600;letter-spacing:-.02em}
p{margin:0;color:#86868b;min-height:1.3em;font-size:.95rem}
.dots{display:flex;gap:14px;margin:6px 0 10px}
.dots i{width:16px;height:16px;border-radius:50%;border:1.5px solid #c7c7cc;transition:background .12s,border-color .12s}
.dots i.on{background:#1d1d1f;border-color:#1d1d1f}
.dots.shake{animation:sh .4s}
@keyframes sh{20%,60%{transform:translateX(-8px)}40%,80%{transform:translateX(8px)}}
@media (prefers-reduced-motion:reduce){.dots.shake{animation:none}}
.pad{display:grid;grid-template-columns:repeat(3,72px);gap:14px}
.pad button{height:72px;border-radius:50%;border:0;background:#f5f5f7;font:500 1.6rem -apple-system,BlinkMacSystemFont,'Inter',sans-serif;color:inherit;cursor:pointer}
.pad button:active{background:#e8e8ed}
.pad button:focus-visible{outline:2px solid #0071e3;outline-offset:2px}
.pad .sp{visibility:hidden}
</style></head><body>
<h1>Enter code</h1>
<p id="m"></p>
<div class="dots" id="d"><i></i><i></i><i></i><i></i><i></i><i></i></div>
<div class="pad">
<button data-k="1">1</button><button data-k="2">2</button><button data-k="3">3</button>
<button data-k="4">4</button><button data-k="5">5</button><button data-k="6">6</button>
<button data-k="7">7</button><button data-k="8">8</button><button data-k="9">9</button>
<button class="sp" tabindex="-1" aria-hidden="true"></button><button data-k="0">0</button><button data-k="b" aria-label="Delete">&#9003;</button>
</div>
<script>
var dots=[].slice.call(document.querySelectorAll('.dots i')),msg=document.getElementById('m'),box=document.getElementById('d');
var code='',busy=false;
function draw(){dots.forEach(function(d,i){d.classList.toggle('on',i<code.length)})}
function send(){
  busy=true;
  fetch('/api/gate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:code})}).then(function(r){
    if(r.ok){location.reload();return}
    msg.textContent=r.status===429?'Too many attempts. Try again in 15 minutes.':'Wrong code';
    fail();
  }).catch(function(){msg.textContent='Connection problem';fail()});
}
function fail(){box.classList.remove('shake');void box.offsetWidth;box.classList.add('shake');code='';draw();busy=false}
function press(k){
  if(busy)return;msg.textContent='';
  if(k==='b')code=code.slice(0,-1);else if(code.length<6)code+=k;
  draw();if(code.length===6)send();
}
[].forEach.call(document.querySelectorAll('.pad button[data-k]'),function(b){b.onclick=function(){press(b.getAttribute('data-k'))}});
addEventListener('keydown',function(e){if(e.key.length===1&&e.key>='0'&&e.key<='9')press(e.key);else if(e.key==='Backspace')press('b')});
</script></body></html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Gate is active only when VISITOR_CODE is set.
    if (env.VISITOR_CODE && env.DIARY) {
      if (url.pathname === '/api/gate' && request.method === 'POST') return handleGate(request, env);
      const ok = same(cookie(request, 'gate'), await token(env));
      if (!ok) {
        const wantsPage = (request.headers.get('accept') || '').includes('text/html');
        if (!wantsPage) return json({ error: 'locked' }, 401);
        return new Response(GATE, { status: 401, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
      }
    }

    if (url.pathname === '/api/data') {
      if (!env.DIARY) return json({ error: 'KV binding DIARY missing' }, 500);
      if (request.method === 'GET') {
        const v = await env.DIARY.get('state');
        return new Response(v || 'null', { headers: JSON_HEADERS });
      }
      if (request.method === 'POST') {
        if (!(await adminOk(request, env))) return json({ error: 'unauthorized' }, 401);
        const body = await request.text();
        if (body.length > 24000000) return json({ error: 'too large' }, 413);
        try { const j = JSON.parse(body); if (!j || !j.logs || !Array.isArray(j.posts)) throw 0; }
        catch (e) { return json({ error: 'bad data' }, 400); }
        await env.DIARY.put('state', body);
        return json({ ok: true });
      }
      return new Response('Method not allowed', { status: 405 });
    }

    if (url.pathname === '/api/auth' && request.method === 'POST') {
      return (await adminOk(request, env)) ? json({ ok: true }) : json({ error: 'unauthorized' }, 401);
    }

    return env.ASSETS.fetch(request);
  }
};
