/* Visit counter for the owner's marketing dashboard. It used to load from maxmaserati.com.
   It lives here now, so no other website can ever run code on this one. */
(function () {
  var q = new URLSearchParams(location.search);
  var post = (q.get('utm_campaign') || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
  var net = (q.get('utm_source') || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
  function hit(key) {
    try { fetch('https://abacus.jasoncameron.dev/hit/mmm-maserati-crm/' + key, { mode: 'cors', cache: 'no-store' }); } catch (e) {}
  }
  hit('v-ayiti');
  if (post && net) hit('v-' + post + '-' + net);
})();
