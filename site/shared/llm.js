/* Shared browser client for the team LLM proxy (proxy/server.py).
 * Usage:  const r = await LLM.chat({ system, prompt, mockKey: 'ask-first.report', mock: '預錄回覆' });
 *         r.text, r.source ('bedrock' | 'cache' | 'mock')
 * Proxy URL: ?proxy=https://xxx.trycloudflare.com  (remembered in localStorage) or default http://127.0.0.1:8787
 * Team token: ?token=...  (remembered per proxy URL, so a token is never sent to a different proxy).
 * If the proxy is unreachable or rejects the token, the provided mock text is returned with reason set,
 * so a demo never breaks on stage; LLM.lastError tells you why.
 */
(function () {
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  };
  var qs = new URLSearchParams(location.search);
  if (qs.get('proxy')) store.set('llmProxy', qs.get('proxy'));

  function base() { return (store.get('llmProxy') || 'http://127.0.0.1:8787').replace(/\/$/, ''); }
  function tokenKey() { return 'llmToken:' + base(); }
  if (qs.get('token')) store.set(tokenKey(), qs.get('token'));
  // Drop the token from the address bar so it is not shared by copy-paste or kept in history.
  if (qs.get('token') && history.replaceState) {
    qs.delete('token');
    history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash);
  }

  async function chat(opts) {
    opts = opts || {};
    var body = {
      system: opts.system, prompt: opts.prompt, messages: opts.messages,
      max_tokens: opts.maxTokens || 800, temperature: opts.temperature == null ? 0.2 : opts.temperature,
      mock_key: opts.mockKey, mock: opts.mock, no_cache: !!opts.noCache
    };
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, opts.timeoutMs || 25000);
    try {
      var res = await fetch(base() + '/v1/chat', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'X-Team-Token': store.get(tokenKey()) || '' },
        body: JSON.stringify(body)
      });
      if (res.status === 401) throw new Error('proxy rejected the team token (open the page with ?token=...)');
      if (!res.ok) throw new Error('proxy HTTP ' + res.status);
      api.lastError = null;
      return await res.json();
    } catch (err) {
      api.lastError = err.message;
      if (window.console) console.warn('[LLM] using mock:', err.message);
      return { text: opts.mock || '（模擬回應）', source: 'mock', reason: 'proxy unavailable: ' + err.message };
    } finally { clearTimeout(timer); }
  }

  async function health() {
    try {
      var r = await fetch(base() + '/health', { headers: { 'X-Team-Token': store.get(tokenKey()) || '' } });
      return await r.json();
    }
    catch (e) { return { ok: false, mode: 'offline', why_mock: e.message }; }
  }

  var api = { chat: chat, health: health, base: base, lastError: null };
  window.LLM = api;
})();
