/* Installer page: downloads the encrypted pack once, decrypts it on the device and stores the files for the service worker.
 * Later launches go straight to the app, with or without a connection. */
(() => {
  const $ = id => document.getElementById(id);
  const META = 'tp-meta', ACTIVE = new URL('__active', location.href).href;
  const APP = './app/index.html' + (location.hash || '#home');
  const wantUpdate = new URLSearchParams(location.search).has('update');
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const isIOS = 'standalone' in navigator && navigator.maxTouchPoints > 0;
  let info = null, key = null, busy = false;

  const show = id => { $('box').hidden = false; for (const s of ['s-home', 's-pass', 's-work', 's-done']) $(s).hidden = s !== id; };
  const err = m => { $('err').textContent = m || ''; $('err').hidden = !m; $('box').hidden = false; };
  const openApp = () => location.replace(APP);
  const active = async () => { const r = await (await caches.open(META)).match(ACTIVE); return r ? r.json() : null; };

  // the derived key (not the password, and not exportable) stays on the device, so updates do not ask again
  const keyDb = mode => new Promise((ok, no) => {
    const q = indexedDB.open('tp-keys', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('k');
    q.onerror = () => no(q.error);
    q.onsuccess = () => { const t = q.result.transaction('k', mode); ok([t.objectStore('k'), t, q.result]); };
  });
  const loadKey = async () => { try { const [s, , db] = await keyDb('readonly'); return await new Promise(ok => { const r = s.get('key'); r.onsuccess = () => { db.close(); ok(r.result || null); }; r.onerror = () => ok(null); }); } catch { return null; } };
  const saveKey = async v => { try { const [s, t, db] = await keyDb('readwrite'); s.put(v, 'key'); await new Promise(ok => { t.oncomplete = t.onabort = t.onerror = ok; }); db.close(); } catch { } };

  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function derive(pw) {
    const raw = new TextEncoder().encode(pw.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(info.salt), iterations: info.iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }
  const opens = async k => { try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(info.checkIv) }, k, b64(info.check)); return true; } catch { return false; } };

  async function fetchInfo() {
    const r = await fetch('version.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('version ' + r.status);
    return r.json();
  }
  async function download(url, size) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('pack ' + r.status);
    const out = new Uint8Array(size); let n = 0; const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (n + value.length > size) throw new Error('size'); out.set(value, n); n += value.length; $('bar').value = n / size * .8; }
    if (n !== size) throw new Error('incomplete');
    return out;
  }
  async function install() {
    show('s-work'); err(''); $('skip').hidden = true;
    const box = await download(info.pack, info.size);
    $('wt').textContent = 'Preparo i contenuti…';
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(info.iv) }, key, box);
    const data = new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const hl = new DataView(data.buffer).getUint32(0), files = JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + hl)));
    const name = 'tp-app-' + info.v; await caches.delete(name); const c = await caches.open(name);
    let p = 4 + hl, i = 0;
    for (const f of files) {
      await c.put(new URL('app/' + f.path, location.href.split(/[?#]/)[0]).href, new Response(data.slice(p, p + f.size), { headers: { 'Content-Type': f.type, 'Content-Length': String(f.size) } }));
      p += f.size; $('bar').value = .8 + .2 * (++i / files.length);
    }
    if ((await c.keys()).length !== files.length) throw new Error('store');
    // switch only when every file is in place, then drop older versions
    await (await caches.open(META)).put(ACTIVE, new Response(JSON.stringify({ v: info.v, cache: name }), { headers: { 'Content-Type': 'application/json' } }));
    for (const k of await caches.keys()) if (k.startsWith('tp-app-') && k !== name) await caches.delete(k);
    try { await navigator.storage?.persist?.(); } catch { }
  }
  const why = e => !navigator.onLine || e instanceof TypeError ? 'Connessione assente o interrotta. Riprova quando hai internet.'
    : e?.name === 'QuotaExceededError' ? 'Spazio insufficiente sul dispositivo: libera qualche decina di MB e riprova.' : `Installazione non riuscita (${e?.message || e?.name || 'errore'}). Riprova.`;
  async function run(had) {
    if (busy) return; busy = true;
    try { await navigator.serviceWorker.ready; await install(); if (had) return openApp(); show('s-done'); }
    catch (e) { show('s-pass'); err(why(e)); $('skip').hidden = !had; }
    busy = false;
  }

  (async () => {
    if (!('serviceWorker' in navigator) || !window.caches || !window.DecompressionStream || !crypto.subtle) { err('Questo browser non può salvare l\'app offline. Serve Safari su iOS 16.4 o successivo.'); return; }
    const reg = navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(e => e);
    const cur = await active();
    // in Safari on the phone the way to the Home Screen icon must stay visible, also after a download there
    if (cur && !wantUpdate && isIOS && !standalone) { show('s-home'); $('here').onclick = openApp; return; }
    if (cur && !wantUpdate) { await navigator.serviceWorker.ready; return openApp(); }
    const r = await reg; if (r instanceof Error && !navigator.serviceWorker.controller) { err('Impossibile attivare la modalità offline: ' + r.message); return; }
    $('skip').onclick = $('open').onclick = openApp;
    try { info = await fetchInfo(); } catch (e) { err(why(e)); if (cur) $('skip').hidden = false; else { show('s-pass'); $('s-pass').hidden = true; } return; }
    if (cur && cur.v === info.v) return openApp();
    $('size').textContent = `Una volta sola, circa ${Math.ceil(info.size / 1e6)} MB. Serve internet solo adesso.`;
    $('s-pass').onsubmit = async e => {
      e.preventDefault(); if (busy) return; err(''); $('go').disabled = true;
      try { if (!info) info = await fetchInfo(); const k = await derive($('pw').value); if (!await opens(k)) err('Password non corretta.'); else { key = k; await saveKey(k); await run(!!cur); } } catch (x) { err(why(x)); }
      $('go').disabled = false;
    };
    key = await loadKey();
    if (key && await opens(key)) return run(!!cur);
    if (cur) $('skip').hidden = false;
    if (isIOS && !standalone) { show('s-home'); $('here').onclick = () => show('s-pass'); } else show('s-pass');
  })().catch(e => err(why(e)));
})();
