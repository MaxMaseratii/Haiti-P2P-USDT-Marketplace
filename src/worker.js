import { config } from './config.js';
import { runTimers } from './services/orders.js';
import { runQueue, selfTest } from './services/idcheck.js';
import { sendAdAlerts } from './services/notes.js';
import * as reservations from './services/reservations.js';
import { closeFinishedAds } from './services/ads.js';
import { pauseUnderMin } from './services/entrepreneur.js';
import * as sanctions from './services/sanctions.js';

let busy = false;
export function startWorker() {
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await runTimers();
      if (r.lockCancelled || r.refunded || r.autoDisputed) console.log('timers', r);
    } catch (e) { console.error('worker error', e.message); }
    try { const r = await reservations.tick(); if (r) console.log('reservations notified', r); } catch (e) { console.error('reservations', e.message); }
    try { const n = await closeFinishedAds(); if (n) console.log('finished ads closed', n); } catch (e) { console.error('close ads', e.message); }
    try { const n = await pauseUnderMin(); if (n) console.log('overseas agents under the minimum, ads paused', n); } catch (e) { console.error('pause under min', e.message); }
    // New-ad emails (at most one per person every ALERT_COOLDOWN_MIN minutes).
    try { const a = await sendAdAlerts(); if (a.alerts) console.log('ad alerts', a); } catch (e) { console.error('ad alerts', e.message); }
    finally { busy = false; }
  };
  const h = setInterval(tick, config.workerIntervalSec * 1000);
  h.unref();
  // Automatic ID check: looks for new IDs every 30 seconds, one at a time.
  let idBusy = false;
  const idTick = async () => {
    if (idBusy || process.env.IDCHECK === 'off') return;
    idBusy = true;
    try { const d = await runQueue(3); if (d.length) console.log('idcheck', d.map((x) => x.id + ' ' + x.status).join(', ')); }
    catch (e) { console.error('idcheck error', e.message); }
    finally { idBusy = false; }
  };
  if (process.env.IDCHECK !== 'off') setTimeout(() => { idBusy = true; selfTest().finally(() => { idBusy = false; }); }, 20 * 1000).unref();
  const h2 = setInterval(idTick, 30 * 1000);
  h2.unref();
  // Sanctions lists: download 5 minutes after start (after the ID robot has settled), then once a day, and re-check every account.
  const sTick = async () => {
    if (process.env.SANCTIONS === 'off') return;
    try { const r = await sanctions.dailyTick(); if (r) console.log('sanctions', JSON.stringify(r)); }
    catch (e) { console.error('sanctions', e.message); }
  };
  setTimeout(sTick, 300 * 1000).unref();
  const h3 = setInterval(sTick, 3600 * 1000);
  h3.unref();
  return () => { clearInterval(h); clearInterval(h2); clearInterval(h3); };
}
