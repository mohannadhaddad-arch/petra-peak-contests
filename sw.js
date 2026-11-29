// Minimal service worker so the page can be installed on the phone's home screen.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () { /* network only: the page always needs live data */ });
