// Face check video, like the big exchanges: full screen, a face oval that turns green, a side list of checks.
// It looks at the camera picture on the phone itself (nothing is sent anywhere for this):
//   1. Light   : not too dark, not too bright.
//   2. Face    : one face, in the oval, close enough.
//   3. Turn    : slowly to one side, then to the other side.
//   4. Read    : hold the ID next to the face and read the sentence.
// If a phone cannot do a check (very old phone), that step moves on by itself after a few seconds, so nobody gets stuck.
// livenessCapture({ script, onDone(blob, faces, secs), onCancel() })  ->  { close() }
function livenessCapture(opt) {
  const T = (s) => (typeof t === 'function' ? t(s) : s);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  const root = el('div', 'lv');
  const video = el('video', 'lv-video'); video.autoplay = true; video.muted = true; video.playsInline = true; video.setAttribute('playsinline', '');
  const shade = el('div', 'lv-shade');
  const ring = el('div', 'lv-oval');
  const msg = el('div', 'lv-msg'), msgMain = el('b', '', T('Starting the camera…')), msgSub = el('span', '', '');
  msg.append(msgMain, msgSub);
  const script = el('div', 'lv-script hidden', '"' + (opt.script || '') + '"');
  const timer = el('div', 'lv-time', '');
  const doneBtn = el('button', 'lv-done hidden', T('I finished reading')); doneBtn.type = 'button';
  const close = el('button', 'lv-x', '✕'); close.type = 'button'; close.setAttribute('aria-label', T('Cancel'));
  const side = el('div', 'lv-side');
  const ITEMS = [['light', 'Light'], ['face', 'Face in the oval'], ['left', 'Turn to one side'], ['right', 'Turn to the other side'], ['read', 'Read the sentence']];
  const dots = {};
  ITEMS.forEach(([k, label]) => { const row = el('div', 'lv-item'), dot = el('i', 'lv-dot'), tx = el('span', '', T(label)); row.append(dot, tx); side.append(row); dots[k] = { row, dot }; });
  const stage = el('div', 'lv-stage'); stage.append(video, shade, ring, side, msg, script, doneBtn, timer, close);
  root.append(stage);
  document.body.append(root); document.body.classList.add('lv-open');

  let stream, rec, parts = [], started = 0, stopped = false, tick, loop, step = 'check', stepAt = Date.now(), recording = false;
  const faces = {}; const probe = el('canvas'); const px = probe.getContext('2d', { willReadFrequently: true }); probe.width = 96; probe.height = 72;
  let detector = null; try { if ('FaceDetector' in window) detector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 2 }); } catch (e) { detector = null; }
  const done = {}; const mark = (k) => { done[k] = true; dots[k].row.classList.add('ok'); };
  const say = (a, b) => { msgMain.textContent = T(a); msgSub.textContent = b ? T(b) : ''; };
  const setOval = (cls) => { ring.className = 'lv-oval ' + (cls || ''); };

  function grab(kind) {
    if (!video.videoWidth) return;
    const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight)), c = el('canvas');
    c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); c.toBlob((b) => { if (b) faces[kind] = b; }, 'image/jpeg', 0.88);
  }

  // What the camera sees right now: brightness, and where the skin-coloured pixels are (that is the face).
  function look() {
    if (!video.videoWidth) return null;
    px.drawImage(video, 0, 0, probe.width, probe.height);
    const d = px.getImageData(0, 0, probe.width, probe.height).data, n = probe.width * probe.height;
    let sum = 0, skin = 0, sx = 0, sy = 0, bright = 0, dark = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b; sum += y; if (y > 245) bright++; if (y < 25) dark++;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      if (y > 50 && cb > 77 && cb < 127 && cr > 133 && cr < 173) { skin++; sx += p % probe.width; sy += Math.floor(p / probe.width); }
    }
    return { luma: sum / n, bright: bright / n, dark: dark / n, skin: skin / n, cx: skin ? sx / skin / probe.width : 0.5, cy: skin ? sy / skin / probe.height : 0.5 };
  }

  let faceBox = null, detBusy = false;
  async function detect() {
    if (!detector || detBusy || !video.videoWidth) return;
    detBusy = true;
    try { const f = await detector.detect(video); faceBox = f; } catch (e) { detector = null; }
    detBusy = false;
  }

  const lightState = (l) => (l.luma < 70 || l.dark > 0.55 ? 'dark' : l.luma > 205 || l.bright > 0.3 ? 'bright' : 'ok');
  const faceState = (l) => {
    if (detector && faceBox) {
      if (faceBox.length > 1) return 'many';
      if (!faceBox.length) return 'none';
      const b = faceBox[0].boundingBox, w = b.width / video.videoWidth, cx = (b.x + b.width / 2) / video.videoWidth, cy = (b.y + b.height / 2) / video.videoHeight;
      if (w < 0.22) return 'far'; if (w > 0.75) return 'near';
      if (Math.abs(cx - 0.5) > 0.16 || Math.abs(cy - 0.5) > 0.2) return 'off';
      return 'ok';
    }
    if (l.skin < 0.035) return 'none';
    if (l.skin > 0.6) return 'near';
    if (Math.abs(l.cx - 0.5) > 0.17 || Math.abs(l.cy - 0.5) > 0.22) return 'off';
    return 'ok';
  };

  let okSince = 0, base = null, firstSide = 0, lastOkAt = Date.now();
  function startRecording() {
    if (recording) return; where = 'recorder'; recording = true; started = Date.now();
    const mime = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m));
    try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 700000 } : undefined); }
    catch (e1) { try { rec = new MediaRecorder(stream); } catch (e2) { recording = false; throw e2; } }
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    rec.onstop = () => { if (stopped) return; where = 'save'; const blob = new Blob(parts, { type: rec.mimeType || 'video/webm' }); const secs = Math.round((Date.now() - started) / 1000); cleanup(); opt.onDone(blob, faces, secs); };
    rec.start(1000); where = 'video'; setTimeout(() => { try { grab('FACE1'); } catch (e) {} }, 1200);
  }
  function finish() { if (rec && rec.state !== 'inactive') rec.stop(); }
  function cleanup() { stopped = true; clearInterval(tick); clearInterval(loop); if (stream) stream.getTracks().forEach((tr) => tr.stop()); root.remove(); document.body.classList.remove('lv-open'); }
  close.onclick = () => { cleanup(); if (opt.onCancel) opt.onCancel(); };

  function next(s) { step = s; stepAt = Date.now(); base = null; }
  let where = 'start', bad = 0;
  function fail(e) {
    if (stopped) return; const msg = (e && e.name ? e.name + ': ' : '') + (e && e.message ? e.message : String(e)) + ' [' + where + ']';
    cleanup(); if (opt.onFail) opt.onFail(new Error(msg)); else if (opt.onCancel) opt.onCancel(new Error(msg));
  }
  function frame() { try { frameInner(); bad = 0; } catch (e) { if (++bad >= 3) fail(e); } }
  function frameInner() {
    if (stopped) return;
    const l = look(); if (!l) return; detect();
    // A phone that cannot judge the picture must not trap the person: after 14 s start anyway (the staff still review the video).
    if (step === 'check' && Date.now() - stepAt > 30000) { startRecording(); next('left'); return; }
    const ls = lightState(l);
    if (ls === 'ok') { if (!done.light) mark('light'); }
    else if (step === 'check' || !done.light) { dots.light.row.classList.remove('ok'); delete done.light; }
    const fs = faceState(l);
    const goodNow = ls === 'ok' && fs === 'ok';

    if (step === 'check') {
      if (ls === 'dark') { say('Too dark', 'Face a window or a lamp.'); setOval('bad'); okSince = 0; }
      else if (ls === 'bright') { say('Too bright', 'Do not stand in front of a strong light.'); setOval('bad'); okSince = 0; }
      else if (fs === 'many') { say('Only you, please', 'One face only.'); setOval('bad'); okSince = 0; }
      else if (fs === 'none') { say('I cannot see your face', 'Put your face in the oval.'); setOval(''); okSince = 0; }
      else if (fs === 'far') { say('Come closer', ''); setOval(''); okSince = 0; }
      else if (fs === 'near') { say('A little back', ''); setOval(''); okSince = 0; }
      else if (fs === 'off') { say('Move to the middle', ''); setOval(''); okSince = 0; }
      else {
        setOval('good'); say('Perfect. Stay still…', ''); mark('face');
        if (!okSince) okSince = Date.now();
        if (Date.now() - okSince > 1200) { startRecording(); next('left'); }
      }
      return;
    }
    // After recording started: if the light or face is lost, say so (the check keeps waiting, it does not fail).
    if (!goodNow) { setOval(fs === 'none' || ls !== 'ok' ? 'bad' : ''); if (ls === 'dark') say('Too dark', 'Face a window or a lamp.'); else if (ls === 'bright') say('Too bright', ''); else if (fs === 'none') say('I cannot see your face', 'Look at the camera.'); }
    else { lastOkAt = Date.now(); setOval('good'); }

    if (step === 'left' || step === 'right') {
      if (goodNow || fs === 'ok' || fs === 'off') { if (!base) base = { cx: l.cx, at: Date.now() }; }
      const dx = base ? l.cx - base.cx : 0, spent = Date.now() - stepAt;
      if (step === 'left') {
        say('Turn your head slowly to ONE side', 'Then look back at the camera.');
        if ((base && Math.abs(dx) > 0.045 && spent > 700) || spent > 20000) { firstSide = Math.sign(dx) || 1; mark('left'); try { grab('FACE2'); } catch (e) {} next('back'); }
      } else {
        say('Now turn to the OTHER side', '');
        const opposite = firstSide ? Math.sign(dx) === -firstSide : true;
        if ((base && Math.abs(dx) > 0.045 && opposite && spent > 700) || spent > 20000) { mark('right'); try { grab('FACE3'); } catch (e) {} next('read'); script.classList.remove('hidden'); }
      }
    } else if (step === 'back') {
      say('Good. Look at the camera.', '');
      if (Date.now() - stepAt > 900) next('right');
    } else if (step === 'read') {
      const spent = (Date.now() - stepAt) / 1000;
      say('Hold your ID next to your face and read the sentence out loud.', spent < 12 ? 'Take your time. Read slowly.' : 'Press the green button when you finish.');
      if (spent > 12) doneBtn.classList.remove('hidden');
      if (spent > 45) finishReading();
    }
  }
  function finishReading() { if (done.read) return; mark('read'); say('Done. Sending…', ''); setOval('good'); doneBtn.classList.add('hidden'); finish(); }
  doneBtn.onclick = finishReading;

  (async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: true }); }
    catch (e) { cleanup(); if (opt.onCancel) opt.onCancel(new Error('Camera blocked. Allow the camera and microphone for this site, then try again.')); return; }
    try {
      where = 'camera'; video.srcObject = stream; try { await video.play(); } catch (e) { /* autoplay is on */ }
      say('Put your face in the oval', 'Good light on your face.'); where = 'check';
      loop = setInterval(frame, 220);
      tick = setInterval(() => { try { if (!recording) return; const s = Math.round((Date.now() - started) / 1000); timer.textContent = '● ' + s + 's'; if (s >= 120) finish(); } catch (e) { fail(e); } }, 1000);
    } catch (e) { fail(e); }
  })().catch((e) => fail(e));
  return { close: () => { cleanup(); } };
}
window.livenessCapture = livenessCapture;
