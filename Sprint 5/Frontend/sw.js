'use strict';
/* sw.js - agar notifikasi bisa muncul di HP Android. Letakkan di frontend/public. */
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) =>
    list.length ? list[0].focus() : self.clients.openWindow('index.html#pesanan')));
});
