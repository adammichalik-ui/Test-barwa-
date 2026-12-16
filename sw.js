const C='deroom-v1',F=['./','index.html','app.js','worklet.js','engine.wasm','model.bin','manifest.json'];
self.oninstall=e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)));
self.onfetch=e=>e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));
