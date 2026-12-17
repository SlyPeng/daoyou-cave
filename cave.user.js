// ==UserScript==
// @name         万界道友 · 洞府执事
// @namespace    daoyou.cave
// @version      2.1.1
// @description  洞府日课、周常、满炉推演、蜃楼幻境与九境云游、闭关冲关、抓宠与仓库快筛
// @match        https://play.idaoyou.cn/*
// @match        https://client.daoyou.org/*
// @grant        none
// @run-at       document-idle
// @noframes
// @updateURL    https://cdn.jsdelivr.net/gh/SlyPeng/daoyou-cave@main/cave.meta.js
// @downloadURL  https://cdn.jsdelivr.net/gh/SlyPeng/daoyou-cave@main/cave.user.js
// ==/UserScript==
(() => {
  'use strict';
  const api = new Map([
    ['https://play.idaoyou.cn', 'https://api.idaoyou.cn/api'],
    ['https://client.daoyou.org', 'https://api.daoyou.org/api'],
  ]).get(location.origin);
  if (!api) return;
  const id = 'dy-cave-steward',
    home = () => /^\/game\/?$/.test(location.pathname);
  if (window[id]) return;
  window[id] = true;
  document.documentElement.dataset.dyCaveVersion = '2.1.1';
  const uid = () => crypto.randomUUID(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    sect = '/sects/current/';
  let busy = false,
    stop = false,
    actor = '',
    last = 0,
    root,
    menu,
    historyEl,
    info,
    level,
    menuLoad,
    menuAt = 0,
    epoch = 0;
  function verifyNotice(text) {
    try {
      if (root?.isConnected && historyEl && info) log(text);
      else console.info('[洞府执事·辨符]', text);
    } catch {}
  }
  // ── 辨符自动验证：在洞府执事内完成，不额外装扩展 ──
  // 题图固定为 300×276：上方 2 枚目标符印，下方 3×2 六枚候选符印。
  const VERIFY_MIN_SCORE = 0.5;
  const VERIFY_MIN_MARGIN = 0.09;
  const SEAL_SIZE = 120;
  const VERIFY_COMPUTE_TIMEOUT = 12000;
  const VERIFY_SLICE_MS = 6;
  const VERIFY_MAX_ATTEMPTS = 2;
  let verificationRunning = false;
  let verificationLastSrc = '';
  let verificationLastAt = 0;
  let verificationAttempts = 0;
  let verificationPaused = false;
  let cancelVerificationComputation = null;
  function verificationDialog() {
    for (const dialog of document.querySelectorAll('[role="dialog"], dialog[open]')) {
      if (!dialog.getClientRects().length || dialog.getAttribute('aria-hidden') === 'true') continue;
      const title = dialog.querySelector('h1,h2,h3,[role="heading"]')?.textContent?.trim();
      if (title === '辨符' || title === '在线验证') return dialog;
    }
    return null;
  }
  function loadedSealImage(dialog) {
    const img = dialog.querySelector('img');
    return img && img.complete && img.naturalWidth === 300 && img.naturalHeight === 276 ? img : null;
  }
  function readSealAlpha(img) {
    const canvas = document.createElement('canvas');
    canvas.width = 300; canvas.height = 276;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(img, 0, 0);
    const pixels = context.getImageData(0, 0, 300, 276).data;
    const alpha = new Uint8Array(300 * 276);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
    return alpha;
  }
  // 裁出给定 60×60 区域，取墨迹包围盒后等比缩入 120×120（与题图生成时一致）。
  function sealBox(alpha, x0, y0) {
    let minX = 60, minY = 60, maxX = -1, maxY = -1;
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
      if (alpha[(y0 + y) * 300 + x0 + x] > 40) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
    if (maxX < 0) return null;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const scale = Math.min(SEAL_SIZE / bw, SEAL_SIZE / bh);
    const tw = Math.max(1, Math.round(bw * scale)), th = Math.max(1, Math.round(bh * scale));
    const ox = (SEAL_SIZE - tw) >> 1, oy = (SEAL_SIZE - th) >> 1;
    const src = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      src[y * bw + x] = alpha[(y0 + minY + y) * 300 + x0 + minX + x] > 40 ? 1 : 0;
    }
    const out = new Uint8Array(SEAL_SIZE * SEAL_SIZE);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      const fx = (tx + 0.5) * bw / tw - 0.5, fy = (ty + 0.5) * bh / th - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const x1 = Math.min(bw - 1, ix + 1), y1 = Math.min(bh - 1, iy + 1);
      const dx = fx - ix, dy = fy - iy;
      const sample = (x, y) => x >= 0 && x < bw && y >= 0 && y < bh ? src[y * bw + x] : 0;
      const value = sample(ix, iy) * (1 - dx) * (1 - dy) + sample(x1, iy) * dx * (1 - dy)
        + sample(ix, y1) * (1 - dx) * dy + sample(x1, y1) * dx * dy;
      if (value > 0.25) out[(oy + ty) * SEAL_SIZE + ox + tx] = 1;
    }
    return out;
  }
  function normalizeSeal(src) {
    let minX = SEAL_SIZE, minY = SEAL_SIZE, maxX = -1, maxY = -1;
    for (let y = 0; y < SEAL_SIZE; y++) for (let x = 0; x < SEAL_SIZE; x++) {
      if (src[y * SEAL_SIZE + x]) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
    if (maxX < 0) return null;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const scale = Math.min(SEAL_SIZE / bw, SEAL_SIZE / bh);
    const tw = Math.max(1, Math.round(bw * scale)), th = Math.max(1, Math.round(bh * scale));
    const ox = (SEAL_SIZE - tw) >> 1, oy = (SEAL_SIZE - th) >> 1;
    const out = new Uint8Array(SEAL_SIZE * SEAL_SIZE);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      const x0 = Math.floor(tx * bw / tw), x1 = Math.max(x0 + 1, Math.floor((tx + 1) * bw / tw));
      const y0 = Math.floor(ty * bh / th), y1 = Math.max(y0 + 1, Math.floor((ty + 1) * bh / th));
      let sum = 0, count = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        sum += src[(minY + y) * SEAL_SIZE + minX + x]; count++;
      }
      if (sum / count > 0.25) out[(oy + ty) * SEAL_SIZE + ox + tx] = 1;
    }
    return out;
  }
  function rotateSeal(src, degree, flip) {
    const rad = degree * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const out = new Uint8Array(SEAL_SIZE * SEAL_SIZE);
    for (let y = 0; y < SEAL_SIZE; y++) for (let x = 0; x < SEAL_SIZE; x++) {
      if (!src[y * SEAL_SIZE + x]) continue;
      const sx = flip ? SEAL_SIZE - 1 - x : x;
      const dx = sx - 60, dy = y - 60;
      const rx = Math.round(60 + cos * dx - sin * dy);
      const ry = Math.round(60 + sin * dx + cos * dy);
      if (rx >= 0 && rx < SEAL_SIZE && ry >= 0 && ry < SEAL_SIZE) out[ry * SEAL_SIZE + rx] = 1;
    }
    return normalizeSeal(out);
  }
  function sealIoU(a, b) {
    if (!a || !b) return 0;
    let intersection = 0, union = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] || b[i]) union++;
      if (a[i] && b[i]) intersection++;
    }
    return union ? intersection / union : 0;
  }
  async function solveSealPair(alpha, checkpoint = () => {}) {
    const boxes = [[70, 13], [170, 13], [20, 114], [120, 114], [220, 114], [20, 202], [120, 202], [220, 202]];
    const masks = [];
    for (const [x, y] of boxes) {
      masks.push(sealBox(alpha, x, y));
      await checkpoint();
    }
    const candidates = [Array(6).fill(0), Array(6).fill(0)];
    // 同一候选的旋转结果供两个目标共用，不保留数千张中间图。
    for (let candidate = 0; candidate < 6; candidate++) {
      for (const flip of [false, true]) for (let degree = 0; degree < 360; degree++) {
        const rotated = masks[candidate + 2] ? rotateSeal(masks[candidate + 2], degree, flip) : null;
        for (let target = 0; target < 2; target++) {
          candidates[target][candidate] = Math.max(candidates[target][candidate], sealIoU(masks[target], rotated));
        }
        await checkpoint();
      }
    }
    const picks = [], scores = [], margins = [], ranked = [];
    let confident = true;
    for (let target = 0; target < 2; target++) {
      const values = candidates[target];
      const order = [...values.keys()].sort((a, b) => values[b] - values[a]);
      const margin = values[order[0]] - values[order[1]];
      picks.push(order[0] + 1);
      ranked.push(order);
      scores.push(values.map(v => +v.toFixed(3)));
      margins.push(+margin.toFixed(3));
      if (values[order[0]] < VERIFY_MIN_SCORE || margin < VERIFY_MIN_MARGIN) confident = false;
    }
    if (picks[0] === picks[1]) {
      const other = ranked[1].find(index => index + 1 !== picks[0]);
      if (other !== undefined) picks[1] = other + 1;
      confident = false;
    }
    return { picks, scores, margins, confident };
  }
  function verificationAborted() {
    return new DOMException('题目已变化或页面已离开', 'AbortError');
  }
  function solveSealPairInWorker(alpha, isCurrent) {
    return new Promise((resolve, reject) => {
      let worker, url, timeout, poll, settled = false;
      const cancel = () => finish(verificationAborted());
      function finish(error, result) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout); clearInterval(poll);
        if (cancelVerificationComputation === cancel) cancelVerificationComputation = null;
        worker?.terminate();
        if (url) URL.revokeObjectURL(url);
        if (error) reject(error); else resolve(result);
      }
      try {
        const source = `const SEAL_SIZE=${SEAL_SIZE},VERIFY_MIN_SCORE=${VERIFY_MIN_SCORE},VERIFY_MIN_MARGIN=${VERIFY_MIN_MARGIN};
${[sealBox, normalizeSeal, rotateSeal, sealIoU, solveSealPair].map(fn => fn.toString()).join('\n')}
self.onmessage=async(event)=>{try{self.postMessage({result:await solveSealPair(event.data)});}catch(error){self.postMessage({error:error.message});}};`;
        url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        worker = new Worker(url);
        cancelVerificationComputation = cancel;
        worker.onmessage = event => event.data.error
          ? finish(new Error(event.data.error)) : finish(null, event.data.result);
        worker.onerror = event => {
          event.preventDefault();
          const error = new Error('浏览器无法启用后台识别');
          error.workerUnavailable = true;
          finish(error);
        };
        worker.onmessageerror = () => finish(new Error('后台识别结果读取失败'));
        timeout = setTimeout(() => finish(new Error('辨符计算超时，已停止')), VERIFY_COMPUTE_TIMEOUT);
        poll = setInterval(() => { if (!isCurrent()) cancel(); }, 150);
        // 保留原数组供 Worker 被浏览器拦截时分片降级，避免转移后读到空数组。
        const copy = alpha.slice();
        worker.postMessage(copy, [copy.buffer]);
      } catch (error) {
        error.workerUnavailable = true;
        finish(error);
      }
    });
  }
  async function solveSealPairTimeSliced(alpha, isCurrent) {
    const deadline = Date.now() + VERIFY_COMPUTE_TIMEOUT;
    let lastYield = performance.now();
    return solveSealPair(alpha, async () => {
      if (!isCurrent()) throw verificationAborted();
      if (Date.now() >= deadline) throw new Error('辨符计算超时，已停止');
      if (performance.now() - lastYield >= VERIFY_SLICE_MS) {
        await sleep(0);
        lastYield = performance.now();
        if (!isCurrent()) throw verificationAborted();
      }
    });
  }
  async function computeSealPair(alpha, isCurrent) {
    if (!isCurrent()) throw verificationAborted();
    try { return await solveSealPairInWorker(alpha, isCurrent); }
    catch (error) {
      if (!error.workerUnavailable || !isCurrent()) throw error;
      verifyNotice('后台识别不可用，正在分片识别…');
      return solveSealPairTimeSliced(alpha, isCurrent);
    }
  }
  async function solveVerificationDialog() {
    const started = Date.now();
    let lastSrc = '';
    let lastAt = 0;
    let attempts = 0;
    while (Date.now() - started < 90000) {
      const dialog = verificationDialog();
      if (!dialog) return 'closed';
      const img = loadedSealImage(dialog);
      if (!img) { await sleep(200); continue; }
      const now = Date.now();
      if (img.src === lastSrc && now - lastAt < 2500) { await sleep(200); continue; }
      if (attempts >= VERIFY_MAX_ATTEMPTS) return 'attempt-limit';
      attempts++;
      const src = img.src;
      const isCurrent = () => dialog.isConnected && verificationDialog() === dialog && loadedSealImage(dialog)?.src === src;
      const solved = await computeSealPair(readSealAlpha(img), isCurrent);
      if (!isCurrent()) throw verificationAborted();
      // 即使两个候选的得分很接近，也按最佳候选尝试一次。答错时游戏会换题。
      if (!solved.confident) verifyNotice('辨符置信度较低，按最佳候选尝试点选');
      const buttons = solved.picks.map(n => dialog.querySelector(`button[aria-label="候选符印 ${n}"]`));
      if (buttons.some(button => !button || button.disabled)) { await sleep(200); continue; }
      lastSrc = img.src;
      lastAt = Date.now();
      verificationAttempts = attempts;
      buttons[0].click();
      await sleep(120);
      if (!isCurrent()) throw verificationAborted();
      const first = dialog.querySelector(`button[aria-label="候选符印 ${solved.picks[0]}"]`);
      if (!first || first.getAttribute('aria-pressed') !== 'true') {
        await sleep(300);
        if (!first || first.getAttribute('aria-pressed') !== 'true') {
          verifyNotice('辨符点选未生效，稍后自动重试');
          continue;
        }
      }
      const second = dialog.querySelector(`button[aria-label="候选符印 ${solved.picks[1]}"]`);
      if (!second || second.disabled) { await sleep(200); continue; }
      second.click();
      const clickedAt = Date.now();
      let advanced = false;
      while (Date.now() - clickedAt < 12000) {
        await sleep(250);
        const current = verificationDialog();
        if (!current) return 'closed';
        const nextImg = loadedSealImage(current);
        if (nextImg && nextImg.src !== img.src) { advanced = true; break; }
      }
      if (!advanced) return 'stalled';
      await sleep(1500);
    }
    return 'timeout';
  }
  function startVerificationIfNeeded() {
    if (verificationRunning) return;
    const dialog = verificationDialog();
    if (!dialog) { verificationLastSrc = ''; verificationPaused = false; return; }
    if (verificationPaused) return;
    const img = loadedSealImage(dialog);
    if (!img) return;
    const now = Date.now();
    // 同一张题图在冷却时间内不重复点选；失败后可以再次尝试，换题后立即处理。
    if (img.src === verificationLastSrc && now - verificationLastAt < 2500) return;
    verificationRunning = true;
    verificationLastSrc = img.src;
    verificationLastAt = now;
    solveVerificationDialog()
      .then(result => {
        if (result === 'closed') { verificationLastSrc = ''; verificationAttempts = 0; verificationPaused = false; verifyNotice('辨符已自动通过，继续当前操作'); }
        else {
          verificationPaused = true;
          if (result === 'attempt-limit') verifyNotice('辨符已尝试两题，暂停自动识别，请手动完成');
          else if (result !== 'uncertain') verifyNotice('辨符自动验证暂未完成，已暂停，请手动完成');
        }
      })
      .catch(error => { verificationPaused = true; verifyNotice(`辨符自动验证已暂停：${error.message}`); })
      .finally(() => { verificationRunning = false; verificationLastAt = Date.now(); });
  }
  async function waitForVerification(timeoutMs = 90000) {
    const started = Date.now(), startedEpoch = epoch;
    let requestedAt = 0, sawDialog = false;
    while (Date.now() - started < timeoutMs) {
      if (startedEpoch !== epoch) return false;
      const dialog = verificationDialog();
      if (dialog) {
        sawDialog = true;
        startVerificationIfNeeded();
        await sleep(250);
        continue;
      }
      if (sawDialog) return true;
      if (!requestedAt || Date.now() - requestedAt > 3000) {
        // 本脚本用原生 fetch，不会自动派发前端的 428 事件；用游戏自己的事件打开验证弹窗。
        window.dispatchEvent(new Event('daoyou:play-verification-required'));
        requestedAt = Date.now();
      }
      await sleep(300);
    }
    return false;
  }
  // 战斗自动模式、古魔续波和讨伐领奖后返回。
  (() => {
    'use strict';
    document.documentElement.dataset.dyBattle = 'integrated';
    let lastClickAt = 0;
    function findButton(selector, text) {
      return Array.from(document.querySelectorAll(selector)).find(
        button => button.textContent.trim() === text &&
          !button.disabled && button.getAttribute('aria-disabled') !== 'true' &&
          button.getClientRects().length > 0
      );
    }
    setInterval(() => {
      if (busy || Date.now() - lastClickAt < 2000) return;
      const path = location.pathname;
      let button;
      if (path.startsWith('/game/combat-v6/')) {
        button = findButton('[data-guide="combat.actions"] button', '自动');
        if (button?.getAttribute('aria-pressed') === 'true') return;
      } else if (path.replace(/\/$/, '') === '/game/ancient-demon-invasion') {
        button = findButton('.invasion-operation-footer button', '开启下一波');
      }
      if (!button && (path.startsWith('/game/combat-v6/hunt/') || path.startsWith('/game/hunt-team'))) {
        const back = findButton('button', '返回讨伐');
        const status = back?.parentElement?.parentElement?.querySelector('[role="status"]');
        if (/此次所得已收妥|助战得胜/.test(status?.textContent ?? '')) button = back;
      }
      if (!button) return;
      lastClickAt = Date.now();
      button.click();
    }, 500);
  })();
  function fail(message) {
    throw new Error(message);
  }
  function check() {
    if (stop || !home() || !root?.isConnected) fail('已暂停');
  }
  function log(text) {
    info.textContent = text;
    const row = document.createElement('li');
    row.textContent =
      new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '　' + text;
    historyEl.prepend(row);
    if (historyEl.children.length > 80) historyEl.lastChild.remove();
  }
  function local(k, v, owner = actor) {
    const key = id + ':' + owner + ':' + k;
    if (v !== undefined) localStorage.setItem(key, JSON.stringify(v));
    return JSON.parse(localStorage.getItem(key) || 'null');
  }
  async function wait(until, label) {
    while (Date.now() < until) {
      check();
      info.textContent =
        label + ' · ' + Math.ceil((until - Date.now()) / 1000) + ' 秒';
      await sleep(Math.min(1000, until - Date.now()));
    }
  }
  let chain = Promise.resolve();
  function req(path, body, key, stream = false, method) {
    const stamp = epoch;
    const run = chain.then(async () => {
      await sleep(Math.max(0, last + 650 - Date.now()));
      check();
      if (stamp !== epoch) fail('已切换任务');
      last = Date.now();
      const headers = body ? { 'Content-Type': 'application/json' } : {};
      if (key) headers['Idempotency-Key'] = key;
      const verb = method || (body ? 'POST' : 'GET');
      const readOnly = verb === 'GET' && !body && !stream;
      const [route, query] = path.split('?');
      const label = {
        '/player/resources': '角色状态',
        '/combat-v6/inventory':
          new URLSearchParams(query).get('location') === 'storage'
            ? '仓库'
            : '背包',
        '/auction/listings': '拍卖行情',
        '/cultivator/mail': '交易邮件',
        '/tasks': '破境任务',
      }[route];
      // 只重读当前查询，绝不回放购买、服丹、用符或闭关。
      const retries = readOnly && label && busy ? 2 : 0;
      let response, raw;
      for (let attempt = 0; ; attempt++) {
        if (attempt) {
          await sleep(attempt * 1500);
          check();
          if (stamp !== epoch) fail('已切换任务');
          last = Date.now();
        }
        try {
          response = await fetch(api + path, {
            credentials: 'include',
            cache: 'no-store',
            method: verb,
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(
              path.startsWith('/dungeon/') ? 200000 : stream ? 90000 : 45000,
            ),
          });
          raw = await response.text();
        } catch (e) {
          check();
          if (stamp !== epoch) fail('已切换任务');
          if (!readOnly) {
            stop = true;
            fail('连接中断，提交结果待核对，勿重复执行');
          }
          const reason = e.name === 'TimeoutError' ? '超时' : '连接中断';
          if (attempt >= retries) {
            stop = true;
            fail((label || route) + '读取失败 · ' + reason);
          }
          log(
            label +
              '读取' +
              reason +
              ' · 重试 ' +
              (attempt + 1) +
              '/' +
              retries,
          );
          continue;
        }
        if (response.status === 428) {
          window.dispatchEvent(new Event('daoyou:play-verification-required'));
          verifyNotice('遇到辨符，正在自动验证…');
          const verified = await waitForVerification(90000);
          if (!verified) {
            stop = true;
            fail('辨符未通过，请手动完成验证后重新操作');
          }
          verifyNotice('辨符已通过，继续当前操作');
          // 428 未提交业务写入；继续循环用同一请求（含同一幂等键）重试。
          continue;
        }
        if (attempt < retries && [502, 503, 504].includes(response.status)) {
          log(
            label +
              '返回 ' +
              response.status +
              ' · 重试 ' +
              (attempt + 1) +
              '/' +
              retries,
          );
          continue;
        }
        break;
      }
      if ([401, 403, 429].includes(response.status) || response.status >= 500) {
        let detail;
        try {
          detail = JSON.parse(raw);
        } catch {}
        if (
          response.status === 503 &&
          path.endsWith('/analyze') &&
          detail?.qiRefunded &&
          detail.analysisFinal
        )
          return { refunded: true, message: detail.error };
        stop = true;
        fail(
          (readOnly && label ? label : '服务') +
            '返回 ' +
            response.status +
            ' · ' +
            (detail?.error || '请稍后核对'),
        );
      }
      if (stream && response.ok) {
        if (/"type"\s*:\s*"error"/.test(raw)) fail('结算失败，请查看游戏记录');
        return raw;
      }
      let b;
      try {
        b = JSON.parse(raw);
      } catch {
        stop = true;
        fail('响应异常，请核对游戏记录');
      }
      if (!response.ok || b.success === false)
        fail(b.error || '请求未成功 ' + response.status);
      return Object.hasOwn(b, 'data') ? b.data : b;
    });
    chain = run.catch(() => {});
    return run;
  }
  const profile = () =>
    req('/player/resources?keys=profile,currency,progress,condition');
  async function run(job) {
    if (busy) return;
    busy = true;
    menuLoad = null;
    stop = false;
    root.querySelectorAll('[data-menu]').forEach((el) => (el.hidden = true));
    root.dataset.busy = '1';
    try {
      await navigator.locks.request(id, { ifAvailable: true }, async (lock) => {
        if (!lock) fail('其他窗口正在执行');
        const r = await profile();
        actor = r.cultivatorId;
        if (!actor) fail('角色信息未就绪');
        log(r.resources.profile.data.cultivator.name + ' · 开始');
        await job();
      });
    } catch (e) {
      log('暂停 · ' + e.message);
    } finally {
      busy = false;
      stop = false;
      root.dataset.busy = '0';
      menuAt = 0;
      if (job === daily || job === tower) root.parentElement?.querySelector('#dy-ledger button')?.click();
    }
  }
  const grade = [
    '凡品',
    '灵品',
    '玄品',
    '真品',
    '地品',
    '天品',
    '仙品',
    '神品',
  ];
  async function formulas(onPage) {
    const rows = [];
    for (let page = 1; page <= 100; page++) {
      const d = await req('/alchemy/formulas?page=' + page + '&pageSize=5');
      rows.push(...d.formulas);
      if (onPage && !(await onPage(d.formulas))) return null;
      if (!d.pagination.hasNextPage) break;
    }
    return rows.sort(
      (a, b) =>
        b.mastery.level - a.mastery.level ||
        b.mastery.exp - a.mastery.exp ||
        b.blueprint.targetStability - a.blueprint.targetStability,
    );
  }
  // 12月13至16日实炉。材料按名称、类型、属性和描述精确匹配，剂量固定玄品各30。
  const materialsByIndex = [
    [
      '化元生灵藕',
      'tcdb',
      '木',
      '七节碧藕，断口处溢出青色玉液，放入水泽可自行长成一具无魂灵体，修士施展分魂秘术后可短暂夺舍，用于探索险境或祭炼分身。',
    ],
    [
      '净魂灵香',
      'aux',
      '木',
      '点燃后烟气清淡不呛，能缓慢沉降识海杂波，结丹修士闭关前常焚一缕，以稳定心念并提升观想专注度。',
    ],
    [
      '玄霜髓露',
      'tcdb',
      '冰',
      '形如凝固的水滴，色作深蓝，触手冰寒刺骨实则蕴含温和水元，仅于万年玄冰窟核心处偶得，服之可护心脉、凝神魂，抵御心魔入侵。',
    ],
    [
      '凝露玄花',
      'herb',
      '水',
      '花心昼闭夜开，能在月下聚出寒露灵珠，炼制静心丹时最为常见，兼可压制心魔躁动与神识浮乱。',
    ],
    [
      '星纹藕',
      'herb',
      '水',
      '灵藕切面有星点斑纹，生长需月光与灵气共同浇灌。服之可明目清心，亦是制作‘凝神丹’不可或缺的辅料。',
    ],
    [
      '百年茯苓根',
      'herb',
      '土',
      '此物生长百年方有药效，其根茎肥厚，内蕴精纯土灵气，是炼制筑基丹的辅助灵材，能稳固药性，调和诸药。',
    ],
    [
      '地髓灵芝',
      'herb',
      '土',
      '生于地脉灵气交汇之处，通体呈褐黄色，芝盖上生有九道天然灵纹。此芝药性温和霸道，能固本培元，是筑基期修士炼制‘培元丹’的核心材料。',
    ],
    [
      '铁甲犀角',
      'monster',
      '土',
      '成年铁甲犀额头独角，色如生铁，沉重无比，角尖布满螺旋纹路，研磨粉可入炼体丹药，或直接锻成破甲锥。',
    ],
    [
      '血蝠翼膜',
      'monster',
      '风',
      '采自百年血蝠的翅膜，薄如蝉翼，透着淡淡的血红，风干后兼具韧性与透气性，是炼制隐匿披风或暗影符箓的绝佳基底。',
    ],
    [
      '凝碧灵液',
      'aux',
      '木',
      '采集百年翠竹叶尖晨露，并辅以数味木属性药材经由特殊手法凝练而成，呈碧绿色泽，涂抹于法器表面可提升其木灵亲和度。',
    ],
    [
      '青木尘砂',
      'aux',
      '木',
      '千年古木根系下的腐朽木屑与砂土混合之物，散发淡淡草木清香，蕴含生发之机，用作炼丹辅料能激发药材灵性，尤其适合炼制回春类丹药。',
    ],
    [
      '温阳鹿血精',
      'tcdb',
      '火',
      '取自千年雪鹿心脏处的血液精华，色泽鲜红透亮，温热不散。用于中和寒性药材，防止药效过激导致经脉冻结。若单独使用会引发燥热，必须与其他凉性主材配伍。',
    ],
    [
      '血菩提',
      'herb',
      '火',
      '果实似玛瑙般殷红，内里汁液粘稠如血。此果能极大补充修士气血，常被用作炼制疗伤圣药‘生骨丹’的主材。',
    ],
    [
      '土窠蚁后腺',
      'monster',
      '土',
      '从成熟土窠蚁后体内剥离的蜜腺，形如蚕豆，分泌出的琥珀色黏稠液体灵气浓郁，是炼制筑基期培元丹的罕见药引。',
    ],
    [
      '赤鳞蟒蜕',
      'monster',
      '火',
      '从三阶火蟒蜕下的完整皮囊，色如赤铜，坚硬异常，其上隐约可见天然火纹，常用于炼制防护内甲或火系灵符。',
    ],
    [
      '玄水蟒逆鳞',
      'monster',
      '水',
      '筑基期玄水蟒颈部唯一逆生之鳞，常年受体内水灵气滋养，可吸纳八方水汽，是炼制水属性防御内甲或避水灵珠的核心材料。',
    ],
    [
      '清心玉髓',
      'aux',
      '冰',
      '产自极北寒潭底部的冰魄结晶，触感温润如玉，入炉时散发淡淡的薄荷清香。其性至纯至静，是稳固心神、清除杂念的上品辅材。若火候稍过，会迅速化为白霜流失药效。',
    ],
    [
      '玄冰草',
      'herb',
      '冰',
      '通体晶莹剔透，内部似有寒气流转，不畏霜雪，只长于万丈雪山之巅。药性极寒，可中和火毒。',
    ],
    [
      '赤焰龙涎草',
      'herb',
      '火',
      '生于火山口附近的灵草，叶片呈暗红色，触碰有灼烧感。入炉时散发辛辣焦香，是提升妖兽气血与肉身强度的核心主材。其药性霸道，需以温和辅料中和，否则易导致丹成后药力暴走，伤及服用者经脉。',
    ],
    [
      '赤阳参',
      'herb',
      '火',
      '三十年以上的火性灵参，参体赤红如火须，生长于火山地脉附近，蕴含纯阳之气，是炼制[阳极丹]的核心辅药。',
    ],
    [
      '三叶凤尾草',
      'herb',
      '火',
      '叶片状如凤尾，年份越久叶片边缘的金色纹路越多，百年份便有丹道修士称之为‘凤尾草’。其内蕴的火灵气极为精纯，是炼制结丹期火系丹药‘九阳丹’不可或缺的一味主药。',
    ],
    [
      '青霜叶',
      'herb',
      '风',
      '状如枫叶，色泽幽蓝带白霜，于晨露未干时采摘最佳。蕴含风属性灵气，可令丹药更易在体内化散，药力通达四肢百骸。',
    ],
    [
      '碧磷石粉',
      'aux',
      '木',
      "碧磷矿研磨所得，呈幽绿色荧光粉末，能引动木火灵气，是筑基修士炼制'碧火丹'不可或缺的调合辅料。",
    ],
    [
      '雷纹虎皮',
      'monster',
      '雷',
      '取自妖丹期雷纹虎的完整虎皮，皮毛上天生有银色雷纹，可吸纳游离雷电，是制作高阶防御内甲与雷遁符的绝佳材料。',
    ],
    [
      '墨蛟逆鳞',
      'monster',
      '水',
      '取自结丹期墨蛟颈部逆生之鳞，坚硬异常，自带墨色毒雾，是炼制护心镜或剧毒暗器的上好胚材。',
    ],
    [
      '炎蚣背甲片',
      'monster',
      '火',
      '三阶炎蚣头部后的第一节背甲，通体赤红如火，常年被高温灼烧而自带一股纯阳烈气，可直接作为低阶火符的材料基底。',
    ],
    [
      '千机引雷针',
      'tcdb',
      '雷',
      '细如牛毛的古铜色长针，表面刻满细密阵纹，抛出后可自动引动九天玄雷轰击目标，专破护体灵光，是偷袭破防的奇门异宝。',
    ],
    [
      '鸣雷藤',
      'herb',
      '雷',
      '藤蔓细长，其上缠绕着细小的电弧。生长在雷击木旁，触碰时会发出低沉的雷鸣声，是引雷入药的绝佳媒介。',
    ],
    [
      '雷公菌',
      'herb',
      '雷',
      '一种看似普通的暗灰色菌类，只在雷雨过后的古木上出现。触手有麻痹感，但其内部极其暴虐的雷灵力是激发潜能的良药。',
    ],
    [
      '风灵琉璃盏',
      'tcdb',
      '风',
      '通体无形，似有若无的淡青色透明器物，内蕴七十二道先天风灵之气，置于阵眼可驱动风遁大阵，令修士瞬息百里而不被察觉。',
    ],
    [
      '血蝠翼膜',
      'monster',
      '火',
      '从吸血蝠妖翼上剥下的筋膜，半透明状，布满鲜红血丝。此物柔韧且透气，对血气有天然亲和力，是炼制飞行法器或血道符箓的常用材料。',
    ],
    [
      '玉露茯苓',
      'herb',
      '土',
      '生于千年古木荫蔽下的茯苓，受月华晨露滋养，表皮洁白如玉。以此入药，可中和丹中药性，是筑基期常用的辅佐灵材。',
    ],
    [
      '蕴气粉尘',
      'aux',
      '土',
      '从矿井深处采集的灵脉伴生岩层磨碎而成，灰褐色微末，内含微弱的地脉土气与灵气，在炼丹收丹时撒入炉中，可锁住丹药灵气不散，提升成丹率。',
    ],
    [
      '墨鳞鱼鳔囊',
      'monster',
      '水',
      '取自黑水河墨鳞鱼体内的气囊，坚韧如皮革，内壁附着数层墨色黏液，遇水可瞬间胀大数倍，炼器后能制成储水灵袋。',
    ],
    [
      '凝火灵尘',
      'aux',
      '火',
      '采集自地火溶洞深处的细腻粉尘，呈赤红色，每粒粉尘都蕴含一丝微弱火灵气，撒入炼丹炉中能稳步提升炉火温度，对控制丹火有微效。',
    ],
    [
      '琼浆灵液',
      'aux',
      '水',
      '取自地脉深处的灵泉之眼，色泽乳白如玉，蕴含精纯的调和之气，炼制筑基期丹药时加入少许，可令药性圆融，低概率提升成丹品质。',
    ],
    [
      '雷鬃野猪獠牙',
      'monster',
      '雷',
      '取自三阶妖兽雷鬃野猪的下颚獠牙，表面缠绕着淡蓝色电弧，蕴含狂暴雷灵力，是炼制雷系阵盘或雷符的上佳载体材料。',
    ],
    [
      '金线茯苓',
      'herb',
      '土',
      '形似寻常茯苓但表皮生有金色细纹，深埋地脉三尺之下，吸收地气而生，可调和药性，是不少筑基丹方中的常见调和辅药。',
    ],
    [
      '玉骨花',
      'herb',
      '土',
      '花瓣洁白若羊脂白玉，花蕊却泛着幽幽碧光。传闻此花汲取地底阴气与玉石精华而生，对淬炼骨骼经脉有大用处。',
    ],
    [
      '天罡元晶核',
      'tcdb',
      '金',
      '拳头大小的六棱晶体，内蕴点点星光，据传乃天外陨星核心碎片，蕴含一丝至阳至刚之力，可淬炼法器使之附着诛灭邪魔之威。',
    ],
    [
      '凝血朱果',
      'herb',
      '火',
      '百年开花、百年结果的灵果，通体赤红如血，果肉蕴含磅礴气血之力，是炼制‘凝血丹’与锻体药浴的主材。',
    ],
    [
      '紫电貂尾骨',
      'monster',
      '雷',
      '从紫电貂尾椎骨中抽出的唯一一节雷纹骨，短如指节，通体透紫，触碰时有轻微麻痹感，是传送雷系术法的绝佳媒介。',
    ],
    [
      '玄黄果',
      'herb',
      '木',
      '果皮呈玄黄二色，表面有混沌气息流转。传闻此果吸收天地初开的一缕玄黄之气，是筑基期修士淬炼体魄的无上灵果。',
    ],
    [
      '凝露草',
      'herb',
      '水',
      '叶片圆润嫩绿，顶端常悬一滴露水，不论晴雨皆不干涸。此草能净化丹毒，提升丹药的纯净度。',
    ],
    [
      '寒烟草',
      'herb',
      '冰',
      '通体碧绿，叶面结有薄霜，生长于背阴湿寒之地，其汁液有麻痹经络之效，常被丹修用来中和火毒。',
    ],
    [
      '朱血果',
      'herb',
      '火',
      '通体赤红如血，生于炎阳之地，百年一熟。蕴含浓郁的火属性灵气，是炼制‘火元丹’与‘血魄丹’的主药。',
    ],
    [
      '凝血草',
      'herb',
      '水',
      '生于阴湿山涧的矮小灵草，叶片呈暗红色，脉络中隐约有血光流转。可入丹炉，有稳固气血、精炼血元之效，对炼体修士尤为珍贵。',
    ],
    [
      '太阴凝露',
      'aux',
      '冰',
      '月圆之夜于幽谷寒潭之上凝结的夜露，冰寒清冽，色泽透明带淡蓝光泽，蕴含太阴月华之力，炼丹时添加能压制烈性药材的燥火，使之变得温和易控。',
    ],
    [
      '金线兰',
      'herb',
      '金',
      '叶片上天然生有金色脉络，仿若阵纹。深藏于幽谷之中，吸纳金精之气，常用来调和烈性丹药中的锐金煞气。',
    ],
    [
      '赤阳参',
      'herb',
      '火',
      '生于地火脉眼处，通体赤红如血，参须卷曲似火蛇，蕴含纯阳药力，可强健筑基修士气血，驱散阴寒之毒。',
    ],
    [
      '碧髓芝',
      'herb',
      '木',
      '形如碧玉灵芝，表面有流光异彩，多生于灵木根部。木灵之气充沛，对滋养神魂、恢复丹田暗伤有奇效。',
    ],
    [
      '赤角蟒骨',
      'monster',
      '火',
      '从结丹期赤角蟒眼眶中取出的眉骨，坚硬无比，隐隐散发火煞之气。常被炼器师用作飞剑剑胚的点睛辅料。',
    ],
    [
      '玉骨灵花',
      'herb',
      '土',
      '此花生在灵兽骸骨积聚之地，花瓣洁白如玉，花蕊赤红，需吸收骨骼精华百年方能绽放，能固本培元，是筑基丹的常见主材。',
    ],
    [
      '地甲犀角',
      'monster',
      '土',
      '三阶地甲犀额头独角，颜色深黄，表面有自然的螺旋纹路。角内蕴含纯净的土脉之力，是炼制[土遁符]的最佳载体。',
    ],
    [
      '赤金藤',
      'herb',
      '金',
      '藤蔓坚硬如铁，泛着暗金色的金属光泽，常缠绕于矿脉之上。此物能强化丹药品阶，使丹药更有金石之性。',
    ],
    [
      '净世白莲粉',
      'aux',
      '土',
      '由千年白莲研磨而成的细粉，色泽雪白无瑕，入水不染。具有极强的净化特性，能有效压制丹药中的丹毒与杂质。虽无直接增益效果，却是保证高阶丹药纯净度的必备辅料。',
    ],
    [
      '火髓果',
      'herb',
      '火',
      '果实外壳坚硬如石，内里却滚烫如同岩浆。剥开后有红芒冲天，蕴含的纯粹火灵力可助修士冲破瓶颈。',
    ],
    [
      '玉髓芝',
      'herb',
      '水',
      '通体晶莹如白玉雕琢，芝盖边缘泛着淡淡的玄黄之气，年份约在五百年以上。此物聚天地灵气而生是炼制筑基期破境丹药‘玉髓丹’的核心主药之一。',
    ],
    [
      '雷击木芯',
      'herb',
      '雷',
      '被天雷劈中但未完全烧毁的古树中心部分，纹理中残留微弱电芒。具有极强的贯通之力，可强行冲破顽固的经脉淤塞，但副作用极大，容易损伤根基。仅适用于绝境突破，不可常规服用。',
    ],
    [
      '龙涎参',
      'herb',
      '土',
      '形态酷似盘踞的幼龙，通体金黄，参须繁多且散发浓郁的土腥味。其年份越久药力越强，是炼制结丹期大补元气丹药‘龙涎丹’的不可或缺的主药。',
    ],
    [
      '雷击枯枝',
      'herb',
      '雷',
      '被天雷劈中但未完全烧毁的树枝，表面焦黑内部仍保留木质纤维。含有微弱的雷属性灵气，能激发药性活力，防止丹药因过于阴寒而失效。需小心控制火候，否则容易炸炉。',
    ],
    [
      '三叶灵参',
      'herb',
      '木',
      '生长于灵气充沛之地的人参异种，三片复叶皆脉络清晰，药龄逾三百年，是炼制筑基期精进修为丹药的上佳主药。',
    ],
    [
      '太阴月魄圭',
      'tcdb',
      '水',
      '漆黑如墨的玉圭，月圆之夜则会散发出朦胧银辉，可自动吸纳太阴之力，佩戴此物修炼者，可使心神澄澈，避绝一切幻术侵扰。',
    ],
    [
      '紫府孕灵石',
      'tcdb',
      '土',
      '生于地脉交汇处的奇异石胎，通体紫光流转，内部似有灵胎孕育，可感应天地灵气，是构筑阵基或辅助结丹修士感悟瓶颈的珍品。',
    ],
    [
      '玄黄地母涎',
      'tcdb',
      '土',
      '色泽混沌如鸡子，似液非液，滴落可令凡草化为灵草，乃大地下极深处万年凝结的戊土精粹，魔道修士得之甚至可炼制身外化身。',
    ],
    [
      '月光草',
      'herb',
      '水',
      '此草茎秆透明，于月圆之夜会散发出清冷柔光，是炼制静心丹的主材之一，可助修士驱散心魔杂念。',
    ],
    [
      '赤麟妖骨',
      'monster',
      '火',
      '取自百年火鳞蟒的脊骨，通体赤红如玉，常年受地火浸润，内蕴一丝纯阳妖气，是炼制火属性法器的良材。',
    ],
    [
      '铁背苍狼骨',
      'monster',
      '土',
      '三阶铁背苍狼的后腿主骨，坚硬异常，敲击有金铁之声，内置细微的土灵脉络，常用于炼制飞剑剑胚的骨架。',
    ],
  ];
  function formulaKey(id) {
  let hash = 2166136261;
  for (const c of String(id)) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}
  const firedBatches = {
    'a6b42355': [[0, 0, 1, 2, 3, 4, 5]],
    '868262aa': [[144, 6, 7, 8, 9, 10, 11]],
    'd80b9737': [
      [156, 12, 13, 8, 3, 1, 2],
      [0, 18, 19, 20, 9, 21, 22],
      [0, 12, 30, 11, 9, 3, 31],
      [0, 30, 11, 4, 1, 32, 2],
    ],
    '5a028c1d': [
      [0, 14, 15, 9, 16, 17, 10],
      [148, 23, 24, 25, 9, 16, 2],
      [0, 23, 33, 14, 9, 10, 35],
      [0, 23, 14, 33, 43, 32, 37],
      [0, 23, 14, 8, 40, 44, 34],
    ],
    '74d09f24': [
      [168, 26, 27, 28, 22, 1, 29],
      [112, 27, 58, 28, 59, 9, 1],
      [113, 58, 27, 60, 32, 9, 49],
      [0, 36, 27, 60, 32, 1, 49],
      [0, 36, 26, 12, 32, 9, 5],
      [0, 27, 36, 52, 9, 16, 1],
      [0, 58, 36, 9, 16, 55, 1],
    ],
    'a688ce5d': [
      [0, 23, 33, 24, 9, 16, 34],
      [0, 15, 14, 9, 10, 35, 32],
      [0, 14, 25, 8, 9, 10, 32],
      [0, 23, 30, 8, 9, 55, 3],
      [0, 23, 30, 8, 9, 55, 43],
    ],
    'c5b25ff1': [
      [0, 27, 26, 36, 32, 11, 37],
      [0, 27, 26, 36, 38, 39, 40],
      [195, 27, 26, 36, 38, 39, 30],
      [0, 27, 41, 36, 42, 39, 30],
      [0, 27, 28, 36, 43, 11, 5],
      [143, 27, 36, 41, 9, 2, 22],
      [0, 27, 36, 41, 9, 2, 32],
      [145, 27, 28, 36, 9, 2, 1],
      [0, 60, 36, 39, 16, 9, 1],
      [0, 27, 36, 58, 61, 9, 55],
      [0, 27, 36, 41, 40, 9, 55],
      [0, 41, 36, 9, 16, 55, 1],
    ],
    'f7a35314': [
      [0, 12, 45, 46, 9, 47, 21],
      [0, 12, 45, 46, 9, 48, 21],
      [0, 12, 49, 9, 50, 47, 21],
    ],
    'bfb4bb1e': [
      [0, 18, 51, 9, 10, 35, 32],
      [106, 18, 51, 31, 10, 35, 32],
      [0, 18, 52, 9, 10, 31, 34],
    ],
    '91e8442': [
      [125, 36, 53, 54, 9, 16, 43],
      [0, 36, 23, 41, 9, 3, 2],
    ],
    '976405c4': [
      [102, 40, 45, 31, 35, 55, 10],
      [0, 19, 30, 56, 9, 55, 1],
      [0, 19, 30, 57, 9, 47, 1],
    ],
    '93b655a1': [
      [101, 27, 38, 9, 1, 55, 12],
      [0, 27, 52, 9, 1, 55, 45],
      [0, 27, 52, 9, 1, 47, 11],
      [156, 27, 36, 41, 9, 2, 32],
      [0, 58, 27, 28, 46, 43, 35],
      [0, 58, 27, 28, 49, 9, 1],
      [0, 60, 36, 9, 2, 55, 1],
      [0, 60, 36, 59, 9, 55, 16],
    ],
    'a5fa093b': [
      [112, 27, 58, 28, 59, 9, 1],
      [0, 27, 36, 41, 9, 2, 32],
      [0, 58, 27, 36, 45, 9, 1],
      [0, 60, 36, 39, 16, 9, 1],
    ],
    'dac24cb9': [
      [0, 27, 36, 58, 16, 9, 55],
      [0, 60, 36, 39, 16, 9, 1],
    ],
    'bbf27ae2': [
      [0, 36, 27, 1, 9, 16, 55],
      [0, 36, 1, 58, 9, 62, 55],
    ],
  };
  const fingerprint = (m) => [m.name, m.type, m.element, m.description];
  // 与推演提示一致，名称和前64字提供线索，五行仅用于同分排序。
  const affinity = {
    marrow_wash: /洗髓|伐脉|易筋|脱胎换骨|洗筋|淬髓|疏通经脉/,
    body_skin: /皮肤|皮膜|筋膜|护膜|外皮|鳞|甲|护肤|虎皮/,
    body_sinew_bone: /筋骨|骨髓|龙骨|兽骨|骨粉|强筋|锻骨|骨骼/,
    body_organs: /脏腑|五脏|五气|肺腑|内腑|护心/,
    body_qi_blood: /气血|精血|血参|朱果|血魄|穴窍|血晶|补血/,
    body_primordial_spirit: /元神|神识|魂晶|清神|定魂|心魔|识海|神魂/,
    restore_hp: /气血|疗伤|生肌|回血|止血|愈合|补血/,
    restore_mp: /法力|回气|回元|补充灵力|恢复灵力|回灵/,
    heal_wounds: /疗伤|伤势|生肌|愈合/,
    cultivation: /修为|聚气|培元|闭关|道基/,
    detox: /解毒|祛毒|排毒|净化|清浊|消解丹毒/,
    beast_cultivation: /灵兽|兽粮|饲养|驯兽/,
    insight: /感悟|悟道|悟性|通悟/,
    clear_mind_support: /清心|静心|宁神|定神|心魔/,
    protect_meridians_support: /护脉|稳络|护心脉|保护经脉/,
    breakthrough_support: /突破|破境|冲关|瓶颈/,
    extend_lifespan: /延寿|寿元|续命|命元|延年/,
  };
  // 12月13日逐味记录，按主药效和材料指纹统计主材、可用、冲突次数。
  const verdictCounts = {
    body_primordial_spirit: {
      0: [2, 0, 0],
      1: [0, 4, 0],
      2: [0, 5, 0],
      3: [0, 5, 0],
      4: [0, 2, 0],
      5: [0, 1, 0],
      9: [0, 0, 1],
      12: [1, 0, 0],
      16: [1, 2, 0],
      19: [0, 0, 1],
      47: [0, 1, 0],
      61: [0, 0, 1],
      63: [2, 1, 0],
    },
    body_organs: {
      6: [3, 0, 0],
      7: [0, 3, 0],
      8: [0, 3, 0],
      9: [0, 1, 1],
      10: [0, 3, 0],
      11: [0, 3, 0],
      43: [1, 0, 0],
    },
    body_qi_blood: {
      1: [0, 2, 0],
      2: [0, 2, 0],
      3: [0, 2, 1],
      4: [0, 1, 0],
      8: [0, 1, 0],
      9: [0, 3, 0],
      10: [0, 1, 0],
      11: [1, 3, 0],
      12: [3, 0, 0],
      13: [0, 1, 0],
      18: [1, 0, 0],
      19: [0, 1, 0],
      20: [1, 1, 0],
      21: [0, 1, 0],
      22: [0, 1, 0],
      30: [1, 2, 0],
      31: [0, 2, 0],
      32: [0, 1, 0],
      35: [0, 1, 0],
      56: [0, 1, 0],
      61: [0, 0, 1],
    },
    body_skin: {
      2: [0, 1, 0],
      8: [0, 2, 0],
      9: [0, 7, 0],
      10: [0, 4, 0],
      14: [5, 2, 0],
      15: [2, 1, 0],
      16: [0, 4, 0],
      17: [0, 1, 0],
      23: [5, 0, 0],
      24: [0, 2, 0],
      25: [1, 1, 0],
      32: [0, 3, 0],
      33: [0, 4, 0],
      34: [0, 2, 0],
      35: [0, 2, 0],
      37: [0, 1, 0],
      40: [1, 0, 0],
      43: [1, 0, 0],
      44: [0, 1, 0],
      47: [0, 1, 0],
    },
    marrow_wash: {
      1: [0, 1, 0],
      2: [0, 2, 0],
      5: [0, 2, 0],
      8: [0, 0, 1],
      9: [0, 4, 1],
      11: [0, 3, 0],
      22: [0, 2, 0],
      26: [4, 0, 0],
      27: [13, 0, 0],
      28: [3, 0, 0],
      29: [0, 1, 0],
      30: [0, 3, 0],
      32: [0, 5, 0],
      36: [6, 3, 0],
      37: [0, 1, 0],
      38: [0, 2, 0],
      39: [2, 1, 0],
      40: [0, 1, 0],
      41: [3, 1, 0],
      42: [0, 2, 0],
      43: [0, 2, 0],
      58: [3, 0, 0],
      60: [0, 3, 0],
      64: [0, 0, 1],
      65: [0, 0, 1],
      66: [0, 1, 0],
    },
    restore_hp: {
      9: [0, 5, 0],
      10: [0, 1, 0],
      12: [5, 0, 0],
      21: [0, 4, 0],
      31: [0, 1, 0],
      45: [2, 1, 0],
      46: [1, 2, 0],
      47: [0, 3, 0],
      48: [0, 1, 0],
      49: [2, 0, 0],
      50: [0, 2, 0],
    },
    beast_cultivation: {
      9: [0, 4, 0],
      10: [0, 5, 0],
      18: [5, 0, 0],
      31: [0, 2, 0],
      32: [0, 3, 0],
      34: [0, 2, 0],
      35: [0, 4, 0],
      51: [0, 3, 0],
      52: [0, 1, 0],
      67: [0, 1, 0],
    },
    body_sinew_bone: {
      2: [0, 1, 0],
      3: [0, 1, 0],
      9: [0, 2, 0],
      16: [0, 1, 0],
      23: [1, 0, 0],
      36: [2, 0, 0],
      41: [1, 0, 0],
      43: [0, 1, 0],
      53: [1, 0, 0],
      54: [0, 1, 0],
    },
  };
  const partKey = (m) => JSON.stringify(fingerprint(m));
  const partIndex = new Map(
    materialsByIndex.map((m, i) => [JSON.stringify(m), i]),
  );
  function recommend(f, pool, saved, book, add) {
    const targets = [...f.pattern.targetPropertyVector].sort(
      (a, b) => b.weight - a.weight,
    );
    const main = targets[0]?.key;
    if (!Object.hasOwn(affinity, main)) return;
    const history = new Map();
    for (const h of book)
      for (const [i, v] of (h.verdicts || []).entries()) {
        const key = JSON.stringify(h.parts[i]);
        const counts = history.get(key) || [0, 0, 0];
        if (v === 'core') counts[0]++;
        if (v === 'usable') counts[1]++;
        history.set(key, counts);
      }
    const prior = saved.map(
      (h) => new Set(h.parts.map((p) => JSON.stringify(p))),
    );
    const failed = book
      .filter((h) => h.good === false && h.parts)
      .map(
        (h) =>
          new Set(
            h.parts
              .filter((p) => !h.bad?.includes(p[0]))
              .map((p) => JSON.stringify(p)),
          ),
      );
    const rated = [];
    for (const m of pool) {
      const key = partKey(m),
        text = m.name + ' ' + (m.description || '').slice(0, 64);
      const [core, usable, risk] = verdictCounts[main]?.[
        partIndex.get(key)
      ] || [0, 0, 0];
      const [ownCore, ownHelp] = history.get(key) || [0, 0];
      const proven = prior.some((set) => set.has(key)),
        known = proven || ownCore + ownHelp + core + usable > 0;
      if (risk >= core + usable && risk && !ownCore && !proven) continue;
      if (!known && /剧毒|阴煞|魔性|毒囊|阵盘|布阵|炼器|锻造|攻击/.test(text))
        continue;
      const hits = targets.map((t) => affinity[t.key]?.test(text) || false);
      const primary = ownCore > 0 || core > risk || hits[0];
      const support = /调和|稳固药性|药引|护脉|清心|承载药力|中和|净化/.test(
        text,
      );
      if (!primary && !known && !support && !hits.some(Boolean)) continue;
      const value =
        Number(primary) * 6 +
        Math.min(6, ownCore * 4 + core * 2) +
        Math.min(3, usable + ownHelp * 2) +
        Number(proven) * 4 +
        Number(support) +
        Number(m.element === f.pattern.dominantElement) * 0.1 -
        risk * 3;
      rated.push({ m, key, hits, primary, known, value });
    }
    rated.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
    // 保留旧配伍的核心与辅助组合，限制搜索宽度以免在展开菜单时阻塞页面。
    const seeds = [...prior, ...failed.slice(0, 3)]
      .map((set) => rated.filter((r) => set.has(r.key)))
      .filter((row) => row.length >= 4 && row.length <= 5)
      .sort((a, b) => b.length - a.length)
      .slice(0, 12);
    const candidates = [];
    function consider(row) {
      if (row.length !== 6 || !row.some((r) => r.primary)) return;
      const known = row.filter((r) => r.known).length,
        cores = row.filter((r) => r.primary).length;
      // 新组合最多留一味无记录材料，且要有辅助目标的直接证据。
      if (known < 5) return;
      if (
        known < 6 &&
        targets.length > 1 &&
        !row.some((r) => r.hits.slice(1).some(Boolean))
      )
        return;
      const coverage = targets
        .slice(1)
        .filter((_, i) => row.some((r) => r.hits[i + 1])).length;
      const overlap = Math.max(
        0,
        ...prior.map((set) => row.filter((r) => set.has(r.key)).length),
      );
      const score =
        overlap * 8 +
        coverage * 6 +
        Math.min(cores, 2) * 4 +
        row.reduce((n, r) => n + r.value, 0);
      candidates.push({
        row,
        score,
        reason:
          '主材候选 ' +
          row
            .filter((r) => r.primary)
            .map((r) => r.m.name)
            .join('、') +
          ' · 同方保留 ' +
          overlap +
          '/6 · 有记录 ' +
          known +
          '/6',
      });
    }
    for (const seed of [...seeds, []]) {
      const rest = rated.filter((r) => !seed.includes(r)).slice(0, 12);
      for (let i = 0; i < rest.length; i++) {
        const row = [...seed, rest[i]];
        while (row.length < 6) {
          const remaining = rest.filter((r) => !row.includes(r));
          if (!remaining.length) break;
          const score = (r) =>
            r.value +
            (!row.some((p) => p.primary) && r.primary ? 20 : 0) +
            6 *
              r.hits.filter((yes, j) => j && yes && !row.some((p) => p.hits[j]))
                .length;
          row.push(remaining.reduce((a, b) => (score(a) >= score(b) ? a : b)));
        }
        consider(row);
      }
    }
    for (const { row, reason } of candidates.sort((a, b) => b.score - a.score))
      add(
        row.map((r) => r.m),
        0,
        reason,
      );
  }
  function mixtures(f, stock) {
    if (
      f.pattern.slotCount !== 6 ||
      !grade.slice(0, 3).includes(f.pattern.minQuality)
    )
      return [];
    const pool = stock.filter((x) => x.rank === '玄品' && x.quantity >= 30);
    const book = local(f.id, undefined, f.cultivatorId) || [],
      out = [],
      used = new Set(),
      key = (ms) =>
        ms
          .map((x) => x.name)
          .sort()
          .join('|');
    function add(ms, priority = 0, reason = '') {
      if (
        ms.length !== 6 ||
        new Set(ms).size !== 6 ||
        ms.includes(undefined) ||
        new Set(ms.map((m) => m.id ?? m)).size !== 6
      )
        return;
      const sign = key(ms);
      if (
        used.has(sign) ||
        book.find((h) => h.sign === sign && !h.refundUntil)?.good === false ||
        ms.some((m) => conflicts.has(m.name)) ||
        book.some((h) => h.sign === sign && h.refundUntil > Date.now())
      )
        return;
      used.add(sign);
      out.push({ ms, sign, priority, reason });
    }

    const conflicts = new Set(book.flatMap((h) => h.bad || []));
    if (/洗髓/.test(f.name)) conflicts.add('凝煞尘');
    const byVersion = new Map(
      pool.map((m) => [JSON.stringify(fingerprint(m)), m]),
    );
    const saved = (firedBatches[formulaKey(f.id)] || []).map(([perfect, ...indices]) => ({
      perfect,
      parts: indices.map((i) => materialsByIndex[i]),
    }));
    for (const h of book) if (h.fired && h.parts) saved.push(h);
    for (const h of saved.sort((a, b) => b.perfect - a.perfect))
      add(
        h.parts.map((m) => byVersion.get(JSON.stringify(m))),
        h.perfect ? 2 : 1,
      );
    if (out.length || pool.length < 6) return out;
    recommend(
      f,
      pool.filter((m) => !conflicts.has(m.name)),
      saved,
      book,
      add,
    );
    return out;
  }
  async function brew(chosen) {
    if (local('pendingCraft')) {
      if (
        !confirm(
          '上一炉返回未确认。请先核对背包和扣费，确认已查清并开始新的一炉？',
        )
      )
        return;
      local('pendingCraft', null);
    }
    const stock = await req('/alchemy/materials'),
      all = chosen
        ? [chosen]
        : catalog && Date.now() < catalogUntil
          ? catalog
          : await formulas();
    const options = all
      .filter((f) => f.cultivatorId === actor)
      .map((f) => ({ f, choices: mixtures(f, stock) }))
      .filter((x) => x.choices.length && (chosen || x.choices[0].priority));
    options.sort(
      (a, b) =>
        b.f.mastery.level - a.f.mastery.level ||
        b.choices[0].priority - a.choices[0].priority ||
        b.choices.length - a.choices.length ||
        b.f.mastery.exp - a.f.mastery.exp,
    );
    if (!options.length)
      fail(
        chosen
          ? '材料不足或配伍证据不足，未推演'
          : '没有够料的实炉记录，未推演。可手选丹方试配',
      );
    const { f, choices } = options[0];
    const book = local(f.id) || [];
    const { ms, sign, priority } = choices[0];
    const source = ['新试配', '实出成丹', '实出玄品完美'][priority];
    if (
      !priority &&
      !confirm(
        f.name +
          ' · ' +
          choices[0].reason +
          '\n' +
          '无可复用整炉。仅付费试配一次，通畅自动开炉？\n' +
          ms.map((m) => m.name).join('、') +
          ' 各30',
      )
    )
      return;
    log(source + ' · 本次仅推演一次');
    await wait(local('cool') || 0, '推演冷却');
    const input = {
      requestId: uid(),
      materialIds: ms.map((m) => m.id),
      materialQuantities: Object.fromEntries(ms.map((x) => [x.id, 30])),
      materialVersions: Object.fromEntries(
        ms.map((x) => [x.id, JSON.stringify(x.members)]),
      ),
    };
    const mode = {
      formulaId: f.id,
      alchemyMode: 'formula',
      craftType: 'alchemy',
    };
    const pre = await req(
      '/craft?' +
        new URLSearchParams({
          ...mode,
          materialIds: input.materialIds.join(','),
          materialQuantities: JSON.stringify(input.materialQuantities),
          materialVersions: JSON.stringify(input.materialVersions),
        }),
    );
    if (!pre.validation?.valid || !pre.canAfford) fail('整炉费用或材料不足');
    log(
      f.name +
        ' · ' +
        ms.map((x) => x.name).join('、') +
        ' 各30 · ' +
        pre.cost.qi +
        '灵气 / ' +
        pre.cost.spiritStones +
        '灵石',
    );
    await wait(Date.now() + 3000, '即将付费推演');
    local('cool', Date.now() + 31000);
    const d = await req('/alchemy/formulas/' + f.id + '/analyze', input);
    if (d.refunded) {
      local(
        f.id,
        [{ sign, refundUntil: Date.now() + 300000 }, ...book].slice(0, 100),
      );
      return log('推演已退款，未开炉 · ' + d.message);
    }
    local('cool', Date.now() + 1000 * (d.cooldownRemainingSeconds ?? 30) + 500);
    const bad = d.materialJudgments
      .filter((x) => x.verdict === 'conflict')
      .map((x) => x.materialName);
    const good =
      d.valid &&
      d.fitBand === 'aligned' &&
      !bad.length &&
      d.analysisId &&
      d.batchProfile?.roleSummary !== '药路冲突';
    const entry = {
      names: ms.map((x) => x.name),
      sign,
      good: !!good,
      bad,
      verdicts: ms.map(
        (m) =>
          d.materialJudgments.find((j) => j.materialId === m.id)?.verdict ||
          null,
      ),
      parts: ms.map(fingerprint),
      perfect: 0,
      fired: false,
    };
    book.unshift(entry);
    local(f.id, book.slice(0, 100));
    log(
      '推演耗灵 ' +
        d.qiCostPaid +
        ' · 稳度 ' +
        d.stability +
        ' · ' +
        d.conclusion,
    );
    if (!good) {
      const replacement = mixtures(f, stock)[0];
      if (replacement)
        log('下次候选 · ' + replacement.ms.map((m) => m.name).join('、'));
      return log(
        '药路未通畅，停止推演 · 已耗 ' +
          d.qiCostPaid +
          ' 灵气' +
          (bad.length ? ' · 冲突 ' + bad.join('、') : ''),
      );
    }
    const body = {
      ...input,
      ...mode,
      requestId: uid(),
      analysisId: d.analysisId,
    };
    local('pendingCraft', body);
    const result = await req('/craft', body);
    local('pendingCraft', null);
    entry.fired = result.yieldProfile.totalQuantity > 0;
    entry.perfect = result.yieldProfile.lots
      .filter((x) => x.quality === '玄品' && x.appearance === 'perfect')
      .reduce((sum, lot) => sum + lot.quantity, 0);
    local(f.id, book.slice(0, 100));
    log(
      '已出炉 · ' +
        result.yieldProfile.totalQuantity +
        '颗 · 完美 ' +
        result.yieldProfile.lots
          .filter((x) => x.appearance === 'perfect')
          .reduce((a, b) => a + b.quantity, 0) +
        '颗',
    );
  }

  async function fight(base, battleId, label) {
    const url = base + '/sessions/' + encodeURIComponent(battleId);
    let s = await req(url);
    for (let i = 0; i < 200; i++) {
      if (s.sessionId !== battleId) fail('战局变更');
      if (s.outcome && s.settlement !== 'pending') return s.outcome;
      info.textContent = label + ' · 第 ' + s.round + ' 回合';
      s = await req(
        url + (s.outcome ? '/resolve' : '/auto'),
        s.outcome
          ? { expectedRevision: s.revision }
          : { type: 'AUTO', round: s.round, expectedRevision: s.revision },
      );
    }
    fail('战斗超时，请核对战局');
  }
  function showTower(v) {
    const n = v.rewards?.some((r) => r.floor === 20)
      ? 20
      : v.state?.highestFloor || 0;
    level.textContent = n === 20 ? '已通关' : (v.state?.floor || 1) + '层';
    return n;
  }
  async function tower() {
    let v = await req('/tower/state');
    if (showTower(v) >= 20 && !v.state?.battleId) return log('本周已通过20层');
    if (!v.eligible) fail('境界不足');
    if (!v.state || (v.state.status === 'FINISHED' && !v.state.battleId))
      v = await req('/tower/start', {});
    for (let i = 0; i < 85; i++) {
      let s = v.state;
      showTower(v);
      if (!s) fail('秘境状态缺失');
      const title = '蜃楼幻境 · 第' + s.floor + '层';
      let action, blessingId;
      if (s.battleId) {
        const outcome = await fight('/tower/battle', s.battleId, title);
        log(title + ' · ' + (outcome === 'victory' ? '胜利' : outcome));
        s = (await req('/tower/state')).state;
        if (!s || s.battleId !== v.state.battleId) fail('战局已切换，重新核对');
        action = 'complete';
      } else if (s.status === 'FINISHED') {
        log(
          s.reason === 'clear'
            ? '本周通关20层'
            : '止步第' + s.floor + '层 · ' + s.reason,
        );
        return;
      } else if (s.status === 'CHOOSING_BLESSING') {
        action = 'blessing';
        const priorities = ['might', 'edge', 'shell', 'iron', 'beastHide'];
        blessingId =
          priorities.find((k) => s.choices.some((c) => c.id === k)) ||
          s.choices[0]?.id;
        if (!blessingId) fail('无可选祝福');
      } else if (s.status === 'READY') action = 'battle';
      else fail('等待秘境结算');
      v = await req('/tower/action', {
        runId: s.runId,
        revision: s.revision,
        action,
        blessingId,
      });
    }
    fail('秘境状态未收敛');
  }
  async function divination() {
    for (let i = 0; i < 2; i++) {
      let v = await req('/divination'),
        r = v.record;
      if (r?.rewardGranted && r.dayKey === v.today) break;
      if (v.canDraw && (!r || r.rewardGranted))
        r = await req('/divination/draw', { direction: 'alchemy' });
      if (!r?.drawId) break;
      if (!r.rewardGranted)
        await req(
          '/stream/divination/interpret',
          { drawId: r.drawId },
          null,
          true,
        );
    }
    const v = await req('/divination');
    log(
      v.record?.dayKey === v.today && v.record.rewardGranted
        ? '占卜已领 · ' + v.record.rewardName
        : '占卜待核对',
    );
  }
  async function donate() {
    const status = () => req(sect + 'construction-member');
    if ((await status()).constructedToday) return log('今日已捐');
    if ((await profile()).resources.currency.data.spiritStones < 400000)
      return log('灵石不足40万，跳过');
    const f = (await req(sect + 'infrastructure')).facilities
      .filter((x) => x.upgradeable && x.level < x.maxLevel)
      .sort((a, b) => a.level - b.level)[0];
    if (!f) return log('暂无可建造设施');
    await req(
      sect + 'construction/donate',
      { facilityKey: f.key, spiritStones: 400000 },
      uid(),
    );
    const d = await status();
    log(
      d.constructedToday && d.spiritStones === 400000
        ? '捐赠40万 · 贡献+' + d.contribution
        : '捐赠待核对',
    );
  }
  async function field() {
    const get = () => req('/spirit-field');
    let d = await get();
    if (d.pendingQuantity > 0) {
      await req('/spirit-field/harvest', {
        requestId: uid(),
        expectedVersion: d.profile.version,
      });
      d = await get();
      log('灵田剩余待收 ' + d.pendingQuantity);
    }
    const targets = d.plots
      .filter(
        (x) => ['神品', '仙品'].includes(x.plant?.quality) && x.plant.canMature,
      )
      .map((x) => ({ plantId: x.plant.id, plotIndex: x.index }));
    if (targets.length) {
      await req('/spirit-field/mature-batch', {
        requestId: uid(),
        expectedVersion: d.profile.version,
        targets,
      });
      d = await get();
    }
    log(
      '灵田 · 神品' +
        d.plots.filter((x) => x.plant?.quality === '神品').length +
        '株，待选方向' +
        d.plots.filter((x) => x.plant?.canBranch).length +
        '，待蜕变' +
        d.plots.filter((x) => x.plant?.canEvolve).length +
        '，空位' +
        d.plots.filter((x) => !x.plant).length,
    );
  }
  // 同品相的历史玄品炼体增量 × 100 + 1000。特殊丹按实际药效计价。
  function pillOffer(item) {
    const d = item.instanceData,
      s = d?.spec;
    if (
      !['bag', 'storage'].includes(item.location) ||
      item.definitionId !== 'consumable.v1' ||
      d?.quality !== '玄品' ||
      s?.kind !== 'pill' ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 50 ||
      !Array.isArray(s.operations)
    )
      return;
    const grade = s.alchemyMeta?.appearance;
    const tier = new Map([
      ['low', ['下品', 13400]],
      ['middle', ['中品', 14800]],
      ['high', ['上品', 16100]],
      ['perfect', ['完美', 18900]],
    ]).get(grade);
    const body = s.operations.find(
      (op) =>
        op.type === 'advance_track' &&
        (op.track === 'marrow_wash' || op.track?.startsWith('body.')),
    );
    const pet = s.operations.find((op) => op.type === 'gain_beast_cultivation');
    const effect = body || pet;
    if (effect && (!Number.isSafeInteger(effect.value) || effect.value <= 0))
      return;
    const price = body
      ? body.value * 100 + 1000
      : pet
        ? pet.value * 5
        : tier?.[1];
    if (!Number.isSafeInteger(price) || price <= 0) return;
    return {
      item,
      price,
      label:
        d.name +
        ' ' +
        (tier?.[0] || '玄品') +
        ' ×' +
        item.quantity +
        ' · ' +
        price +
        '灵石/颗',
    };
  }
  async function listPills() {
    const { slots } = await req('/auction/listings?scope=mine&limit=10');
    const free = slots?.limit - slots?.used;
    if (!Number.isSafeInteger(free) || free <= 0) fail('没有可用寄售位');
    const bag = await inventory('bag', 'consumable'),
      storage = await inventory('storage', 'consumable');
    const offers = [...bag, ...storage]
      .map(pillOffer)
      .filter(Boolean)
      .sort((a, b) => b.price * b.item.quantity - a.price * a.item.quantity);
    if (!offers.length) return log('没有可定价的玄品丹药单堆超过50颗');
    const plan = offers.slice(0, free);
    const total = plan.reduce((n, x) => n + x.price * x.item.quantity, 0);
    const lines = plan.map(
      (x) => (x.item.location === 'storage' ? '取仓 · ' : '') + x.label,
    );
    if (
      !confirm(
        '公开上架玄品丹 · ' +
          plan.length +
          '堆 · 税前' +
          total.toLocaleString() +
          '灵石\n' +
          lines.join('\n') +
          (offers.length > free
            ? '\n寄售位不足，另留' + (offers.length - free) + '堆'
            : '') +
          '\n确认后按清单逐堆上架？',
      )
    )
      return log('已取消上架');
    check();
    if ((await profile()).cultivatorId !== actor) fail('角色变化，请重新核对');
    let count = 0;
    for (const offer of plan.sort(
      (a, b) =>
        Number(a.item.location === 'storage') -
        Number(b.item.location === 'storage'),
    )) {
      let item = offer.item;
      if (item.location === 'storage') {
        await req('/combat-v6/inventory', {
          action: 'transfer_many',
          location: 'bag',
          items: [{ id: item.id, revision: item.revision }],
        });
        const current = await inventory('bag', 'consumable');
        const found = current.find(
          (i) =>
            i.id === item.id &&
            i.revision === item.revision + 1 &&
            i.quantity === item.quantity &&
            pillOffer(i)?.price === offer.price,
        );
        if (!found) fail('取仓后堆叠已变化，已留袋，请重新核对');
        item = found;
      }
      const result = await req('/auction/list', {
        requestId: uid(),
        itemId: item.id,
        revision: item.revision,
        quantity: item.quantity,
        price: offer.price,
        visibility: 'public',
      });
      if (!result?.listingId) fail('上架回执未确认，请先查看我的寄售');
      log('已上架 ' + ++count + '/' + plan.length + ' · ' + offer.label);
    }
    log(
      '已上架玄品丹 ' +
        count +
        '堆 · 税前标价 ' +
        total.toLocaleString() +
        ' 灵石',
    );
  }
  async function inventory(location, kind) {
    let out = [];
    for (let page = 0; page < 100; page++) {
      const d = await req(
        '/combat-v6/inventory?' +
          new URLSearchParams(
            kind ? { location, kind, page } : { location, page },
          ),
      );
      out.push(...d.items);
      if (out.length >= d.total || !d.items.length) break;
    }
    return out;
  }
  // 与 prepareInscriptionStrengthen 一致，单批最多两堆、15次。
  function inscriptionPlan(items, locks) {
    const patterns = new Map();
    const seen = new Set();
    for (const item of items) {
      if (!['bag','storage'].includes(item.location) || item.equipped ||
          Number.isInteger(locks[item.id])) continue;
      const match = /^inscription\.(.+)\.(\d+)$/.exec(item.definitionId);
      if (!match || seen.has(item.id) || !Number.isInteger(item.quantity) || item.quantity < 1)
        fail('阵纹库存异常，请重新读取');
      seen.add(item.id);
      const pattern = match[1], level = Number(match[2]);
      if (level < 1 || level > 19) fail('未知阵纹等级');
      if (!patterns.has(pattern)) patterns.set(pattern, Array.from({length:20},()=>[]));
      patterns.get(pattern)[level].push(item);
    }
    let total = 0, stones = 0, first;
    for (const [pattern, levels] of patterns) {
      let carry = 0;
      for (let level = 1; level < 19; level++) {
        const stacks = levels[level];
        carry = Math.floor(stacks.reduce((n,x)=>n+x.quantity,carry)/2);
        if (!carry) continue;
        const price = 8 * 2 ** (level - 1);
        total += carry;
        stones += carry * price;
        if (first && first.level <= level) continue;
        // 只为当前库存构造引用，后续每批使用新版本号。
        const pair = stacks.sort((a,b)=>b.quantity-a.quantity).slice(0,2);
        const times = Math.min(15, Math.floor(pair.reduce((n,x)=>n+x.quantity,0)/2));
        let left = times * 2;
        const inscriptions = [];
        for (const x of pair) {
          if (!left) break;
          const quantity = Math.min(x.quantity,left);
          inscriptions.push({id:x.id,revision:x.revision,quantity});
          left -= quantity;
        }
        first = {level, times, inscriptions, name:pair[0].name,
          output:'inscription.'+pattern+'.'+(level+1), cost:price*times};
      }
    }
    return {total,stones,first};
  }

  async function mergeInscriptions() {
    const endpoint = '/combat-v6/inscriptions';
    const read = async () => inscriptionPlan([
      ...await inventory('bag','inscription'),
      ...await inventory('storage','inscription'),
    ], pins());
    const status = await req(endpoint);
    if (status.ownerId !== actor || status.blockedReason)
      fail(status.blockedReason || '角色已切换');
    let plan = await read();
    if (!plan.total) return log('暂无可合成的未锁定阵纹');
    const {total,stones} = plan;
    if (stones > status.spiritStones) fail('全部合成需 '+stones+' 灵石，余额不足，未合成');
    if (!confirm('合成背包和仓库全部未锁定阵纹？\n逐级合成 '+total+' 次，最高19级。\n共 '+stones.toLocaleString()+' 灵石，0 灵气。合成后不可拆分。'))
      return log('已取消阵纹合成');
    let done = 0, spent = 0;
    while (plan.first) {
      check();
      const batch = plan.first;
      const locks = pins();
      if (batch.inscriptions.some(x=>Number.isInteger(locks[x.id])) ||
          done+plan.total !== total || spent+plan.stones !== stones)
        fail('阵纹库存或锁定状态已变化，请重新核对');
      const requestId = uid();
      const result = await req(endpoint, {
        action:'strengthen', requestId, inscriptions:batch.inscriptions,
        expectedCost:{qi:0,spiritStones:batch.cost},
      });
      if (result.requestId !== requestId || result.action !== 'strengthen' ||
          result.cost?.qi !== 0 || result.cost.spiritStones !== batch.cost ||
          result.grants?.length !== 1 || result.grants[0].definitionId !== batch.output ||
          result.grants[0].quantity !== batch.times)
        fail('阵纹回执不符，请核对背包，未重试');
      done += batch.times;
      spent += batch.cost;
      log(batch.name+' → '+(batch.level+1)+'级 ×'+batch.times+' · '+done+'/'+total+' · 累计 '+spent+' 灵石');
      plan = await read();
    }
    if (done !== total || spent !== stones) fail('剩余阵纹数量变化，已停止');
    log('阵纹合成完成 · '+done+' 次 · '+spent+' 灵石');
  }
  async function mining(seed) {
    let casts = [],
      sim = simulateMiningTranscript(seed, casts);
    for (let i = 0; i < MINING_MAX_CASTS && sim.tier !== 'S'; i++) {
      let best,
        score = -1;
      for (
        let t = Math.max(200, Math.ceil(sim.availableAtMs) + 80);
        t < Math.min(60000, sim.availableAtMs + 3100);
        t += 25
      ) {
        const next = [
          ...casts,
          { atMs: t, angleMilliDegrees: Math.round(miningAimAngleAt(t)) },
        ];
        const trial = simulateMiningTranscript(seed, next);
        if (
          !trial.valid ||
          trial.score <= sim.score ||
          trial.destroyedOreIds.length
        )
          continue;
        const rate =
          (trial.score - sim.score) / (trial.availableAtMs - sim.availableAtMs);
        if (rate > score) {
          score = rate;
          best = { next, trial };
        }
      }
      if (!best) break;
      casts = best.next;
      sim = best.trial;
      await sleep(0);
      check();
    }
    if (sim.tier !== 'S') fail('未找到S档采矿路径，未交卷');
    return { casts, duration: sim.completedAtMs };
  }
  const tasks = () => req(sect + 'tasks');
  async function sectTask(t) {
    const k = t.definitionId,
      title = t.presentation.title,
      path = sect + 'tasks/' + k;
    const act = (verb, input = {}, key = uid()) =>
      req(path + '/actions/' + verb, { input }, key);
    const refresh = async () => {
      t = (await tasks()).items.find((x) => x.definitionId === k);
    };
    const has = (key) => t.actions.some((x) => x.key === key && x.enabled);
    if (t.state === 'claimed') return;
    if (has('accept')) {
      await act('accept');
      await refresh();
    }
    if (
      t.state === 'active' &&
      t.actions.some(
        (x) => x.enabled && ['execute', 'enter', 'start'].includes(x.key),
      )
    ) {
      if (['gate_sweep', 'spirit_mining'].includes(k)) {
        const session = (await act('start')).outcome.data,
          { sessionId, rulesVersion, seed } = session;
        if (!sessionId || !seed || rulesVersion !== 3) fail('小游戏规则已变');
        const start = Date.now(),
          isMine = k === 'spirit_mining';
        const play = isMine
          ? await mining(seed)
          : {
              moves: sweepDirectionsForPath(createSweepBoard(seed).solution),
              duration: 5000,
            };
        const { duration, ...payload } = play;
        await wait(
          start + duration + 300,
          title + (isMine ? ' · 采矿S档路线' : ''),
        );
        await act(
          'complete',
          { sessionId, rulesVersion, ...payload },
          sessionId,
        );
      } else if (
        ['mine_patrol', 'weekly_bounty_battle', 'weekly_tournament'].includes(k)
      ) {
        const base = '/combat-v6/sect-tasks',
          current = await req(base + '/sessions/current');
        if (current && !current.outcome && current.taskId !== k)
          fail('其他宗门战斗进行中');
        const battleId =
          current?.taskId === k && !current.outcome
            ? current.sessionId
            : (await act('execute')).outcome?.data?.battleId;
        if (battleId) await fight(base, battleId, title);
      } else if (t.requirement) {
        const r = t.requirement;
        if (grade.indexOf(r.minQuality) < 0 || grade.indexOf(r.minQuality) >= 5)
          return log(title + ' · 保护高阶或未知品级');
        const { items } = await req(path + '/submission-candidates');
        const chosen = items
          .filter((x) => x.eligible)
          .map((x) => x.item)
          .find(
            (i) =>
              i.quality === r.minQuality &&
              i.quantity >= r.quantity &&
              Number.isInteger(i.revision) &&
              ((r.kind === 'pill' &&
                i.appearance === (r.appearance?.grade || 'low')) ||
                (r.kind === 'equipment' &&
                  i.source === 'market' &&
                  !i.equipped) ||
                (r.kind === 'material' && grade.indexOf(i.quality) <= 2)),
          );
        if (!chosen) return log(title + ' · 无符合保护条件的交付物');
        await act('execute', {
          items: [
            {
              itemId: chosen.id,
              revision: chosen.revision,
              quantity: r.quantity,
            },
          ],
        });
      }
      await refresh();
    }
    if (has('claim')) {
      await act('claim');
      await refresh();
    }
    log(title + ' · ' + (t.state === 'claimed' ? '已领取' : '待完成'));
  }
  async function arena(battleId, title) {
    const url = '/combat-v6/arena/' + encodeURIComponent(battleId);
    let sent = 0;
    for (let i = 0; i < 360; i++) {
      const { session: s } = await req(url);
      if (s.spectator || !s.controlledUnitId) fail('非参战角色');
      if (s.stage === 'finished' || s.outcome) return s.outcome;
      info.textContent = title + ' · 第' + s.round + '回合';
      if (
        s.stage === 'collecting' &&
        sent !== s.round &&
        s.serverNow >= s.commandOpensAt &&
        s.serverNow < s.commandDeadlineAt &&
        !s.submittedUnitIds.includes(s.controlledUnitId)
      ) {
        await req(url + '/commands', {
          round: s.round,
          requestId: uid(),
          commands: 'AUTO',
        });
        sent = s.round;
      }
      await sleep(2000);
    }
    fail('战斗等待超时');
  }
  async function hunts() {
    let n = 0;
    for (const e of (await req('/hunts')).events) {
      const path = '/hunts/' + e.id;
      let lobby = await req(path);
      const t = lobby.myTeam;
      if (!lobby.claimed && lobby.open && t && t.members.length >= 2) {
        let battle = t.event?.id === e.id ? t.battleId : null;
        if (
          !battle &&
          t.leaderId === actor &&
          t.status === 'assembling' &&
          t.members.every((x) => x.ready || x.cultivatorId === actor)
        ) {
          const next = await req('/hunts/teams/' + t.id, {
            type: 'start',
            eventId: e.id,
            revision: t.revision,
          });
          battle = next?.battleId;
        }
        if (battle) {
          await arena(battle, '组队讨伐');
          await sleep(1500);
          lobby = await req(path);
        }
      }
      if (lobby.claimed) n++;
    }
    log('讨伐已领 ' + n + '/7' + (n < 7 ? ' · 检查队伍及就绪状态' : ''));
  }
  async function invasion() {
    const path = '/ancient-demon-invasion';
    let d = await req(path);
    const s = await req('/combat-v6/auto-strategy');
    if (!d.team || d.otherCharacter || !s.book.slots[2])
      return log('古魔 · 待组队或配置战术三');
    const target = async () => {
      const rows = (await req(path + '/ranking')).rows.filter(
        (x) => x.realm === d.team.realm,
      );
      const place = rows.find((x) =>
        x.participants.some((p) => p.cultivatorId === actor),
      );
      return (
        place &&
        (d.team.realm === '渡劫' || place.rank <= (rows.length <= 10 ? 1 : 10))
      );
    };
    if (await target()) return log('古魔已达目标');
    await tactic(2);
    for (let i = 0; i < 100; i++) {
      const team = d.team;
      if (!team || team.phase === 'finished') break;
      if (team.phase === 'battle' && team.battleId) {
        await arena(team.battleId, '古魔第' + team.wave + '波');
        await sleep(2000);
      } else if (team.phase === 'rest') {
        if (await target()) break;
        if (!team.leader) break;
        await req(path, { type: 'next', runId: team.id, wave: team.wave });
      } else if (
        team.phase === 'assembling' &&
        team.leader &&
        !team.startBlockedReason
      ) {
        await req(path, { type: 'start' });
      } else if (team.phase !== 'launching') break;
      await sleep(2000);
      d = await req(path);
    }
    log('古魔 · 已过' + d.completedWave + '波');
  }
  async function tactic(slot) {
    const path = '/combat-v6/auto-strategy',
      v = await req(path);
    if (!v.book.slots[slot]) return false;
    if (v.book.activeSlot !== slot)
      await req(
        path,
        {
          op: 'activate',
          slot,
          pathId: v.pathId,
          expectedRevision: v.book.revision,
        },
        null,
        false,
        'PUT',
      );
    return true;
  }
  async function attribute(slot) {
    const path = '/cultivator/attributes/plans',
      d = await req(path);
    if (
      !d.plans.some(
        (x) => x.slot === slot && Object.values(x.points).some((n) => n > 0),
      )
    )
      return false;
    if (d.activeSlot !== slot) {
      const v = await req(path + '/preview', { slot });
      if (v.slot !== slot || !v.basis) fail('加点方案已变');
      await req(path + '/activate', {
        slot,
        attributeBasis: v.basis,
        requestId: uid(),
      });
    }
    return true;
  }
  async function challenge() {
    let rank = await req('/rankings/my-rank');
    if (
      rank.rank === 1 ||
      !rank.remainingChallenges ||
      (await req('/rankings/challenge/current'))
    )
      return;
    const v = await req('/combat-v6/auto-strategy');
    if (!v.book.slots[0] || !v.book.slots[1] || !(await attribute(2)))
      return log('天骄 · 缺PVP战术或加点方案');
    const tried = new Set();
    try {
      await tactic(1);
      for (
        let n = 0;
        n < 5 && rank.remainingChallenges > 0 && rank.rank !== 1;
        n++
      ) {
        const rows = await req(
          '/rankings?realm=' + encodeURIComponent(rank.realm),
        );
        const ahead = rows
          .filter(
            (x) =>
              x.id !== actor &&
              (!rank.rank || x.rank < rank.rank) &&
              !tried.has(x.id),
          )
          .sort((a, b) => a.rank - b.rank);
        const opponent = ahead[0];
        if (!opponent && (rows.length || rank.rank)) break;
        const targetId = opponent?.id ?? null;
        tried.add(targetId);
        const r = await req('/rankings/challenge-battle/v6', {
          requestId: uid(),
          targetId,
          realm: rank.realm,
        });
        log(
          '天骄 · ' +
            (opponent ? '挑战第' + opponent.rank : '入榜') +
            ' · ' +
            (r.outcome || r.type),
        );
        rank = await req('/rankings/my-rank');
      }
    } finally {
      await tactic(0);
      await attribute(1);
    }
  }

  const boards = [
    ['天骄榜', 'rankings/my-rank'],
    ['炼丹榜', 'alchemy-contest'],
    ['百晓盛会', 'baixiao-meet'],
    ['除魔榜', 'ancient-demon-invasion'],
  ];
  async function readRank(path) {
    if (path === 'rankings/my-rank') {
      const me = await req('/' + path);
      if (me.rank > 0) return '第' + me.rank + '名';
      if (me.rank !== null || !Number.isInteger(me.remainingChallenges))
        return '待核对';
      return me.remainingChallenges === 30 ? '未做' : '未上榜';
    }
    const board = await req('/' + path + '/ranking');
    if (board.period?.state === 'unavailable') return '未开放';
    if (!board.period?.week) return '待核对';
    let mine = board.own ?? board.mine;
    if (path === 'ancient-demon-invasion') {
      const who = (await profile()).cultivatorId;
      if (!who || !Array.isArray(board.rows)) return '待核对';
      mine = board.rows.find((row) =>
        row.participants.some((p) => p.cultivatorId === who),
      );
    }
    if (mine?.rank > 0) return '第' + mine.rank + '名';
    if (mine) return '未上榜';
    const event = await req('/' + path);
    if (event.week !== board.period.week || event.otherCharacter)
      return '待核对';
    if (path === 'ancient-demon-invasion') {
      if (event.completedWave > 0 || event.lastBattleId) return '未上榜';
      return event.completedWave === 0 ? '未做' : '待核对';
    }
    if (event.session === null) return '未做';
    return event.session ? '未上榜' : '待核对';
  }
  async function rankings(report = true) {
    const panel = root.parentElement?.querySelector('[data-ranks]');
    if (!panel) return;
    for (const [i, [title, path]] of boards.entries()) {
      if (!panel.isConnected || (!report && busy)) return;
      const item = panel.children[i];
      let value = '待核对';
      try {
        value = await readRank(path);
      } catch (e) {
        if (report) log(title + ' · ' + e.message);
      }
      item.querySelector('b').textContent = value;
      item.toggleAttribute('data-missing', value === '未做');
      if (report) log(item.textContent);
      if (stop) {
        for (const [j] of boards.entries())
          if (j > i) panel.children[j].querySelector('b').textContent = '待核对';
        if (report) fail('榜单读取中止');
        break;
      }
    }
  }
  async function daily() {
    const initial = await tasks();
    let errors = 0;
    async function step(title, job) {
      check();
      info.textContent = title;
      try {
        await job();
      } catch (e) {
        if (stop) throw e;
        errors++;
        log(title + ' · ' + e.message);
      }
    }
    await step('PVE方案', async () => {
      await tactic(0);
      await attribute(1);
    });
    await step('每日占卜', divination);
    await step('灵田', field);
    await step('建设', donate);
    for (const task of initial.items
      .filter((x) => x.kind === 'daily' || x.kind === 'weekly')
      .sort(
        (a, b) =>
          Number(a.definitionId === 'weekly_diligence') -
          Number(b.definitionId === 'weekly_diligence'),
      ))
      await step(task.presentation.title, () => sectTask(task));
    await step('周俸', async () => {
      const status = () => req(sect + 'stipend');
      if (!(await status()).claimed)
        await req(sect + 'stipend/claim', {}, uid());
      log((await status()).claimed ? '周俸已领' : '周俸待核对');
    });
    await step('结伴讨伐', hunts);
    await step('天骄榜', challenge);
    await step('古魔入侵', async () => {
      try {
        await invasion();
      } finally {
        await tactic(0);
      }
    });
    await step('周榜', rankings);
    await step('秘境', tower);
    const pending = (await tasks()).items.filter(
      (x) => ['weekly', 'daily'].includes(x.kind) && x.state !== 'claimed',
    );
    log(
      '本轮结束 · 宗门待办 ' +
        pending.length +
        '，异常 ' +
        errors +
        ' · 详见记录',
    );
  }

  // Bundled from packages/game-rules/src/sect-organization/core/sweep/SweepGameRules.ts
  const { createSweepBoard, sweepDirectionsForPath } = (() => {
    const SWEEP_RULES_VERSION = 3;
    const SWEEP_GRID_COLUMNS = 7;
    const SWEEP_GRID_ROWS = 5;
    const SWEEP_BLOCKED_COUNT = 9;
    const SWEEP_LEAF_COUNT = 4;
    const SWEEP_MAX_MOVES = SWEEP_GRID_COLUMNS * SWEEP_GRID_ROWS - 1;
    const SWEEP_CANVAS = { width: 1_120, height: 630 };

    const SWEEP_MIN_SOLUTION_MOVES = 14;
    const SWEEP_MIN_SOLUTION_TURNS = 5;
    const SWEEP_MIN_DECISION_POINTS = 3;
    const SWEEP_GENERATION_ATTEMPTS = 128;
    const SWEEP_SOLVER_NODE_LIMIT = 80_000;

    const SWEEP_DIRECTIONS = ['up', 'right', 'down', 'left'];

    const DIRECTION_VECTORS = {
      up: { x: 0, y: -1 },
      right: { x: 1, y: 0 },
      down: { x: 0, y: 1 },
      left: { x: -1, y: 0 },
    };

    function hashSeed(seed) {
      let value = 2166136261;
      for (const char of seed) {
        value ^= char.charCodeAt(0);
        value = Math.imul(value, 16777619);
      }
      return value >>> 0 || 1;
    }

    function randomSequence(seed) {
      let state = hashSeed(seed);
      return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 0x1_0000_0000;
      };
    }

    function cellKey(cell) {
      return `${cell.x}:${cell.y}`;
    }

    function sameCell(left, right) {
      return left.x === right.x && left.y === right.y;
    }

    function inBounds(cell) {
      return (
        cell.x >= 0 &&
        cell.x < SWEEP_GRID_COLUMNS &&
        cell.y >= 0 &&
        cell.y < SWEEP_GRID_ROWS
      );
    }

    function cellIndex(cell) {
      return cell.y * SWEEP_GRID_COLUMNS + cell.x;
    }

    function destination(cell, direction) {
      const vector = DIRECTION_VECTORS[direction];
      return { x: cell.x + vector.x, y: cell.y + vector.y };
    }

    function isBoundaryCell(cell) {
      return (
        cell.x === 0 ||
        cell.y === 0 ||
        cell.x === SWEEP_GRID_COLUMNS - 1 ||
        cell.y === SWEEP_GRID_ROWS - 1
      );
    }

    function manhattan(left, right) {
      return Math.abs(left.x - right.x) + Math.abs(left.y - right.y);
    }

    function shuffled(items, random) {
      const result = [...items];
      for (let index = result.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(random() * (index + 1));
        [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
      }
      return result;
    }

    function allCells() {
      return Array.from(
        { length: SWEEP_GRID_COLUMNS * SWEEP_GRID_ROWS },
        (_, index) => ({
          x: index % SWEEP_GRID_COLUMNS,
          y: Math.floor(index / SWEEP_GRID_COLUMNS),
        }),
      );
    }

    function isPassable(board, cell) {
      return (
        inBounds(cell) && board.cells[cellIndex(cell)]?.kind === 'passable'
      );
    }

    function passableNeighbors(board, cell) {
      return SWEEP_DIRECTIONS.map((direction) => ({
        direction,
        cell: destination(cell, direction),
      })).filter((candidate) => isPassable(board, candidate.cell));
    }

    function leafMaskAt(leaves, cell) {
      const index = leaves.findIndex((leaf) => sameCell(leaf, cell));
      return index < 0 ? 0 : 1 << index;
    }

    function solveSweepBoard(board, random) {
      const targetLeafMask = (1 << board.leaves.length) - 1;
      const visited = Array.from({ length: board.cells.length }, () => false);
      const path = [{ ...board.start }];
      visited[cellIndex(board.start)] = true;
      let visitedNodes = 0;

      const visit = (
        current,
        collectedLeafMask,
        previousDirection,
        turns,
        decisionPoints,
      ) => {
        visitedNodes += 1;
        if (visitedNodes > SWEEP_SOLVER_NODE_LIMIT) return false;

        if (sameCell(current, board.end)) {
          return (
            collectedLeafMask === targetLeafMask &&
            path.length - 1 >= SWEEP_MIN_SOLUTION_MOVES &&
            turns >= SWEEP_MIN_SOLUTION_TURNS &&
            decisionPoints >= SWEEP_MIN_DECISION_POINTS
          );
        }

        const candidates = passableNeighbors(board, current).filter(
          ({ cell }) => !visited[cellIndex(cell)],
        );
        const nextDecisionPoints =
          decisionPoints + (candidates.length >= 2 ? 1 : 0);
        const ranked = candidates
          .map((candidate) => {
            const nextLeafMask =
              collectedLeafMask | leafMaskAt(board.leaves, candidate.cell);
            const reachesEnd = sameCell(candidate.cell, board.end);
            const endAllowed = nextLeafMask === targetLeafMask;
            const nearestLeafDistance = board.leaves.reduce(
              (distance, leaf, index) => {
                if ((nextLeafMask & (1 << index)) !== 0) return distance;
                return Math.min(distance, manhattan(candidate.cell, leaf));
              },
              Number.POSITIVE_INFINITY,
            );
            return {
              ...candidate,
              nextLeafMask,
              score:
                (leafMaskAt(board.leaves, candidate.cell) ? 100 : 0) +
                (reachesEnd && endAllowed ? 60 : 0) -
                (reachesEnd && !endAllowed ? 10_000 : 0) -
                (Number.isFinite(nearestLeafDistance)
                  ? nearestLeafDistance
                  : 0) +
                random(),
            };
          })
          .sort((left, right) => right.score - left.score);

        for (const candidate of ranked) {
          if (
            sameCell(candidate.cell, board.end) &&
            candidate.nextLeafMask !== targetLeafMask
          )
            continue;
          const index = cellIndex(candidate.cell);
          visited[index] = true;
          path.push(candidate.cell);
          const nextTurns =
            previousDirection && previousDirection !== candidate.direction
              ? turns + 1
              : turns;
          if (
            visit(
              candidate.cell,
              candidate.nextLeafMask,
              candidate.direction,
              nextTurns,
              nextDecisionPoints,
            )
          )
            return true;
          path.pop();
          visited[index] = false;
        }
        return false;
      };

      return visit(board.start, 0, undefined, 0, 0)
        ? path.map((cell) => ({ ...cell }))
        : undefined;
    }

    function createCandidateBoard(random) {
      const cells = allCells();
      const boundary = shuffled(cells.filter(isBoundaryCell), random);
      const start = boundary[0];
      const end = boundary.find(
        (cell) => !sameCell(cell, start) && manhattan(cell, start) >= 6,
      );
      if (!end) return undefined;

      const blocked = new Set(
        shuffled(
          cells.filter(
            (cell) => !sameCell(cell, start) && !sameCell(cell, end),
          ),
          random,
        )
          .slice(0, SWEEP_BLOCKED_COUNT)
          .map(cellKey),
      );
      const boardCells = cells.map((cell) => ({
        ...cell,
        kind: blocked.has(cellKey(cell)) ? 'blocked' : 'passable',
      }));
      const leaves = shuffled(
        boardCells.filter(
          (cell) =>
            cell.kind === 'passable' &&
            !sameCell(cell, start) &&
            !sameCell(cell, end),
        ),
        random,
      )
        .slice(0, SWEEP_LEAF_COUNT)
        .map(({ x, y }) => ({ x, y }));
      const partial = {
        columns: SWEEP_GRID_COLUMNS,
        rows: SWEEP_GRID_ROWS,
        cells: boardCells,
        start: { ...start },
        end: { ...end },
        leaves,
      };
      const solution = solveSweepBoard(partial, random);
      return solution ? { ...partial, solution } : undefined;
    }

    function fallbackBoard() {
      const solution = [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
        { x: 2, y: 1 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
        { x: 0, y: 2 },
        { x: 1, y: 2 },
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 3, y: 1 },
        { x: 4, y: 1 },
        { x: 4, y: 0 },
        { x: 5, y: 0 },
        { x: 6, y: 0 },
        { x: 6, y: 1 },
        { x: 6, y: 2 },
        { x: 5, y: 2 },
        { x: 5, y: 3 },
        { x: 6, y: 3 },
        { x: 6, y: 4 },
      ];
      const blocked = new Set([
        '3:0',
        '5:1',
        '0:3',
        '0:4',
        '2:3',
        '4:3',
        '1:4',
        '3:4',
        '5:4',
      ]);
      return {
        columns: SWEEP_GRID_COLUMNS,
        rows: SWEEP_GRID_ROWS,
        cells: allCells().map((cell) => ({
          ...cell,
          kind: blocked.has(cellKey(cell)) ? 'blocked' : 'passable',
        })),
        start: { ...solution[0] },
        end: { ...solution[solution.length - 1] },
        leaves: [solution[4], solution[8], solution[12], solution[17]].map(
          (cell) => ({ ...cell }),
        ),
        solution,
      };
    }

    function availableMoves(state) {
      return passableNeighbors(state.board, state.player)
        .filter(
          ({ cell }) =>
            !state.visited.some((visited) => sameCell(visited, cell)),
        )
        .map(({ direction }) => direction);
    }

    function isSweepDirection(value) {
      return typeof value === 'string' && SWEEP_DIRECTIONS.includes(value);
    }

    function createSweepBoard(seed) {
      const random = randomSequence(seed);
      for (let attempt = 0; attempt < SWEEP_GENERATION_ATTEMPTS; attempt += 1) {
        const board = createCandidateBoard(random);
        if (board) return board;
      }
      return fallbackBoard();
    }

    function createSweepGameState(seed) {
      const board = createSweepBoard(seed);
      return {
        board,
        player: { ...board.start },
        visited: [{ ...board.start }],
        collectedLeaves: [],
        moves: [],
        phase: 'playing',
      };
    }

    function sweepGameProgress(state) {
      return {
        player: { ...state.player },
        visited: state.visited.map((cell) => ({ ...cell })),
        cleared: state.collectedLeaves.length,
        totalLeaves: state.board.leaves.length,
        steps: state.moves.length,
        phase: state.phase,
        ...(state.failureReason ? { failureReason: state.failureReason } : {}),
        completed: state.phase === 'completed',
      };
    }

    function stepSweepGame(state, direction) {
      if (state.phase !== 'playing')
        return { state, moved: false, reason: 'finished' };
      const nextPlayer = destination(state.player, direction);
      if (!isPassable(state.board, nextPlayer))
        return { state, moved: false, reason: 'blocked' };
      if (state.visited.some((cell) => sameCell(cell, nextPlayer)))
        return { state, moved: false, reason: 'visited' };

      const collectedLeaves = state.board.leaves.some((leaf) =>
        sameCell(leaf, nextPlayer),
      )
        ? [...state.collectedLeaves, { ...nextPlayer }]
        : state.collectedLeaves;
      const reachedEnd = sameCell(nextPlayer, state.board.end);
      const collectedAllLeaves =
        collectedLeaves.length === state.board.leaves.length;
      const movedState = {
        ...state,
        player: nextPlayer,
        visited: [...state.visited, nextPlayer],
        collectedLeaves,
        moves: [...state.moves, direction],
        phase: reachedEnd
          ? collectedAllLeaves
            ? 'completed'
            : 'failed'
          : 'playing',
        ...(reachedEnd && !collectedAllLeaves
          ? { failureReason: 'end_too_early' }
          : {}),
      };
      if (
        movedState.phase === 'playing' &&
        availableMoves(movedState).length === 0
      ) {
        movedState.phase = 'failed';
        movedState.failureReason = 'dead_end';
      }
      return { moved: true, state: movedState };
    }

    function simulateSweepMoves(seed, moves) {
      let state = createSweepGameState(seed);
      if (moves.length > SWEEP_MAX_MOVES)
        return { state, success: false, reason: 'too_many_moves' };
      for (const move of moves) {
        if (!isSweepDirection(move))
          return { state, success: false, reason: 'invalid_move' };
        const result = stepSweepGame(state, move);
        if (!result.moved)
          return {
            state,
            success: false,
            reason:
              result.reason === 'visited' ? 'revisited_cell' : 'invalid_move',
          };
        state = result.state;
        if (state.phase === 'failed')
          return {
            state,
            success: false,
            reason: state.failureReason ?? 'dead_end',
          };
      }
      if (state.phase === 'completed') return { state, success: true };
      return {
        state,
        success: false,
        reason:
          state.collectedLeaves.length < state.board.leaves.length
            ? 'leaves_remaining'
            : 'not_at_end',
      };
    }

    function sweepDirectionsForPath(path) {
      const directions = [];
      for (let index = 1; index < path.length; index += 1) {
        const previous = path[index - 1];
        const current = path[index];
        const direction = SWEEP_DIRECTIONS.find((candidate) => {
          const vector = DIRECTION_VECTORS[candidate];
          return (
            current.x - previous.x === vector.x &&
            current.y - previous.y === vector.y
          );
        });
        if (!direction) throw new Error('清扫路径包含非相邻格子');
        directions.push(direction);
      }
      return directions;
    }

    return { createSweepBoard, sweepDirectionsForPath };
  })();

  // Bundled from packages/game-rules/src/sect-organization/core/mining/MiningGameRules.ts
  const { simulateMiningTranscript, miningAimAngleAt, MINING_MAX_CASTS } =
    (() => {
      const MINING_RULES_VERSION = 3;
      const MINING_DURATION_MS = 60_000;
      const MINING_SESSION_TTL_MS = 10 * 60_000;
      const MINING_MAX_CASTS = 24;
      const MINING_ANGLE_MIN_MILLI_DEGREES = -70_000;
      const MINING_ANGLE_MAX_MILLI_DEGREES = 70_000;
      const MINING_AIM_PERIOD_MS = 2_800;
      const MINING_CAST_SPEED = 500;
      const MINING_EMPTY_RETRACT_SPEED = 650;
      const MINING_CANVAS = { width: 1_120, height: 630 };
      const MINING_HOOK_ORIGIN = { x: 560, y: 174 };
      const MINING_EXPLOSION_RADIUS = 145;

      const MINING_FIELD = {
        left: 72,
        right: MINING_CANVAS.width - 72,
        top: 252,
        bottom: MINING_CANVAS.height - 38,
      };

      const MINING_ORE_KINDS = [
        'spirit_crystal',
        'copper_ore',
        'dark_iron',
        'earth_essence',
      ];

      const MINING_SCORE_TIERS = ['D', 'C', 'B', 'A', 'S'];

      const MINING_SIZE_RULES = {
        small: { radius: 0.65, score: 0.5, weight: 0.5 },
        medium: { radius: 1, score: 1, weight: 1 },
        large: { radius: 1.55, score: 2.2, weight: 2.1 },
      };

      const MINING_ORE_SPECS = [
        {
          kind: 'spirit_crystal',
          count: 6,
          radius: 22,
          score: 90,
          weight: 1,
          sizes: ['small', 'medium', 'large', 'small', 'medium', 'large'],
        },
        {
          kind: 'copper_ore',
          count: 5,
          radius: 29,
          score: 150,
          weight: 2,
          sizes: ['small', 'medium', 'large', 'small', 'large'],
        },
        {
          kind: 'dark_iron',
          count: 3,
          radius: 41,
          score: 260,
          weight: 4,
          sizes: ['small', 'medium', 'large'],
        },
        {
          kind: 'earth_essence',
          count: 2,
          radius: 25,
          score: 420,
          weight: 3,
          sizes: ['medium', 'large'],
        },
      ];

      function scaledOreValue(base, multiplier) {
        return Math.round((base * multiplier) / 10) * 10;
      }

      const MINING_MAX_SCORE = MINING_ORE_SPECS.reduce(
        (sum, spec) =>
          sum +
          spec.sizes.reduce(
            (specSum, size) =>
              specSum +
              scaledOreValue(spec.score, MINING_SIZE_RULES[size].score),
            0,
          ),
        0,
      );

      function hashSeed(seed) {
        let value = 2166136261;
        for (const char of seed) {
          value ^= char.charCodeAt(0);
          value = Math.imul(value, 16777619);
        }
        return value >>> 0 || 1;
      }

      function randomSequence(seed) {
        let state = hashSeed(seed);
        return () => {
          state ^= state << 13;
          state ^= state >>> 17;
          state ^= state << 5;
          return (state >>> 0) / 0x1_0000_0000;
        };
      }

      function targetOverlaps(target, placed) {
        return placed.some((candidate) => {
          const dx = candidate.x - target.x;
          const dy = candidate.y - target.y;
          const spacing = candidate.radius + target.radius + 10;
          return dx * dx + dy * dy < spacing * spacing;
        });
      }

      function polarPosition(angleDegrees, distance) {
        const radians = (angleDegrees / 180) * Math.PI;
        return {
          x: MINING_HOOK_ORIGIN.x + Math.sin(radians) * distance,
          y: MINING_HOOK_ORIGIN.y + Math.cos(radians) * distance,
        };
      }

      const FORCED_TARGET_POSITIONS = {
        'spirit_crystal:0': polarPosition(-32, 280),
        'earth_essence:1': polarPosition(-32, 445),
        'explosive_barrel:0': polarPosition(34, 350),
        'copper_ore:0': polarPosition(34, 445),
      };

      const PROTECTED_LANES = [
        { angleMilliDegrees: -32_000, distance: 520 },
        { angleMilliDegrees: 34_000, distance: 500 },
      ];

      function targetInsideField(target) {
        return (
          target.x - target.radius >= MINING_FIELD.left &&
          target.x + target.radius <= MINING_FIELD.right &&
          target.y - target.radius >= MINING_FIELD.top &&
          target.y + target.radius <= MINING_FIELD.bottom
        );
      }

      function rayDirection(angleMilliDegrees) {
        const radians = (angleMilliDegrees / 1_000 / 180) * Math.PI;
        return { x: Math.sin(radians), y: Math.cos(radians) };
      }

      function rayCircleDistance(direction, target) {
        const relativeX = target.x - MINING_HOOK_ORIGIN.x;
        const relativeY = target.y - MINING_HOOK_ORIGIN.y;
        const projection = relativeX * direction.x + relativeY * direction.y;
        if (projection <= 0) return undefined;
        const perpendicularSquared =
          relativeX * relativeX +
          relativeY * relativeY -
          projection * projection;
        const radiusSquared = target.radius * target.radius;
        if (perpendicularSquared > radiusSquared) return undefined;
        return projection - Math.sqrt(radiusSquared - perpendicularSquared);
      }

      function blocksProtectedLane(target) {
        if (FORCED_TARGET_POSITIONS[target.id]) return false;
        return PROTECTED_LANES.some((lane) => {
          const distance = rayCircleDistance(
            rayDirection(lane.angleMilliDegrees),
            target,
          );
          return distance !== undefined && distance <= lane.distance;
        });
      }

      function fallbackPosition(target, placed) {
        for (
          let y = MINING_FIELD.top + target.radius;
          y <= MINING_FIELD.bottom - target.radius;
          y += 8
        ) {
          for (
            let x = MINING_FIELD.left + target.radius;
            x <= MINING_FIELD.right - target.radius;
            x += 8
          ) {
            const candidate = { ...target, x, y };
            if (
              !targetOverlaps(candidate, placed) &&
              !blocksProtectedLane(candidate)
            )
              return { x, y };
          }
        }
        throw new Error(`Unable to place mining target ${target.id}`);
      }

      function createMiningTargets() {
        const ores = MINING_ORE_SPECS.flatMap((spec) =>
          spec.sizes.map((size, index) => {
            const sizeRule = MINING_SIZE_RULES[size];
            return {
              id: `${spec.kind}:${index}`,
              category: 'ore',
              kind: spec.kind,
              size,
              x: 0,
              y: 0,
              radius: Math.round(spec.radius * sizeRule.radius),
              score: scaledOreValue(spec.score, sizeRule.score),
              weight: Math.max(
                0.25,
                Math.round(spec.weight * sizeRule.weight * 100) / 100,
              ),
            };
          }),
        );
        const barrels = Array.from({ length: 2 }, (_, index) => ({
          id: `explosive_barrel:${index}`,
          category: 'hazard',
          kind: 'explosive_barrel',
          x: 0,
          y: 0,
          radius: index === 0 ? 30 : 34,
          score: 0,
          weight: 1,
          blastRadius: MINING_EXPLOSION_RADIUS,
        }));
        return [...ores, ...barrels];
      }

      function createMiningField(seed) {
        const random = randomSequence(seed);
        const targets = createMiningTargets();
        const placed = targets
          .filter((target) => FORCED_TARGET_POSITIONS[target.id])
          .map((target) => ({
            ...target,
            ...FORCED_TARGET_POSITIONS[target.id],
          }));

        for (const target of placed) {
          const precedingTargets = placed.slice(0, placed.indexOf(target));
          if (
            !targetInsideField(target) ||
            targetOverlaps(target, precedingTargets)
          )
            throw new Error(`Invalid forced mining target ${target.id}`);
        }

        for (const target of targets) {
          if (FORCED_TARGET_POSITIONS[target.id]) continue;
          let positioned;
          for (let attempt = 0; attempt < 600; attempt += 1) {
            const candidate = {
              ...target,
              x:
                MINING_FIELD.left +
                target.radius +
                random() *
                  (MINING_FIELD.right - MINING_FIELD.left - target.radius * 2),
              y:
                MINING_FIELD.top +
                target.radius +
                random() *
                  (MINING_FIELD.bottom - MINING_FIELD.top - target.radius * 2),
            };
            if (
              !targetOverlaps(candidate, placed) &&
              !blocksProtectedLane(candidate)
            ) {
              positioned = candidate;
              break;
            }
          }
          placed.push(
            positioned ?? {
              ...target,
              ...fallbackPosition(target, placed),
            },
          );
        }

        const byId = new Map(placed.map((target) => [target.id, target]));
        return targets.map((target) => byId.get(target.id));
      }

      function miningLoadedRetractSpeed(weight) {
        const safeWeight = Math.max(0.25, weight);
        return Math.min(650, Math.max(90, 520 / safeWeight ** 0.85));
      }

      function miningAimAngleAt(atMs) {
        const position =
          ((Math.max(0, atMs) % MINING_AIM_PERIOD_MS) / MINING_AIM_PERIOD_MS) *
          2;
        const progress = position <= 1 ? position : 2 - position;
        return (
          MINING_ANGLE_MIN_MILLI_DEGREES +
          progress *
            (MINING_ANGLE_MAX_MILLI_DEGREES - MINING_ANGLE_MIN_MILLI_DEGREES)
        );
      }

      function miningScoreTier(score, maxScore = MINING_MAX_SCORE) {
        const ratio = maxScore > 0 ? score / maxScore : 0;
        if (ratio < 0.2) return undefined;
        if (ratio < 0.35) return 'D';
        if (ratio < 0.5) return 'C';
        if (ratio < 0.65) return 'B';
        if (ratio < 0.8) return 'A';
        return 'S';
      }

      function summarizeMiningCatches(catches) {
        return MINING_ORE_KINDS.flatMap((kind) => {
          const collected = catches.filter((item) => item.kind === kind);
          return collected.length
            ? [
                {
                  kind,
                  count: collected.length,
                  score: collected.reduce((sum, item) => sum + item.score, 0),
                },
              ]
            : [];
        });
      }

      function hookMaximumDistance(direction) {
        const distances = [
          direction.y > 0
            ? (MINING_CANVAS.height - 16 - MINING_HOOK_ORIGIN.y) / direction.y
            : Number.POSITIVE_INFINITY,
          direction.x > 0
            ? (MINING_CANVAS.width - 16 - MINING_HOOK_ORIGIN.x) / direction.x
            : Number.POSITIVE_INFINITY,
          direction.x < 0
            ? (16 - MINING_HOOK_ORIGIN.x) / direction.x
            : Number.POSITIVE_INFINITY,
        ];
        return Math.min(...distances.filter((distance) => distance > 0));
      }

      function findExplosionVictims(field, barrel, removed) {
        return field.filter((target) => {
          if (target.category !== 'ore' || removed.has(target.id)) return false;
          return (
            Math.hypot(target.x - barrel.x, target.y - barrel.y) <=
            barrel.blastRadius + target.radius
          );
        });
      }

      function simulateMiningTranscript(seed, casts) {
        const field = createMiningField(seed);
        const oreTargets = field.filter((target) => target.category === 'ore');
        const maxScore = oreTargets.reduce((sum, ore) => sum + ore.score, 0);
        if (casts.length > MINING_MAX_CASTS)
          return invalidSimulation(maxScore, 'too_many_casts');

        const collected = new Set();
        const destroyed = new Set();
        const removed = new Set();
        const catches = [];
        let availableAtMs = 0;
        let score = 0;

        for (let castIndex = 0; castIndex < casts.length; castIndex += 1) {
          const cast = casts[castIndex];
          if (
            !Number.isSafeInteger(cast.atMs) ||
            cast.atMs < 0 ||
            cast.atMs >= MINING_DURATION_MS
          )
            return invalidSimulation(maxScore, 'invalid_time', {
              score,
              availableAtMs,
              catches,
              collected,
              destroyed,
              removed,
            });
          if (
            !Number.isSafeInteger(cast.angleMilliDegrees) ||
            cast.angleMilliDegrees < MINING_ANGLE_MIN_MILLI_DEGREES ||
            cast.angleMilliDegrees > MINING_ANGLE_MAX_MILLI_DEGREES ||
            Math.abs(
              cast.angleMilliDegrees - Math.round(miningAimAngleAt(cast.atMs)),
            ) > 2
          )
            return invalidSimulation(maxScore, 'invalid_angle', {
              score,
              availableAtMs,
              catches,
              collected,
              destroyed,
              removed,
            });
          if (cast.atMs < Math.ceil(availableAtMs))
            return invalidSimulation(maxScore, 'hook_busy', {
              score,
              availableAtMs,
              catches,
              collected,
              destroyed,
              removed,
            });

          const direction = rayDirection(cast.angleMilliDegrees);
          const maximumDistance = hookMaximumDistance(direction);
          const hit = field
            .filter((target) => !removed.has(target.id))
            .map((target) => ({
              target,
              distance: rayCircleDistance(direction, target),
            }))
            .filter(
              (candidate) =>
                candidate.distance !== undefined &&
                candidate.distance <= maximumDistance,
            )
            .sort((left, right) => left.distance - right.distance)[0];
          const distance = hit?.distance ?? maximumDistance;
          const castDuration = (distance / MINING_CAST_SPEED) * 1_000;
          const retractSpeed =
            hit?.target.category === 'ore'
              ? miningLoadedRetractSpeed(hit.target.weight)
              : MINING_EMPTY_RETRACT_SPEED;
          availableAtMs =
            cast.atMs + castDuration + (distance / retractSpeed) * 1_000;

          if (!hit) continue;
          const target = hit.target;
          removed.add(target.id);
          const destroyedOreIds =
            target.category === 'hazard'
              ? findExplosionVictims(field, target, removed).map(
                  (ore) => ore.id,
                )
              : [];
          for (const id of destroyedOreIds) {
            destroyed.add(id);
            removed.add(id);
          }
          if (target.category === 'ore') {
            collected.add(target.id);
            score += target.score;
          }
          catches.push({
            castIndex,
            targetId: target.id,
            kind: target.kind,
            score: target.score,
            weight: target.weight,
            radius: target.radius,
            distance: hit.distance,
            returnedAtMs: availableAtMs,
            destroyedOreIds,
          });
        }

        const ratio = score / maxScore;
        const tier = miningScoreTier(score, maxScore);
        const clearedAll = oreTargets.every((ore) => removed.has(ore.id));
        return {
          valid: true,
          score,
          maxScore,
          ratio,
          ...(tier ? { tier } : {}),
          qualified: Boolean(tier),
          collectedOreIds: [...collected],
          destroyedOreIds: [...destroyed],
          removedTargetIds: [...removed],
          catches,
          availableAtMs,
          completedAtMs: clearedAll
            ? availableAtMs
            : Math.max(MINING_DURATION_MS, availableAtMs),
          clearedAll,
        };
      }

      function invalidSimulation(maxScore, reason, partial) {
        const score = partial?.score ?? 0;
        return {
          valid: false,
          score,
          maxScore,
          ratio: score / maxScore,
          qualified: false,
          collectedOreIds: [...(partial?.collected ?? [])],
          destroyedOreIds: [...(partial?.destroyed ?? [])],
          removedTargetIds: [...(partial?.removed ?? [])],
          catches: partial?.catches ?? [],
          availableAtMs: partial?.availableAtMs ?? 0,
          completedAtMs: partial?.availableAtMs ?? 0,
          clearedAll: false,
          reason,
        };
      }

      return { simulateMiningTranscript, miningAimAngleAt, MINING_MAX_CASTS };
    })();
  // Adapted from the supplied 渡劫自动云游 v2.0, with a shared stop control and a single start per click.
  const maps = {
    筑基: [
      ['SAT_TN_01', '太岳山·无名古修士洞府'],
      ['SAT_LX_02', '深海·沉船遗迹'],
      ['SAT_TN_04', '越国·黄枫谷后山禁地'],
      ['SAT_YW_01', '元武国·天星宗旧阵库'],
      ['SAT_LX_04', '魁星岛·六连殿地底回廊'],
      ['SAT_TN_07', '黄枫谷·藏经阁地窖'],
    ],
    金丹: [
      ['SAT_TN_02', '云梦山·崩塌的上古宗门'],
      ['SAT_LX_01', '乱星海·无名荒岛'],
      ['SAT_TN_05', '灵石矿·古传送阵核心井'],
    ],
    化神: [
      ['SAT_ZMG_01', '坠魔谷外围·空间断层带'],
      ['SAT_TN_06', '坠魔谷·古魔祭坛群'],
      ['SAT_ML_02', '慕兰草原·圣禽祭天台'],
      ['SAT_DJ_05', '北夜小极宫·万年玄冰库'],
      ['SAT_DJ_09', '北夜小极宫·玄冰藏经窟'],
    ],
    元婴: [
      ['SAT_DJ_01', '南疆·无名古墓'],
      ['SAT_ML_01', '草原·法士秘密祭坛'],
      ['SAT_LX_03', '天星城·圣山地脉秘窟'],
      ['SAT_LX_05', '虚天殿·内殿星辰阶'],
      ['SAT_DJ_07', '大晋·天机阁旧址'],
      ['SAT_LX_06', '虚天殿·偏殿玉简廊'],
    ],
    炼气: [
      ['SAT_TN_03', '落日森林·废弃药园'],
      ['SAT_LX_07', '魁星岛·礁洞妖影'],
    ],
    合体: [
      ['SAT_DJ_02', '玄黄裂渊·逆鳞祭坛'],
      ['SAT_DJ_10', '玄黄裂渊·碎鳞石林'],
    ],
    大乘: [
      ['SAT_DJ_03', '九幽冥海·沉日神殿'],
      ['SAT_DJ_11', '九幽冥海·黑潮贝场'],
    ],
    渡劫: [
      ['SAT_DJ_04', '飞升台·劫火回廊'],
      ['SAT_DJ_12', '飞升台·残雷碑林'],
      ['SAT_DJ_08', '太虚天关·碎空战场'],
    ],
    炼虚: [
      ['SAT_DJ_06', '昆吾山·镇魔古塔'],
      ['SAT_DJ_13', '昆吾山·灵液暗河'],
    ],
  };
  async function roam(node) {
    const setStatus = (text) => {
      info.textContent = text;
    };
    const api = async (path, opts = {}) => {
      check();
      const data = await req(path.slice(4), opts.body);
      return { data, state: data?.state };
    };
    const ANSWER_BY_QUESTION = {
      source: 'source_true',
      culprit: 'npc_culprit',
      remedy: 'remedy_true',
      where: 'place_true',
      how: 'method_true',
      owner: 'npc_owner',
      order: 'order_true',
      catalyst: 'catalyst_true',
      cause: 'cause_true',
      intent_a: 'intent_a_true',
      intent_b: 'intent_b_true',
      side: 'side_a',
      who: 'npc_culprit',
      heir: 'npc_heir',
    };

    // 每个结案题的支撑关键线索（按优先级）。实际只提交已拥有的线索。
    const EVIDENCE_BY_KIND = {
      anomaly: {
        source: ['clue_source', 'clue_symptom_near', 'clue_symptom_far'],
        culprit: ['clue_seen', 'clue_evidence', 'clue_alibi', 'clue_record'],
        remedy: ['clue_carving', 'clue_lore', 'clue_cache_1'],
      },
      murder: {
        who: [
          'clue_body',
          'clue_hidden',
          'clue_record',
          'clue_alibi',
          'clue_confess',
        ],
        how: ['clue_method', 'clue_body'],
        heir: ['clue_seal', 'clue_token'],
      },
      lost_relic: {
        where: ['clue_legacy', 'clue_place', 'clue_record', 'clue_debunk'],
        how: ['clue_inscription', 'clue_method', 'clue_cache_1'],
        owner: ['clue_mark', 'clue_token', 'clue_cache_2'],
      },
      trial_seal: {
        order: ['clue_frag_1', 'clue_frag_2', 'clue_main'],
        catalyst: ['clue_catalyst', 'clue_relic', 'clue_cache_1'],
        cause: ['clue_record', 'clue_trace', 'clue_misled', 'clue_cache_2'],
      },
      faction_choice: {
        intent_a: [
          'clue_plan_a',
          'clue_trace_a',
          'clue_record_a',
          'clue_cache_1',
          'clue_witness',
        ],
        intent_b: [
          'clue_plan_b',
          'clue_trace_b',
          'clue_record_b',
          'clue_cache_2',
          'clue_witness',
        ],
      },
    };

    // 需要主动搜索（拿取）的物件。
    const OBJECT_PRIORITY = {
      anomaly:
        'obj_symptom_near obj_symptom_far obj_source obj_evidence obj_carving obj_record obj_suspect obj_ward_spot obj_lore obj_cache_1 obj_cache_2'.split(
          ' ',
        ),
      murder:
        'obj_remains obj_method obj_tools obj_record obj_seal obj_hidden obj_suspect obj_keyspot'.split(
          ' ',
        ),
      lost_relic: [
        'obj_legacy',
        'obj_place',
        'obj_seal',
        'obj_mark',
        'obj_record',
        'obj_forged',
        'obj_tools',
        'obj_keyspot',
        'obj_cache_1',
        'obj_cache_2',
      ],
      trial_seal: [
        'obj_seal_main',
        'obj_inscr_1',
        'obj_inscr_2',
        'obj_record',
        'obj_relic',
        'obj_trace',
        'obj_cache_1',
        'obj_cache_2',
      ],
      faction_choice: [
        'obj_plan_a',
        'obj_plan_b',
        'obj_trace_a',
        'obj_trace_b',
        'obj_record_a',
        'obj_record_b',
        'obj_letter',
        'obj_cache_1',
        'obj_cache_2',
      ],
    };

    const REQUIRED_CLUES = {
      anomaly:
        'clue_symptom_near clue_symptom_far clue_source clue_evidence clue_record clue_alibi clue_carving clue_lore'.split(
          ' ',
        ),
      murder:
        'clue_body clue_hidden clue_method clue_record clue_seal clue_token clue_alibi'.split(
          ' ',
        ),
      lost_relic: [
        'clue_legacy',
        'clue_place',
        'clue_record',
        'clue_debunk',
        'clue_inscription',
        'clue_method',
        'clue_mark',
        'clue_token',
      ],
      trial_seal: [
        'clue_m1_h1',
        'clue_m1_h2',
        'clue_m2_h1',
        'clue_m2_h2',
        'clue_frag_1',
        'clue_frag_2',
        'clue_main',
        'clue_catalyst',
        'clue_relic',
        'clue_record',
        'clue_trace',
        'clue_misled',
      ],
      faction_choice: [
        'clue_plan_a',
        'clue_trace_a',
        'clue_record_a',
        'clue_plan_b',
        'clue_trace_b',
        'clue_record_b',
        'clue_letter',
      ],
    };

    // ---------------------------------------------------------------- 基础工具

    function uuid() {
      if (
        typeof crypto !== 'undefined' &&
        typeof crypto.randomUUID === 'function'
      ) {
        return crypto.randomUUID();
      }
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
    }

    function hasClue(view, id) {
      return (view.clues || []).some((c) => c.id === id);
    }
    function hasItem(view, id) {
      return (view.items || []).some((i) => i.id === id);
    }
    function npcInView(view, id) {
      return (view.knownNpcs || []).find((n) => n.id === id) || null;
    }
    function npcHere(view, id) {
      return (view.npcsHere || []).find((n) => n.id === id) || null;
    }
    function currentRoomId(view) {
      return view.location && view.location.id;
    }
    function isVisited(view, roomId) {
      const r = ((view.map && view.map.rooms) || []).find(
        (x) => x.id === roomId,
      );
      return Boolean(r && r.visited);
    }
    function guardRoomIds(view) {
      const out = [];
      for (const r of (view.map && view.map.rooms) || []) {
        const m = /^room_guarded_(\d+)$/.exec(r.id);
        if (m) out.push(Number(m[1]));
      }
      return out;
    }

    function detectKind(view) {
      const ids = new Set((view.questions || []).map((q) => q.id));
      if (ids.has('who') && ids.has('heir')) return 'murder';
      if (ids.has('source') && ids.has('remedy')) return 'anomaly';
      if (ids.has('where') && ids.has('how') && ids.has('owner'))
        return 'lost_relic';
      if (ids.has('order') && ids.has('catalyst') && ids.has('cause'))
        return 'trial_seal';
      if (ids.has('intent_a') && ids.has('intent_b') && ids.has('side'))
        return 'faction_choice';
      return null;
    }

    function unlockHonest(view) {
      const cause = (view.questions || []).find((q) => q.id === 'cause');
      return Boolean(
        cause &&
        cause.options &&
        cause.options.some((o) => o.id === 'cause_misled'),
      );
    }

    function requiredClues(view, kind) {
      const out = (REQUIRED_CLUES[kind] || []).slice();
      for (const idx of guardRoomIds(view)) out.push('clue_cache_' + idx);
      if (kind === 'faction_choice' && npcInView(view, 'npc_bystander')) {
        out.push('clue_witness');
      }
      return out;
    }

    function pickAnswers(view) {
      const answers = {};
      for (const q of view.questions || []) {
        let ans =
          q.id === 'culprit' && hasClue(view, 'clue_seen')
            ? 'npc_local'
            : ANSWER_BY_QUESTION[q.id];
        if (!ans) {
          const opt = (q.options || []).find((o) => /_true$/.test(o.id));
          if (opt) ans = opt.id;
        }
        if (!ans) throw new Error('没有题目 ' + q.id + ' 的答案映射');
        if (
          q.options &&
          q.options.length &&
          !q.options.some((o) => o.id === ans)
        ) {
          throw new Error('题目 ' + q.id + ' 的答案 ' + ans + ' 不在选项内');
        }
        answers[q.id] = ans;
      }
      return answers;
    }

    function buildEvidence(view, kind, answers) {
      const owned = new Set((view.clues || []).map((c) => c.id));
      const out = {};
      const map = EVIDENCE_BY_KIND[kind] || {};
      for (const [qid, list] of Object.entries(map)) {
        if (!answers[qid]) continue;
        const ev = list.filter((id) => owned.has(id)).slice(0, 5);
        if (ev.length) out[qid] = ev;
      }
      return out;
    }

    // ---------------------------------------------------------------- 状态与 API

    async function getState() {
      const json = await api('/api/dungeon/state', { method: 'GET' });
      if (json.state && typeof json.state === 'object') return json.state;
      const maybe = json.data && json.data.state;
      if (maybe && typeof maybe === 'object') return maybe;
      return null;
    }

    function stateFromResponse(json) {
      if (!json || typeof json !== 'object') return null;
      const data = json.data || {};
      const candidate =
        (data.callbackData && data.callbackData.dungeonState) ||
        data.dungeonState ||
        data.state ||
        (data.callbackData && data.callbackData.state) ||
        null;
      if (candidate && typeof candidate === 'object') return candidate;
      if (
        typeof data === 'object' &&
        (data.mysteryView || data.status || data.runId)
      )
        return data;
      if (
        json.state &&
        typeof json.state === 'object' &&
        (json.state.mysteryView || json.state.status)
      )
        return json.state;
      return null;
    }

    function sessionFromResponse(json) {
      if (!json || typeof json !== 'object') return null;
      const data = json.data;
      if (data && typeof data === 'object') {
        if (
          data.sessionId &&
          (data.units ||
            data.round !== undefined ||
            data.revision !== undefined)
        )
          return data;
        if (data.session && data.session.sessionId) return data.session;
        if (data.current && data.current.sessionId) return data.current;
      }
      if (json.session && json.session.sessionId) return json.session;
      return null;
    }

    function isTransient() {
      return false;
    }
    let mem = null;
    function ensureMem(runId) {
      if (!mem || mem.runId !== runId) {
        mem = {
          runId,
          spoken: new Set(),
          brokerLetterTried: false,
          rescanDone: new Set(),
        };
      }
      return mem;
    }

    // ---------------------------------------------------------------- 路径与探索

    function findVisitedNeighbor(view, roomId) {
      const rooms = (view.map && view.map.rooms) || [];
      const visited = new Set(rooms.filter((r) => r.visited).map((r) => r.id));
      for (const edge of (view.map && view.map.edges) || []) {
        const a = edge[0];
        const b = edge[1];
        if (a === roomId && visited.has(b)) return b;
        if (b === roomId && visited.has(a)) return a;
      }
      return null;
    }

    function findVisitedPath(view, target) {
      const from = currentRoomId(view);
      if (!from || !target) return null;
      if (from === target) return [from];
      const rooms = (view.map && view.map.rooms) || [];
      const visited = new Set(rooms.filter((r) => r.visited).map((r) => r.id));
      if (!visited.has(target)) return null;
      const adj = new Map();
      for (const edge of (view.map && view.map.edges) || []) {
        const a = edge[0];
        const b = edge[1];
        if (!a || !b) continue;
        if (!adj.has(a)) adj.set(a, []);
        if (!adj.has(b)) adj.set(b, []);
        adj.get(a).push(b);
        adj.get(b).push(a);
      }
      const queue = [from];
      const prev = new Map([[from, null]]);
      while (queue.length) {
        const cur = queue.shift();
        for (const next of adj.get(cur) || []) {
          if (!visited.has(next) || prev.has(next)) continue;
          prev.set(next, cur);
          if (next === target) {
            const path = [];
            let x = next;
            while (x !== null) {
              path.push(x);
              x = prev.get(x);
            }
            return path.reverse();
          }
          queue.push(next);
        }
      }
      return null;
    }

    function makeGoto(view, target) {
      const path = findVisitedPath(view, target);
      if (!path || path.length < 2) return null;
      const next = path[1];
      return {
        phase: 'goto',
        type: 'move',
        roomId: next,
        targetRoomId: target,
        action: { type: 'move', roomId: next },
      };
    }

    function planExploreOpen(view) {
      const rooms = (view.map && view.map.rooms) || [];
      const targets = [];
      for (const r of rooms) {
        if (r.visited) continue;
        if (r.locked || r.sealed || r.guarded) continue;
        if (/^room_guarded_/.test(r.id)) continue;
        const parent = findVisitedNeighbor(view, r.id);
        if (!parent) continue;
        targets.push({ room: r, parent });
      }
      targets.sort((a, b) => {
        const sa = a.room.id === 'room_sealed' ? 1 : 0;
        const sb = b.room.id === 'room_sealed' ? 1 : 0;
        if (sa !== sb) return sa - sb;
        if (view.anomaly && !view.anomaly.contained) {
          const priority = (id) =>
            id === 'room_side_3' ? 0 : id === 'room_source' ? 1 : 2;
          return priority(a.room.id) - priority(b.room.id);
        }
        const da = a.room.depth || 0;
        const db = b.room.depth || 0;
        if (da !== db) return da - db;
        return String(a.room.id).localeCompare(String(b.room.id));
      });
      for (const t of targets) {
        const here = currentRoomId(view);
        if (here !== t.parent) {
          const g = makeGoto(view, t.parent);
          if (g) return g;
          continue;
        }
        const exit = (view.exits || []).find((e) => e.id === t.room.id);
        if (!exit || exit.locked || exit.guard) continue;
        return {
          phase: 'explore',
          type: 'move',
          roomId: t.room.id,
          action: { type: 'move', roomId: t.room.id },
        };
      }
      return null;
    }

    function planSearch(view, kind) {
      const order = OBJECT_PRIORITY[kind] || [];
      for (const id of order) {
        const obj = (view.objects || []).find((o) => o.id === id);
        if (obj && !obj.searched) {
          return {
            phase: 'search',
            type: 'search',
            objectId: id,
            action: { type: 'search', objectId: id },
          };
        }
      }
      return null;
    }

    // ---------------------------------------------------------------- 人物交谈与出示

    function planNpcApproach(view, npcId) {
      const npc = npcInView(view, npcId);
      if (!npc || npc.status === 'departed') return { kind: 'unavailable' };
      if (!npc.roomId) return { kind: 'unavailable' };
      if (npcHere(view, npcId)) return { kind: 'here', npc };
      const g = makeGoto(view, npc.roomId);
      if (g) return { kind: 'goto', decision: g };
      return { kind: 'unavailable' };
    }

    function planTalk(view, kind) {
      const wanted = [];
      if (
        kind === 'anomaly' &&
        hasClue(view, 'clue_carving') &&
        !hasClue(view, 'clue_lore')
      )
        wanted.push('npc_sage');
      if (kind === 'murder' && !hasClue(view, 'clue_method')) {
        if (hasClue(view, 'clue_token')) wanted.push('npc_heir');
        wanted.push('npc_witness');
      }
      if (kind === 'lost_relic') {
        const keeper = npcInView(view, 'npc_keeper');
        if (
          !hasClue(view, 'clue_method') &&
          hasClue(view, 'clue_inscription') &&
          keeper
        ) {
          wanted.push('npc_keeper');
        }
        if (
          !hasClue(view, 'clue_method') &&
          hasClue(view, 'clue_token') &&
          !hasItem(view, 'item_tool') &&
          !keeper
        ) {
          wanted.push('npc_owner');
        }
      } else if (kind === 'trial_seal') {
        if (
          hasClue(view, 'clue_main') &&
          isVisited(view, 'room_trial_2') &&
          (!hasClue(view, 'clue_catalyst') || !hasClue(view, 'clue_m2_h2'))
        ) {
          wanted.push('npc_warden');
        }
        if (!hasClue(view, 'clue_m1_h2') && isVisited(view, 'room_trial_1')) {
          wanted.push('npc_fallen');
        }
      } else if (kind === 'faction_choice') {
        if (
          npcInView(view, 'npc_bystander') &&
          !hasClue(view, 'clue_witness') &&
          (isVisited(view, 'room_camp_a') || isVisited(view, 'room_camp_b'))
        ) {
          wanted.push('npc_bystander');
        }
      }
      for (const npcId of wanted) {
        if (mem.spoken.has(npcId)) continue;
        const approach = planNpcApproach(view, npcId);
        if (approach.kind === 'goto') return approach.decision;
        if (approach.kind !== 'here') continue;
        return {
          phase: 'talk',
          type: 'talk',
          npcId,
          action: { type: 'talk', npcId },
        };
      }
      return null;
    }

    function makePresentDecision(view, npcId, evidenceId) {
      if (!hasClue(view, evidenceId)) return null;
      const approach = planNpcApproach(view, npcId);
      if (approach.kind === 'goto') return approach.decision;
      if (approach.kind !== 'here') return null;
      return {
        phase: 'present',
        type: 'present',
        npcId,
        evidenceId,
        action: { type: 'present', npcId, evidenceId },
      };
    }

    function planPresents(view, kind) {
      if (kind === 'anomaly' || kind === 'murder') {
        const pairs =
          kind === 'anomaly'
            ? [
                ['npc_scapegoat', 'clue_suspect'],
                ['npc_culprit', 'clue_record'],
              ]
            : [
                ['npc_heir', 'clue_seal'],
                ['npc_suspect', 'clue_suspect'],
                ['npc_culprit', 'clue_record'],
                ['npc_suspect', 'clue_record'],
                ['npc_culprit', 'clue_confess'],
              ];
        for (const [npc, clue] of pairs) {
          if (
            mem.rescanDone.has(npc + clue) ||
            (clue === 'clue_record' &&
              npc === 'npc_suspect' &&
              npcInView(view, 'npc_culprit')?.status === 'exposed')
          )
            continue;
          const next = makePresentDecision(view, npc, clue);
          if (next) return next;
        }
        const [itemId, targetId, room] =
          kind === 'anomaly'
            ? ['item_ward', 'obj_source', 'room_source']
            : ['item_tool', 'obj_method', 'room_crime'];
        if (
          hasItem(view, itemId) &&
          !mem.rescanDone.has(itemId) &&
          isVisited(view, room)
        ) {
          if (currentRoomId(view) !== room) return makeGoto(view, room);
          if (view.objects.some((x) => x.id === targetId))
            return { type: 'use', action: { type: 'use', itemId, targetId } };
        }
      }
      if (kind === 'lost_relic') {
        if (!hasClue(view, 'clue_token') && hasClue(view, 'clue_mark')) {
          const p = makePresentDecision(view, 'npc_owner', 'clue_mark');
          if (p) return p;
        }
        if (!hasClue(view, 'clue_debunk') && hasClue(view, 'clue_forged')) {
          const decoy = npcInView(view, 'npc_decoy');
          if (decoy && decoy.status !== 'departed') {
            const p = makePresentDecision(view, 'npc_decoy', 'clue_forged');
            if (p) return p;
          }
        }
        const rival = npcInView(view, 'npc_rival');
        if (
          rival &&
          rival.status !== 'departed' &&
          rival.status !== 'exposed' &&
          hasClue(view, 'clue_record')
        ) {
          const p = makePresentDecision(view, 'npc_rival', 'clue_record');
          if (p) return p;
        }
      } else if (kind === 'trial_seal') {
        const honest = unlockHonest(view);
        if (!honest) {
          const rival = npcInView(view, 'npc_rival');
          if (
            rival &&
            rival.status !== 'departed' &&
            rival.status !== 'exposed' &&
            hasClue(view, 'clue_record')
          ) {
            const p = makePresentDecision(view, 'npc_rival', 'clue_record');
            if (p) return p;
          }
          if (!hasClue(view, 'clue_misled') && hasClue(view, 'clue_trace')) {
            const p = makePresentDecision(view, 'npc_fallen', 'clue_trace');
            if (p) return p;
          }
        } else if (
          !hasClue(view, 'clue_misled') &&
          hasClue(view, 'clue_record')
        ) {
          const p = makePresentDecision(view, 'npc_fallen', 'clue_record');
          if (p) return p;
        }
      } else if (kind === 'faction_choice') {
        const a = npcInView(view, 'npc_envoy_a');
        if (a && a.status !== 'exposed' && hasClue(view, 'clue_record_a')) {
          const p = makePresentDecision(view, 'npc_envoy_a', 'clue_record_a');
          if (p) return p;
        }
        const b = npcInView(view, 'npc_envoy_b');
        if (b && b.status !== 'exposed' && hasClue(view, 'clue_record_b')) {
          const p = makePresentDecision(view, 'npc_envoy_b', 'clue_record_b');
          if (p) return p;
        }
        const bothExposed = Boolean(
          a && b && a.status === 'exposed' && b.status === 'exposed',
        );
        const broker = npcInView(view, 'npc_broker');
        if (
          bothExposed &&
          broker &&
          broker.status !== 'departed' &&
          broker.status !== 'exposed' &&
          !mem.brokerLetterTried &&
          hasClue(view, 'clue_letter')
        ) {
          const p = makePresentDecision(view, 'npc_broker', 'clue_letter');
          if (p) return p;
        }
      }
      return null;
    }

    // ---------------------------------------------------------------- 机关与守卫

    function parseHintPredicate(hint, parts) {
      const ordinals = ['一', '二', '三'];
      for (let i = 0; i < 3; i++) {
        for (const p of parts) {
          if (hint === p.label + '居第' + ordinals[i]) {
            return (seq) => seq[i] === p.id;
          }
        }
      }
      for (const a of parts) {
        for (const b of parts) {
          if (a.id === b.id) continue;
          if (hint === a.label + '在' + b.label + '之前') {
            return (seq) => {
              const ia = seq.indexOf(a.id);
              const ib = seq.indexOf(b.id);
              return ia >= 0 && ib >= 0 && ia < ib;
            };
          }
        }
      }
      for (const p of parts) {
        if (hint === p.label + '不在其中') {
          return (seq) => !seq.includes(p.id);
        }
      }
      return null;
    }

    function solveMechanism(parts, hints) {
      const partIds = parts.map((p) => p.id);
      const predicates = [];
      for (const hint of hints) {
        if (typeof hint !== 'string') return null;
        const predicate = parseHintPredicate(hint, parts);
        if (!predicate) return null;
        predicates.push(predicate);
      }
      if (!predicates.length) return null;
      for (const a of partIds) {
        for (const b of partIds) {
          if (b === a) continue;
          for (const c of partIds) {
            if (c === a || c === b) continue;
            const seq = [a, b, c];
            if (predicates.every((predicate) => predicate(seq))) return seq;
          }
        }
      }
      return null;
    }

    function planMechanisms(view) {
      const specs = [
        {
          mechId: 'mech_2',
          clueId: 'clue_frag_2',
          roomId: 'room_trial_2',
          hintIds: ['clue_m2_h1', 'clue_m2_h2'],
        },
        {
          mechId: 'mech_1',
          clueId: 'clue_frag_1',
          roomId: 'room_trial_1',
          hintIds: ['clue_m1_h1', 'clue_m1_h2'],
        },
      ];
      for (const spec of specs) {
        if (hasClue(view, spec.clueId)) continue;
        if (!spec.hintIds.every((id) => hasClue(view, id))) continue;
        if (!isVisited(view, spec.roomId)) continue;
        if (currentRoomId(view) !== spec.roomId) {
          const g = makeGoto(view, spec.roomId);
          if (g) return g;
          continue;
        }
        const obj = (view.objects || []).find(
          (o) => o.mechanism && o.mechanism.id === spec.mechId,
        );
        if (!obj) continue;
        const mech = obj.mechanism;
        if (new Set(mech.parts.map((p) => p.label)).size !== mech.parts.length)
          fail('机关部件重名，暂停核对');
        if (mech.solved || mech.locked) continue;
        if (
          !mech.hints ||
          !mech.hints.length ||
          mech.hints.some((h) => typeof h !== 'string')
        )
          continue;
        const sequence = solveMechanism(mech.parts || [], mech.hints);
        if (!sequence)
          throw new Error('机关 ' + spec.mechId + ' 的提示无法解析');
        return {
          phase: 'mechanism',
          type: 'operate',
          mechanismId: spec.mechId,
          action: { type: 'operate', mechanismId: spec.mechId, sequence },
        };
      }
      return null;
    }

    function planLostTool(view) {
      if (hasClue(view, 'clue_method')) return null;
      if (!hasItem(view, 'item_tool')) return null;
      if (!isVisited(view, 'room_hub')) return null;
      if (currentRoomId(view) !== 'room_hub') {
        const g = makeGoto(view, 'room_hub');
        if (g) return g;
        return null;
      }
      const obj = (view.objects || []).find((o) => o.id === 'obj_seal');
      if (!obj) return null;
      return {
        phase: 'tool',
        type: 'use',
        itemId: 'item_tool',
        targetId: 'obj_seal',
        action: { type: 'use', itemId: 'item_tool', targetId: 'obj_seal' },
      };
    }

    function planGuards(view) {
      const rooms = (view.map && view.map.rooms) || [];
      const guardRooms = rooms
        .filter((r) => /^room_guarded_(\d+)$/.test(r.id) && !r.visited)
        .sort((a, b) => {
          const ma = /^room_guarded_(\d+)$/.exec(a.id);
          const mb = /^room_guarded_(\d+)$/.exec(b.id);
          return Number(ma ? ma[1] : 0) - Number(mb ? mb[1] : 0);
        });
      for (const r of guardRooms) {
        const parent = findVisitedNeighbor(view, r.id);
        if (!parent) continue;
        if (currentRoomId(view) !== parent) {
          const g = makeGoto(view, parent);
          if (g) return g;
          continue;
        }
        const exit = (view.exits || []).find((e) => e.id === r.id);
        if (!exit) continue;
        if (exit.locked) continue;
        if (exit.guard) {
          if (!exit.guard.canBypass) continue;
          return {
            phase: 'guard',
            type: 'bypass_guard',
            guardId: exit.guard.id,
            roomId: r.id,
            action: { type: 'bypass_guard', guardId: exit.guard.id },
          };
        }
        return {
          phase: 'guard',
          type: 'move',
          roomId: r.id,
          action: { type: 'move', roomId: r.id },
        };
      }
      return null;
    }

    // ---------------------------------------------------------------- 完成度与补漏

    function completion(view, kind) {
      const missing = [];
      const owned = new Set((view.clues || []).map((c) => c.id));
      for (const id of requiredClues(view, kind)) {
        if (!owned.has(id)) missing.push('缺少线索 ' + id);
      }
      if (kind === 'lost_relic') {
        const rival = npcInView(view, 'npc_rival');
        if (!rival || rival.status !== 'exposed')
          missing.push('尚未揭穿夺宝者');
      } else if (kind === 'trial_seal') {
        const honest = unlockHonest(view);
        const target = npcInView(view, honest ? 'npc_fallen' : 'npc_rival');
        if (!target || target.status !== 'exposed')
          missing.push('尚未完成谎言揭穿分支');
      } else if (kind === 'faction_choice') {
        const a = npcInView(view, 'npc_envoy_a');
        const b = npcInView(view, 'npc_envoy_b');
        const broker = npcInView(view, 'npc_broker');
        if (!a || a.status !== 'exposed') missing.push('尚未揭穿甲方代表');
        if (!b || b.status !== 'exposed') missing.push('尚未揭穿乙方代表');
        if (!(
          mem.brokerLetterTried ||
          (broker && broker.status === 'exposed')
        )) {
          missing.push('尚未处理中间人密信');
        }
      }
      try {
        const answers = pickAnswers(view);
        const evidence = buildEvidence(view, kind, answers);
        for (const q of view.questions || []) {
          if (q.judgement) continue;
          if (!evidence[q.id] || !evidence[q.id].length) {
            missing.push('题目 ' + q.id + ' 缺少支撑线索');
          }
        }
      } catch (e) {
        missing.push(e.message || String(e));
      }
      return { ok: missing.length === 0, missing };
    }

    function planRescan(view, kind) {
      const order = OBJECT_PRIORITY[kind] || [];
      const rooms = ((view.map && view.map.rooms) || []).filter(
        (r) => r.visited && r.objects > r.searched,
      );
      for (const r of rooms) {
        if (mem.rescanDone.has(r.id)) continue;
        if (currentRoomId(view) === r.id) {
          const unsearched = (view.objects || []).filter((o) => !o.searched);
          if (!unsearched.length) {
            mem.rescanDone.add(r.id);
            continue;
          }
          const target = unsearched.find((o) => order.includes(o.id));
          const pick = target || unsearched[0];
          return {
            phase: 'rescan',
            type: 'search',
            objectId: pick.id,
            action: { type: 'search', objectId: pick.id },
          };
        }
        const g = makeGoto(view, r.id);
        if (g) return g;
        mem.rescanDone.add(r.id);
      }
      return null;
    }

    // ---------------------------------------------------------------- 下一动作

    function planNextAction(view, kind) {
      if (
        kind === 'anomaly' &&
        !view.anomaly?.contained &&
        hasItem(view, 'item_ward') &&
        isVisited(view, 'room_source') &&
        currentRoomId(view) !== 'room_source' &&
        !mem.rescanDone.has('item_ward')
      )
        return makeGoto(view, 'room_source');
      if (
        kind === 'anomaly' &&
        !view.anomaly?.contained &&
        currentRoomId(view) === 'room_source' &&
        hasItem(view, 'item_ward') &&
        !mem.rescanDone.has('item_ward')
      )
        return {
          type: 'use',
          action: { type: 'use', itemId: 'item_ward', targetId: 'obj_source' },
        };
      const search = planSearch(view, kind);
      if (search) return search;
      const explore = planExploreOpen(view);
      if (explore) return explore;
      const talk = planTalk(view, kind);
      if (talk) return talk;
      if (kind === 'trial_seal') {
        const mech = planMechanisms(view);
        if (mech) return mech;
      }
      if (kind === 'lost_relic') {
        const tool = planLostTool(view);
        if (tool) return tool;
      }
      const present = planPresents(view, kind);
      if (present) return present;
      const guard = planGuards(view);
      if (guard) return guard;
      return null;
    }

    function rememberAction(action) {
      if (!mem || !action) return;
      if (action.type === 'present')
        mem.rescanDone.add(action.npcId + action.evidenceId);
      if (action.type === 'use') mem.rescanDone.add(action.itemId);
      if (action.type === 'talk') mem.spoken.add(action.npcId);
      if (
        action.type === 'present' &&
        action.npcId === 'npc_broker' &&
        action.evidenceId === 'clue_letter'
      ) {
        mem.brokerLetterTried = true;
      }
    }

    // ---------------------------------------------------------------- 战斗与结算

    function logGains(gains) {
      if (!Array.isArray(gains) || !gains.length) return;
      const text = gains
        .map((g) => {
          if (!g || typeof g !== 'object') return '';
          const label = g.name || g.label || g.type || g.kind || g.id;
          const value =
            g.value != null ? g.value : g.amount != null ? g.amount : g.count;
          return label != null ? label + '=' + value : JSON.stringify(g);
        })
        .filter(Boolean)
        .join('，');
      if (text) log('奖励：' + text);
    }

    function summarizeResult(result) {
      if (!result) return '无结算结果';
      const b = result.breakdown || {};
      return (
        '评级 ' +
        (result.tier || '?') +
        '，' +
        (result.total != null ? result.total : '?') +
        ' 分' +
        '（真相 ' +
        (b.truth != null ? b.truth : '-') +
        ' / 线索 ' +
        (b.coverage != null ? b.coverage : '-') +
        ' / 效率 ' +
        (b.efficiency != null ? b.efficiency : '-') +
        ' / 分支 ' +
        (b.branch != null ? b.branch : '-') +
        ' / 战斗 ' +
        (b.combat != null ? b.combat : '-') +
        '）'
      );
    }

    function reportStateResult(state) {
      const result = state && state.mysteryView && state.mysteryView.result;
      if (result) {
        log('通关结果：' + summarizeResult(result));
        if (typeof result.total === 'number' && result.total < 95) {
          log('注意：本次评分低于 95 分目标。');
        }
      }
    }

    async function finishBattle(state) {
      const battleId = state.activeBattleId;
      if (!battleId) fail('战斗未就绪');
      await fight('/dungeon/battle', battleId, '云游');
      const result = await req('/dungeon/battle/complete', {
        battleId,
        requestId: battleId,
      });
      logGains(result.callbackData?.realGains);
      return result.callbackData?.dungeonState || (await getState());
    }
    async function beginBattleAndFinish(state) {
      const encounter = state.encounter;
      if (!encounter || !encounter.id)
        throw new Error('等待战斗但缺少 encounter.id');
      log('进入战斗：' + (encounter.name || encounter.title || encounter.id));
      let res;
      try {
        res = await api('/api/dungeon/battle/begin', {
          method: 'POST',
          body: { encounterId: encounter.id },
          timeout: 120000,
        });
      } catch (e) {
        if (!isTransient(e)) throw e;
        await sleep(700);
        const s = await getState();
        if (s) return s;
        throw e;
      }
      let next = stateFromResponse(res);
      if (!next) next = await getState();
      if (!next) throw new Error('进入战斗后未读取到状态');
      if (next.status === 'IN_BATTLE') return finishBattle(next);
      if (next.status === 'WAITING_BATTLE') {
        // 极端情况下 begin 未立即切换，重读后再试。
        throw new Error('战斗尚未进入 IN_BATTLE');
      }
      return next;
    }

    // ---------------------------------------------------------------- 主循环

    function actionText(action, view, kind) {
      const roomName = (id) => {
        const r = ((view.map && view.map.rooms) || []).find((x) => x.id === id);
        if (r) return r.name || id;
        const e = (view.exits || []).find((x) => x.id === id);
        return (e && e.name) || id;
      };
      const objectName = (id) => {
        const o = (view.objects || []).find((x) => x.id === id);
        return (o && o.name) || id;
      };
      const npcName = (id) => {
        const n = npcHere(view, id) || npcInView(view, id);
        return (n && n.name) || id;
      };
      const clueName = (id) => {
        const c = (view.clues || []).find((x) => x.id === id);
        return (c && c.name) || id;
      };
      const itemName = (id) => {
        const i = (view.items || []).find((x) => x.id === id);
        return (i && i.name) || id;
      };
      switch (action.type) {
        case 'move':
          return '前往 ' + roomName(action.roomId);
        case 'search':
          return '搜索 ' + objectName(action.objectId);
        case 'talk':
          return '交谈 ' + npcName(action.npcId);
        case 'present':
          return (
            '出示 ' +
            clueName(action.evidenceId) +
            ' → ' +
            npcName(action.npcId)
          );
        case 'use':
          return (
            '使用 ' +
            itemName(action.itemId) +
            ' → ' +
            objectName(action.targetId)
          );
        case 'bypass_guard':
          return '绕过守卫 ' + action.guardId;
        case 'operate':
          return '操作机关 ' + action.mechanismId;
        default:
          return action.type;
      }
    }

    function updateProgress(state) {
      const view = state && state.mysteryView;
      if (!view) return;
      const kind = detectKind(view);
      if (!kind) return;
      const owned = new Set((view.clues || []).map((c) => c.id));
      const req = requiredClues(view, kind);
      const have = req.filter((id) => owned.has(id)).length;
      setStatus(
        (view.templateName || view.title || '探秘') +
          ' · 行动 ' +
          ((view.actionBudget || 0) - (view.actionsLeft || 0)) +
          '/' +
          (view.actionBudget || 0) +
          ' · 关键线索 ' +
          have +
          '/' +
          req.length,
      );
    }

    async function processStateLoop(initialState) {
      let state = initialState;
      let transientRetries = 0;
      let step = 0;
      for (; step < 500; step++) {
        check();
        if (!state) state = await getState();
        if (!state) {
          log('当前没有进行中的秘境');
          setStatus('待机');
          return state;
        }
        if (state.status === 'FINISHED' || state.isFinished) {
          reportStateResult(state);
          setStatus('已完成');
          return state;
        }
        if (state.status === 'WAITING_BATTLE') {
          state = await beginBattleAndFinish(state);
          transientRetries = 0;
          continue;
        }
        if (state.status === 'IN_BATTLE') {
          state = await finishBattle(state);
          transientRetries = 0;
          continue;
        }
        if (state.status === 'RECOVERABLE_ERROR') {
          throw new Error('秘境处于恢复错误状态，请先处理恢复选项');
        }
        if (!state.mysteryView) throw new Error('当前进行中的不是剧本探秘');
        const view = state.mysteryView;
        if (view.result) {
          reportStateResult(state);
          setStatus('已完成');
          return state;
        }
        if (state.status !== 'EXPLORING')
          throw new Error('未知秘境状态：' + state.status);
        const kind = detectKind(view);
        if (!kind) throw new Error('暂不支持该案卷类型');
        ensureMem(state.runId);
        updateProgress(state);
        if (view.actionsLeft <= 0)
          throw new Error('行动力已用完，未能完成高分流程');

        let decision = planNextAction(view, kind);
        try {
          if (!decision) {
            const check = completion(view, kind);
            if (check.ok) {
              const answers = pickAnswers(view);
              const evidence = buildEvidence(view, kind, answers);
              log(
                '提交推理：' +
                  JSON.stringify(answers) +
                  '；证据题 ' +
                  Object.keys(evidence).length +
                  ' 题',
              );
              const res = await api('/api/dungeon/mystery/deduce', {
                method: 'POST',
                body: { runId: state.runId, answers, evidence },
                timeout: 120000,
              });
              state = stateFromResponse(res) || (await getState());
              if (!state) throw new Error('提交推理后未读取到状态');
              transientRetries = 0;
              continue;
            }
            const rescan = planRescan(view, kind);
            if (rescan) {
              log('补查遗漏物件：' + actionText(rescan.action, view, kind));
              const res = await api('/api/dungeon/mystery/act', {
                method: 'POST',
                body: {
                  runId: state.runId,
                  actionId: uuid(),
                  turn: view.turn,
                  action: rescan.action,
                },
              });
              state = stateFromResponse(res) || (await getState());
              if (!state) throw new Error('补查后未读取到状态');
              transientRetries = 0;
              continue;
            }
            throw new Error('无法达到 ≥95 条件：' + check.missing.join('；'));
          }
          if (decision.type === 'blocked')
            throw new Error(decision.reason || '无法继续');
          if (decision.type === 'wait') {
            await sleep(500);
            continue;
          }
          const action = decision.action;
          if (!action || !action.type) throw new Error('内部错误：缺少动作');
          log(actionText(action, view, kind));
          const res = await api('/api/dungeon/mystery/act', {
            method: 'POST',
            body: {
              runId: state.runId,
              actionId: uuid(),
              turn: view.turn,
              action,
            },
          });
          const next = stateFromResponse(res) || (await getState());
          if (!next) throw new Error('动作后未读取到秘境状态');
          rememberAction(action);
          state = next;
          transientRetries = 0;
        } catch (e) {
          if (isTransient(e) && transientRetries < 6) {
            transientRetries++;
            log(
              '请求异常，重新读取状态（' +
                transientRetries +
                '/6）：' +
                e.message,
            );
            await sleep(800);
            try {
              state = await getState();
            } catch {}
            continue;
          }
          throw e;
        }
      }
      throw new Error('步骤过多，已停止');
    }
    let current = await getState();
    if (
      !current ||
      current.status === 'FINISHED' ||
      current.isFinished ||
      current.mysteryView?.result
    ) {
      if (!node) fail('暂无进行中的云游');
      if ((await profile()).resources.currency.data.qi < 50) fail('灵气不足50');
      const response = await api('/api/dungeon/start', {
        body: { mapNodeId: node, mode: 'mystery' },
      });
      current = stateFromResponse(response) || (await getState());
      if (!current) fail('开局待核对，请先续局');
    }
    const end = await processStateLoop(current);
    const result = end?.mysteryView?.result;
    if (result) log(summarizeResult(result));
  }

  const daoPath = '/combat-v6/enlightenment';
  async function daoMenu(box) {
    box.textContent = '清点功法典籍…';
    const view = await req(daoPath);
    const pending = 'manual-enlightenment:v1:' + view.ownerId;
    if (sessionStorage.getItem(pending))
      fail('上次悟道未确认，请前往悟道室核对');
    const items = [];
    for (const location of ['bag', 'storage']) {
      let count = 0;
      for (let page = 0; page < 100; page++) {
        const d = await req(
          '/combat-v6/inventory?kind=material&materialType=gongfa_manual&location=' +
            location +
            '&page=' +
            page,
        );
        items.push(
          ...d.items.filter(
            (i) =>
              i.definitionId === 'material.v1' &&
              i.instanceData?.type === 'gongfa_manual',
          ),
        );
        count += d.items.length;
        if (count >= d.total || !d.items.length) break;
      }
    }
    box.innerHTML =
      '<label>功法典籍 <select aria-label="典籍品级"></select></label>　<label>数量 <select aria-label="使用数量"><option>1</option><option>2</option><option>3</option><option selected>4</option></select></label><div></div><small></small><button>确认悟道</button>';
    const [rank, num] = box.querySelectorAll('select'),
      cost = box.querySelector('div'),
      note = box.querySelector('small'),
      go = box.querySelector('button');
    const realms = [
      '炼气',
      '筑基',
      '金丹',
      '元婴',
      '化神',
      '炼虚',
      '合体',
      '大乘',
      '渡劫',
    ];
    const groups = grade.map((g) =>
      items.filter((i) => i.instanceData.rank === g),
    );
    groups.forEach((group, i) => {
      const total = group.reduce((s, m) => s + m.quantity, 0),
        min = Math.max(0, i - 2);
      const locked = realms.indexOf(view.realm) < min;
      const o = new Option(
        grade[i] + ' · ' + total + '本' + (locked ? ' · 需' + realms[min] : ''),
        String(i),
      );
      o.disabled = locked || !total;
      rank.add(o);
    });
    rank.selectedIndex = groups.findIndex(
      (g, i) =>
        !rank.options[i].disabled && g.reduce((n, m) => n + m.quantity, 0) >= 4,
    );
    if (rank.selectedIndex < 0)
      rank.selectedIndex = [...rank.options].findIndex((o) => !o.disabled);
    function preview() {
      const i = rank.selectedIndex,
        n = Number(num.value);
      go.disabled = true;
      if (i < 0) {
        cost.textContent = '暂无可用典籍';
        return;
      }
      const qi = (i + 1) * n,
        insight = Math.max(
          1,
          Math.ceil(
            Number(
              (
                [1, 2, 3, 5, 8, 12, 20, 32][i] *
                n *
                view.insightMultiplier
              ).toFixed(8),
            ),
          ),
        );
      let left = n;
      const materials = [],
        names = [];
      for (const m of groups[i]) {
        const quantity = Math.min(m.quantity, left);
        materials.push({ id: m.id, revision: m.revision, quantity });
        names.push(m.instanceData.name + '×' + quantity);
        left -= quantity;
        if (!left) break;
      }
      cost.textContent =
        n * 25 + '% 成功 · ' + qi + ' 灵气 · ' + insight + ' 感悟';
      const reason =
        view.blockedReason ||
        (left
          ? '典籍不足'
          : qi > view.qi
            ? '灵气不足'
            : insight > view.insight
              ? '感悟不足'
              : '');
      note.textContent = reason || names.join('、');
      go.disabled = !!reason;
      go.onclick = () =>
        run(async () => {
          if (actor !== view.ownerId || sessionStorage.getItem(pending))
            fail('请重新核对悟道室');
          if (
            !confirm(
              '消耗' +
                grade[i] +
                n +
                '本 · ' +
                cost.textContent +
                '\n' +
                names.join('、') +
                '\n失败也会消耗，继续悟道？',
            )
          )
            return;
          const input = {
            requestId: uid(),
            materials,
            expected: {
              realm: view.realm,
              insightMultiplier: view.insightMultiplier,
              qi,
              insight,
            },
          };
          sessionStorage.setItem(pending, JSON.stringify(input));
          const result = await req(daoPath, input);
          if (result.requestId !== input.requestId) fail('请到悟道室核对结果');
          sessionStorage.removeItem(pending);
          log(
            '悟道 · ' +
              (result.jadeDefinitionId || '未悟得功法') +
              ' · ' +
              cost.textContent,
          );
        });
    }
    rank.onchange = num.onchange = preview;
    preview();
  }
  const css = `
article:not([data-dy-scenery]) #dy-ledger{display:none}

body:has(#dy-cave-steward [data-shop-slot] button:enabled) #daoyou-market-auto{display:none}
#dy-cave-steward [data-shop-slot]{display:flex;flex-wrap:wrap;align-items:center;gap:0 12px;font-size:13px;color:var(--color-ink-secondary)}
#dy-cave-steward [data-shop-slot] button[aria-pressed=true]{color:var(--color-teal)}
.dy-scenery-toggle{position:absolute;right:14px;top:14px;z-index:2;cursor:pointer;color:var(--color-ink);background:color-mix(in srgb,var(--color-paper) 88%,transparent);border:1px solid #97805e66;padding:5px 11px;font-size:13px;letter-spacing:.12em;border-radius:2px}
.dy-scenery-toggle:hover{color:var(--color-crimson)}
article[data-dy-scenery]{
  --jade:color-mix(in srgb,#337869 70%,var(--color-ink));
  --rule:color-mix(in srgb,#987c4c 32%,transparent);
  & > figure{background:radial-gradient(circle at 46% 26%,#fff9de 0 9%,#fff6da77 9.5%,transparent 24%),linear-gradient(165deg,#58878b,#dce5ce 48%,#e2c9a2 83%);width:100%}
  & > figure::before{content:"";position:absolute;inset:0;background:url(/assets/icons/map-sect.webp) 62% 62%/28% auto no-repeat,url(/assets/mystery/scenes/tower_stele.webp) 12% 70%/100% auto no-repeat;mix-blend-mode:multiply;opacity:.76}
  & > figure > img{filter:contrast(1.25) saturate(.6);mix-blend-mode:multiply}
  & > figure figcaption{background:linear-gradient(transparent,var(--color-paper) 98%)}
  & > figure h1{letter-spacing:.2em}
  & > figure + div{gap:18px;padding-top:18px}
  & section:has(> [data-guide="cave.inside"]){order:-2}
  & #dy-cave-steward{order:-1}
  & section > h2{display:flex;align-items:center;gap:10px;color:var(--jade);font-weight:600;font-size:15px;letter-spacing:.22em}
  & section > h2::before{content:"";width:7px;height:7px;transform:rotate(45deg);background:#b38b48;outline:1px solid #b38b4880;outline-offset:2px;margin-left:4px}
  & section > h2::after{content:"";height:1px;flex:1;background:linear-gradient(90deg,var(--rule),transparent)}
  & [data-guide="cave.inside"]{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px}
  & [data-guide="cave.inside"] :is(a,li[aria-label],li[aria-hidden]){
    width:100%;height:100%;min-height:105px;padding:5px 0 3px;gap:0;border:1px solid var(--rule);
    background:radial-gradient(ellipse at 50% 45%,#dab96a20,transparent 66%),linear-gradient(0deg,#65998213,transparent);
    border-radius:48% 48% 3px 3px / 38px 38px 3px 3px
  }
  & [data-guide="cave.inside"] span:first-child{writing-mode:horizontal-tb;flex:none;letter-spacing:.06em;font-size:15px}
  & [data-guide="cave.inside"] a::before{content:"";width:100%;height:58px;background:var(--painting) center/contain no-repeat}
  & [data-guide="cave.inside"] a:is(:hover,:focus-visible){border-color:#b48c45;box-shadow:inset 0 0 18px #e7b65c36}
  & [data-guide="cave.inside"] li:not(:has(a)){justify-content:center;border-style:dashed}
  & a[href="/game/retreat"]{--painting:url(/assets/manuals/cultivator-male-meditation.webp)}
  & a[href="/game/inn"]{--painting:url(/assets/icons/beast-skill-water-attack-totem-v2.webp)}
  & a[href="/game/craft/alchemy"]{--painting:url(/assets/icons/xuanfire-furnace-ink.png)}
  & a[href="/game/craft/refine"]{--painting:url(/assets/icons/earthfire-furnace-ink.png)}
  & a[href="/game/training-room"]{--painting:url(/assets/icons/beast-skill-critical-totem-v2.webp)}
  & a[href="/game/beast-room"]{--painting:url(/assets/icons/beast-qilin.webp)}
  & a[href^="/game/cave/storage"]{--painting:url(/assets/icons/item-mystery-bag-luxurious.webp)}
  & a[href="/game/spirit-field"]{--painting:url(/assets/icons/beast-skill-auspicious-vitality-totem-v2.webp)}
  & a[href="/game/enlightenment"]{--painting:url(/assets/icons/beast-skill-innate-wisdom-totem-v2.webp)}
  & a[href="/game/inscriptions"]{--painting:url(/assets/inscriptions/drawing-board.webp)}
  & #dy-cave-steward .bar{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:4px 10px;font-size:16px}
  & #dy-cave-steward [data-actions]{grid-column:1/-1}
  & #dy-cave-steward [data-brew] > button{width:100%}
  & #dy-cave-steward [data-tower] small{display:block;line-height:1.1}
  & #dy-cave-steward .bar > button,& #dy-cave-steward [data-brew] > button{text-decoration:none;border-bottom:1px solid var(--rule);background:linear-gradient(transparent,#a28a5210);height:100%}
  & [data-guide="cave.out"] a{display:inline-flex;align-items:center;gap:5px}
  & [data-guide="cave.out"] a::before{content:"";width:29px;height:29px;background:var(--place) center/contain no-repeat}
  & a[href="/game/sect"]{--place:url(/assets/icons/map-sect.webp)}
  & a[href*="intent=market"]{--place:url(/assets/icons/map-market.webp)}
  & a[href="/game/auction"]{--place:url(/assets/icons/item-mystery-bag-fine.webp)}
  & a[href="/game/map-v2"]{--place:url(/assets/icons/map-wild.webp)}
  & a[href="/game/dungeon"]{--place:url(/assets/icons/map-dungeon.webp)}
  & a[href="/game/tower"]{--place:url(/assets/icons/map-landmark.webp)}
  & a[href="/game/hunt-team"]{--place:url(/assets/icons/beast-nether-tiger.webp)}
  & #dy-cave-steward .bar > button,& #dy-cave-steward [data-brew] > button{border:1px solid var(--rule);border-radius:4px;background:linear-gradient(165deg,#ae915111,#ae915122);font-weight:600}
  & #dy-cave-steward .bar > [data-all]{background:#286359;color:#fff8dd;border-color:#285448}
  & #dy-cave-steward .bar > button:hover,& #dy-cave-steward [data-brew]>button:hover{box-shadow:inset 0 0 0 1px #b08950}
  & [data-guide="cave.out"]{display:grid;grid-template-columns:repeat(auto-fit,minmax(80px,1fr));gap:5px;margin:0;padding:0;border:none}
  & [data-guide="cave.out"] li,& [data-guide="cave.out"] li>span:last-child{display:contents}
  & [data-guide="cave.out"] li>span:not(:last-child){display:none}
  & [data-guide="cave.out"] li>span:last-child>span{position:relative;white-space:normal;font-size:14px;line-height:1.3}
  & [data-guide="cave.out"] a{width:100%;height:100%;justify-content:center;border:1px solid var(--rule);background:#518b7810;border-radius:4px;text-decoration:none;min-height:38px;gap:3px;font-weight:600}
  & [data-guide="cave.out"] a:hover{border-color:currentColor}
  & [data-guide="cave.out"] a::before{width:22px;height:24px}
  & [data-guide="cave.out"] span:has(> a[href="/game/sect"]){grid-column:span 2;display:flex;align-items:center;gap:3px;background:#518b7810;border:1px solid var(--rule);border-radius:4px}
  & [data-guide="cave.out"] a[href="/game/sect"]{border:0;background:none;width:auto;flex-shrink:0;padding-left:5px}
  & [data-guide="cave.out"] a+span{font-size:12px;margin:0}
  @media(min-width:900px){
    grid-template-columns:minmax(0,42fr) minmax(0,58fr);grid-template-rows:clamp(110px,16vh,165px) auto auto auto;gap:10px 20px;padding:14px 18px;
    & > figure{grid-area:1/1;aspect-ratio:auto;height:100%;border-radius:4px}
    & > figure::before{background-size:22% auto,100% auto}
    & > figure figcaption{padding:16px 12px 2px}
    & > figure h1{font-size:24px}
    & > figure + div{display:contents}
    & > figure + div > section{min-width:0;grid-area:3/1}
    & > figure + div > section:has(> [data-guide="cave.out"]){grid-area:2/1}
    & > figure + div > section:has(> [data-guide="cave.inside"]){grid-area:1/2/3/3}
    & #dy-cave-steward{grid-area:3/2}
    & > figure + div + div{grid-area:4/1/5/-1;border-top:1px solid var(--rule);padding:12px 0 20px}
    & section>h2{margin-bottom:5px}
    & > figure + div > section:first-child:not(:has(ul)) > :is(a,button,p,div){font-size:15px;line-height:1.45;padding:3px 0 3px 14px;min-height:28px;margin:0}
    & > figure + div > section:first-child > :is(a,button,p)>span:first-child{top:13px;left:1px}
    & > figure + div > section:first-child > :is(a,button,p) span{line-height:1.4}
    & #dy-cave-steward [data-menu]:not([data-actions]){top:auto;bottom:calc(100% - 34px);max-height:35vh}
  }
  @media(min-width:900px){
    & > figure + div > section:first-child > [data-guide="home.story"]{display:flex;align-items:center;gap:12px;padding:0}
    & [data-guide="home.story"] > p{margin:0;padding:0;line-height:1.4}
    & [data-guide="home.story-action"]{width:auto;min-height:28px;font-size:15px;line-height:22px;padding:3px 0 3px 14px}
    & [data-guide="home.story-action"] > span:first-child{top:13px;left:1px}
    & > figure + div > section:first-child :is(a,button) .underline{text-decoration:none;font-weight:600;color:var(--jade)}
    & > figure + div > section:first-child :is(a,button):hover .underline{color:var(--color-crimson);text-decoration:underline}
  }
  @media(min-width:900px) and (max-height:740px){
    grid-template-rows:90px auto auto auto;row-gap:6px;padding-top:8px;
    & [data-guide="cave.inside"] :is(a,li[aria-label],li[aria-hidden]){min-height:86px;padding:2px 0}
    & [data-guide="cave.inside"] a::before{height:42px}
    & #dy-cave-steward .bar{grid-template-columns:repeat(4,minmax(0,1fr));font-size:14px}
  }
  @media(max-width:899px){
    & > figure{height:86px}
    & > figure::before{background-size:auto 80%,cover}
    & > figure + div{gap:10px;padding:10px}
    & section>h2{margin-bottom:4px;font-size:13px}
    & [data-guide="cave.inside"]{gap:3px}
    & [data-guide="cave.inside"] :is(a,li[aria-label],li[aria-hidden]){min-height:72px;padding:2px 0}
    & [data-guide="cave.inside"] a::before{height:34px}
    & [data-guide="cave.inside"] span:first-child{font-size:12px;letter-spacing:0}
    & #dy-cave-steward .bar{grid-template-columns:repeat(3,minmax(0,1fr));font-size:13px;gap:4px}
    & #dy-cave-steward [data-ranks]{font-size:12px;gap:2px 8px}
    & section:has(> [data-guide="cave.out"]){order:-1}
  }
  @media(prefers-reduced-motion:no-preference){
    & [data-guide="cave.inside"] a::before{transition:transform .25s ease,filter .25s ease}
    & [data-guide="cave.inside"] a:is(:hover,:focus-visible)::before{transform:translateY(-3px) scale(1.1);filter:drop-shadow(0 4px 4px #a9803c55)}
  }
}

#dy-ledger{min-width:0;padding:0 10px;background:linear-gradient(#a5884710,transparent);border-left:1px solid var(--rule)}
#dy-ledger h2{display:flex;justify-content:space-between;align-items:center;font-size:15px;letter-spacing:.15em;font-weight:600;color:var(--jade);border-bottom:1px solid var(--rule);line-height:27px;margin:4px 0}
#dy-ledger h2 button{font-size:12px;letter-spacing:0;cursor:pointer}
#dy-ledger a{display:flex;justify-content:space-between;align-items:center;font-size:14px;min-height:26px;padding:0 4px;line-height:1.3}
#dy-ledger a:hover{background:#b38b4825;color:var(--color-crimson)}
#dy-ledger b{font-size:13px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--color-ink-secondary)}
#dy-ledger [data-state=done]{color:var(--color-teal)}
#dy-ledger [data-state=todo],#dy-ledger [data-missing]{color:var(--color-crimson)}
#dy-ledger [data-ranks]{display:grid;grid-template-columns:1fr 1fr;gap:4px}
#dy-ledger [data-ranks] a{flex-direction:column;justify-content:center;background:#ad854815;border:1px solid var(--rule);min-height:45px;font-size:13px}
#dy-ledger [data-ranks] b{font-weight:700;color:#a36a21;font-size:16px}
#dy-ledger [data-missing] b{color:inherit}
article[data-dy-scenery] #dy-cave-steward .bar{grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
article[data-dy-scenery] #dy-cave-steward .bar>:is(button,[data-brew]),article[data-dy-scenery] #dy-cave-steward [data-brew]>button{height:42px;line-height:1.2;font-size:15px;width:100%;min-width:0}
@media(min-width:900px){
  main>div:has(> article[data-dy-scenery]){max-width:1240px;padding-inline:clamp(36px,5vw,74px)}
  article[data-dy-scenery]{
    grid-template-columns:minmax(0,41fr) minmax(0,55fr) clamp(178px,17vw,214px);column-gap:14px;padding-inline:12px;
    & #dy-ledger{grid-area:1/3/5/4}
    @media(max-height:720px){& #dy-ledger a{min-height:24px}}
    & [data-guide="cave.out"]{grid-template-columns:repeat(4,minmax(0,1fr))}
    & [data-guide="cave.out"] a::before{width:18px}
    & #dy-cave-steward summary{line-height:1.25;margin:0}
    & #dy-cave-steward [data-shop-slot] button{min-height:26px}
    & > figure + div + div>section[data-dy-rumors] p{order:2}
    & [data-guide="cave.out"] a{font-size:clamp(12px,1vw,14px);white-space:nowrap}
    & > figure + div + div{display:contents}
    & > figure + div + div>section{grid-column:1/-1;margin:0;padding-top:6px;border-top:1px solid var(--rule)}
    & > figure + div + div>section[data-dy-rumors]{grid-area:4/2;align-self:start;display:flex;flex-wrap:wrap;gap:3px 5px;align-items:center;border:0;padding:0}
    & #dy-cave-steward{align-self:start}
    & > figure + div > section:first-child:not(:has([data-guide="cave.inside"])){grid-row:3/5}
    & > figure + div + div>section[data-dy-rumors] :is(h2,p){margin:0;padding:0;min-height:0;font-size:12px;line-height:19px}
    & > figure + div + div>section[data-dy-rumors] a{width:auto;min-height:26px;line-height:22px;padding:1px 5px;border:1px solid var(--rule);font-size:13px}
    & > figure + div + div>section[data-dy-rumors] :is([aria-hidden],a>span>span+span){display:none}
    & > figure + div + div>section[data-dy-rumors] .underline{text-decoration:none}
  }
}
@media(max-width:899px){
  article[data-dy-scenery]{
    display:flex;flex-direction:column;gap:8px;padding:0 8px 24px;
    & > figure{order:-6}
    & > figure + div,& > figure + div + div{display:contents}
    & section:has(> [data-guide="cave.inside"]){order:-5}
    & #dy-cave-steward{order:-4}
    & #dy-cave-steward .bar{grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
    & #dy-cave-steward .bar>:is(button,[data-brew]),& #dy-cave-steward [data-brew]>button{font-size:13px;height:44px;line-height:1.2}
    & #dy-cave-steward [data-menu]:not([data-actions]){top:calc(100% - 44px);max-height:38dvh}
    & #dy-ledger{order:-3;padding:0 5px 5px;border:none}
    & #dy-ledger [data-ranks]{grid-template-columns:repeat(4,minmax(0,1fr))}
    & #dy-ledger :is([data-day],[data-week]){display:grid;grid-template-columns:1fr 1fr;gap:0 6px}
    & #dy-ledger a{min-height:36px;font-size:13px}
    & #dy-ledger h2 button{min-height:34px;padding:0 8px}
    & [data-dy-rumors]{order:-2;display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:0}
    & [data-dy-rumors] a{width:auto;padding:6px;min-height:36px;font-size:14px;line-height:22px;border:1px solid var(--rule)}
    & [data-dy-rumors] :is(a>span>span+span,[aria-hidden]){display:none}
    & [data-dy-rumors] p{order:2;min-height:0;line-height:20px;padding:0;font-size:13px}
    & > figure + div + div>section:not([data-dy-rumors]){order:2}
    & [data-guide="cave.out"]{grid-template-columns:repeat(4,minmax(0,1fr))}
    & [data-guide="cave.out"] a{flex-direction:column;gap:1px;font-size:12px;padding:3px 0}
  }
}
#dy-cave-steward{position:relative;color:var(--color-ink);min-width:0}
#dy-cave-steward [data-ranks]{display:flex;flex-wrap:wrap;gap:.15rem 1.2rem;color:var(--color-ink-secondary);font-size:.9rem;line-height:1.8;margin-top:.25rem}
#dy-cave-steward [data-ranks] span{white-space:nowrap}
#dy-cave-steward [data-missing]{color:var(--color-crimson,#bc3934);font-weight:600}
#dy-cave-steward .bar{display:flex;gap:.3rem 1.25rem;align-items:center;flex-wrap:wrap;font-size:1.125rem;line-height:2rem}
#dy-cave-steward button{cursor:pointer;font:inherit;background:none;color:inherit;min-height:34px;border:0;padding:0;text-decoration:underline;text-underline-offset:5px;text-decoration-color:color-mix(in srgb,currentColor 30%,transparent)}
#dy-cave-steward button:hover,#dy-cave-steward button:focus-visible,#dy-cave-steward [data-all]{color:var(--color-crimson)}
#dy-cave-steward details,#dy-cave-steward small,#dy-cave-steward summary{font-size:.8rem;color:var(--color-ink-secondary);line-height:1.75}
#dy-cave-steward summary{cursor:pointer;overflow-wrap:anywhere;margin-top:.35rem}
#dy-cave-steward ul{max-height:12rem;overflow:auto;overflow-wrap:anywhere}
#dy-cave-steward [data-level]{color:var(--color-teal)}
#dy-cave-steward [data-menu]{position:absolute;top:3.5rem;left:0;right:0;z-index:15;padding:.6rem .85rem;max-height:min(42vh,22rem);overflow:auto;background:var(--color-paper);border:1px solid color-mix(in srgb,currentColor 23%,transparent);box-shadow:0 9px 28px #0002}
#dy-cave-steward [data-menu] button{display:flex;justify-content:space-between;align-items:center;width:100%;gap:.35rem;text-align:left}
#dy-cave-steward [data-actions]{position:static;flex:1 0 100%;order:10;box-sizing:border-box;line-height:1.85;font-size:.95rem}
#dy-cave-steward [data-actions] label,#dy-cave-steward [data-actions] small{display:block}
#dy-cave-steward [data-actions] input[type=number]{width:7em;border-bottom:1px solid currentColor;font:inherit;background:transparent}
#dy-cave-steward [data-species]{display:flex;flex-wrap:wrap;gap:0 1rem;font-size:.875rem}
#dy-cave-steward [data-rare]{color:var(--color-crimson,#bc3934)}
#dy-cave-steward select{background:var(--color-paper);color:inherit;font:inherit;border-bottom:1px solid currentColor}
#dy-cave-steward button:disabled{opacity:.5;cursor:default}
#dy-cave-steward[data-busy="0"] [data-stop],#dy-cave-steward [hidden]{display:none}
#dy-cave-steward[data-busy="1"] .bar button:not([data-stop]){opacity:.45;pointer-events:none}
#dy-cave-steward [data-stop]{color:var(--color-crimson)}
`;
  // 页面内复用丹册；材料仅用于菜单提示，开炉时另读最新库存。
  let catalog,
    catalogUntil = 0;
  async function reveal(warm = false) {
    if (busy) return;
    if (!warm) menu.hidden = false;
    if (menuLoad?.box === menu || Date.now() - menuAt < 60000) return;
    const box = menu,
      ticket = { box },
      stamp = epoch,
      active = () =>
        box === menu &&
        stamp === epoch &&
        box.isConnected &&
        !busy &&
        menuLoad === ticket;
    menuLoad = ticket;
    const status = document.createElement('small');
    status.textContent = '翻阅丹册…';
    box.replaceChildren(status);
    const buttons = new Map();
    function append(rows) {
      for (const f of rows) {
        if (buttons.has(f.id)) continue;
        const b = document.createElement('button'),
          note = document.createElement('small');
        b.textContent =
          f.name.replace(/丹方$/, '') + ' · ' + f.pattern.slotCount + '味';
        b.disabled = true;
        note.textContent = '核对库存…';
        b.append(note);
        b.onclick = () => run(() => brew(f));
        buttons.set(f.id, { b, note });
        box.append(b);
      }
    }
    function rate(rows, stock) {
      for (const f of rows) {
        const { b, note } = buttons.get(f.id),
          option = mixtures(f, stock)[0];
        b.disabled = !option;
        note.textContent = option
          ? '熟练 ' +
            f.mastery.level +
            ' · ' +
            ['试配需确认', '实炉可用', '完美实炉'][option.priority]
          : '暂无可靠整炉';
        if (option)
          b.title = [option.reason, option.ms.map((m) => m.name).join('、')]
            .filter(Boolean)
            .join('\n');
      }
    }
    try {
      let stock;
      if (catalog && Date.now() < catalogUntil) {
        append(catalog);
        stock = await req('/alchemy/materials');
        if (!active()) return;
        rate(catalog, stock);
      } else {
        const rows = await formulas(async (page) => {
          if (!active()) return false;
          append(page);
          if (!stock) stock = await req('/alchemy/materials');
          if (!active()) return false;
          rate(page, stock);
          return true;
        });
        if (!active() || !rows) return;
        catalog = rows;
        catalogUntil = Date.now() + 180000;
      }
      status.textContent = buttons.size
        ? '玄品 · 六味各30份 · 双击只用实炉 · 每次推演1次'
        : '尚未收录丹方';
      menuAt = Date.now();
    } catch (e) {
      if (active()) status.textContent = e.message;
    } finally {
      if (menuLoad === ticket) menuLoad = null;
    }
  }
  // 野外图鉴来自 WILD_REGIONS / BEAST_SPECIES，定位按出生技能估计。
  const habitats = [
      [
        'SAT_TN_08',
        '青溪坡',
        '炼气',
        ['spirit-fox', 'rock-boar', 'wind-wolf', 'mimi'],
      ],
      [
        'WILD_TN_MINE',
        '废矿深处',
        '筑基',
        ['stoneback-bear', 'red-tail-scorpion', 'rock-boar'],
      ],
      [
        'WILD_YW_CROW',
        '地火旁的鸦巢',
        '筑基',
        ['fire-crow', 'red-tail-scorpion'],
      ],
      [
        'WILD_TN_MOONLAKE',
        '月照天池',
        '金丹',
        ['snow-crane', 'dark-shell-turtle', 'moon-marten'],
      ],
      ['WILD_ML_STONESEA', '长风石海', '元婴', ['rock-horn-rhino']],
      [
        'WILD_ZMG_BLACKPOOL',
        '黑水潭',
        '元婴',
        ['ink-jiao', 'dark-shell-turtle', 'three-legged-golden-toad'],
      ],
      [
        'WILD_ZMG_VINES',
        '幽藤密林',
        '元婴',
        ['silverwing-mantis', 'moon-marten'],
      ],
      [
        'WILD_DJ_BANYAN',
        '独木成林',
        '化神',
        ['six-eyed-ape', 'silverwing-mantis'],
      ],
      [
        'WILD_DJ_DARKCAVE',
        '不见天',
        '化神',
        ['ghost-lantern-butterfly', 'nether-tiger'],
      ],
      ['WILD_KW_THUNDER', '雷云崖', '化神', ['thunder-peng']],
      ['WILD_RIFT_WALLS', '悬风石壁', '炼虚', ['mingshe', 'thunder-peng']],
      [
        'WILD_PEARL_BEND',
        '珠露暗湾',
        '炼虚',
        ['shen-clam', 'dark-shell-turtle'],
      ],
      [
        'WILD_RESIN_GROVE',
        '听泉古林',
        '炼虚',
        ['qingluan', 'silverwing-mantis'],
      ],
      ['WILD_BROKEN_UPLAND', '断岩高甸', '炼虚', ['xiezhi', 'rock-horn-rhino']],
      [
        'WILD_MIST_LANTERN_WOOD',
        '雾灯林',
        '合体',
        ['spirit-fox', 'moon-marten', 'qingluan', 'nine-tailed-fox'],
      ],
      [
        'WILD_MOLTEN_TIDE_SHORE',
        '熔潮岸',
        '合体',
        ['fire-crow', 'three-legged-golden-toad', 'nether-tiger', 'huodou'],
      ],
      [
        'WILD_SUNKEN_STAR_REEF',
        '沉星礁',
        '合体',
        ['dark-shell-turtle', 'ink-jiao', 'shen-clam', 'xuangui'],
      ],
      [
        'WILD_BROKEN_ARMS_FOREST',
        '断兵石林',
        '合体',
        ['six-eyed-ape', 'rock-horn-rhino', 'silverwing-mantis', 'zhuyan'],
      ],
      [
        'WILD_CINNABAR_NESTS',
        '丹霞危巢',
        '大乘',
        ['fire-crow', 'thunder-peng', 'snow-crane', 'bifang'],
      ],
      [
        'WILD_JADE_SPRING_GARDEN',
        '玉泉旧苑',
        '大乘',
        ['snow-crane', 'xiezhi', 'qingluan', 'baize'],
      ],
      [
        'WILD_WINDBREAK_CLIFF',
        '折翼崖',
        '大乘',
        ['wind-wolf', 'nether-tiger', 'mingshe', 'qiongqi'],
      ],
      [
        'WILD_BURIED_BONE_TERRACE',
        '埋骨荒台',
        '大乘',
        ['rock-boar', 'stoneback-bear', 'rock-horn-rhino', 'taotie'],
      ],
      [
        'WILD_SKYFALL_CASCADE',
        '垂天水瀑',
        '渡劫',
        ['ink-jiao', 'shen-clam', 'mingshe', 'yinglong'],
      ],
      [
        'WILD_ASHEN_SUN_PEAK',
        '烬日峰',
        '渡劫',
        [
          'fire-crow',
          'three-legged-golden-toad',
          'thunder-peng',
          'golden-crow',
        ],
      ],
      [
        'WILD_RENEWED_GREEN',
        '劫后青原',
        '渡劫',
        ['xiezhi', 'stoneback-bear', 'snow-crane', 'qilin'],
      ],
      [
        'WILD_SILENT_THUNDER_STELES',
        '寂雷碑谷',
        '渡劫',
        ['nether-tiger', 'ghost-lantern-butterfly', 'wind-wolf', 'diting'],
      ],
    ],
    speciesBook = {
      'spirit-fox': ['烛尾狐', 5, false, '单法'],
      'rock-boar': ['钢背猪', 5, false, '肉反'],
      'wind-wolf': ['精灵狼', 5, false, '物连'],
      mimi: ['咪咪', 5, true, '速攻'],
      'fire-crow': ['火鸦', 25, false, '群法'],
      'red-tail-scorpion': ['双尾蝎', 25, false, '毒攻'],
      'stoneback-bear': ['抱月熊', 25, false, '血攻'],
      'snow-crane': ['琉璃鹤', 45, false, '单法'],
      'moon-marten': ['无影貂', 45, false, '隐攻'],
      'dark-shell-turtle': ['蛇颈玄龟', 45, false, '肉盾'],
      'ink-jiao': ['墨蛟', 65, false, '群法'],
      'silverwing-mantis': ['银翅螳螂', 65, false, '物连'],
      'rock-horn-rhino': ['狰', 65, false, '反击'],
      'three-legged-golden-toad': ['三足金蟾', 65, false, '群法'],
      'thunder-peng': ['雷鹏', 85, false, '群法'],
      'six-eyed-ape': ['六目灵猿', 85, false, '感知'],
      'ghost-lantern-butterfly': ['冥灯蝶', 85, false, '鬼魂'],
      'nether-tiger': ['幽冥虎', 85, false, '双修'],
      mingshe: ['鸣蛇', 105, false, '敏攻'],
      'shen-clam': ['蜃蚌', 105, false, '单法'],
      qingluan: ['青鸾', 105, false, '敏法'],
      xiezhi: ['獬豸', 105, false, '肉反'],
      'nine-tailed-fox': ['九尾狐', 125, true, '单法'],
      huodou: ['祸斗', 125, true, '群法'],
      xuangui: ['旋龟', 125, true, '肉反'],
      zhuyan: ['朱厌', 125, true, '物暴'],
      bifang: ['毕方', 145, true, '群法'],
      baize: ['白泽', 145, true, '单法'],
      qiongqi: ['穷奇', 145, true, '物吸'],
      taotie: ['饕餮', 145, true, '血攻'],
      yinglong: ['应龙', 165, true, '群法'],
      'golden-crow': ['金乌', 165, true, '群法'],
      qilin: ['麒麟', 165, true, '法坦'],
      diting: ['谛听', 165, true, '感知'],
    };
  const wildBase = '/combat-v6/wild',
    rosterPath = '/combat-v6/beasts';
  const creature = (x) => speciesBook[x.speciesId.split('.').pop()];
  async function useOne(item) {
    if (item.location === 'storage') {
      await req('/combat-v6/inventory', {
        action: 'transfer',
        id: item.id,
        revision: item.revision,
        location: 'bag',
      });
      const moved = await inventory(
        'bag',
        item.definitionId === 'beast.lure.incense'
          ? 'beast_lure'
          : 'consumable',
      );
      item =
        moved.find((j) => j.id === item.id) ||
        moved.find(
          (j) =>
            j.definitionId === item.definitionId &&
            JSON.stringify(j.instanceData) ===
              JSON.stringify(item.instanceData),
        );
      if (!item) fail('取出后未能确认物品');
    }
    await req('/cultivator/consume', {
      consumableId: item.id,
      revision: item.revision,
      quantity: 1,
    });
    log('已使用 ' + item.name);
  }
  async function lightLure(price) {
    const find = async (where) =>
      (await inventory(where, 'beast_lure')).find(
        (i) => i.definitionId === 'beast.lure.incense',
      );
    let item = (await find('bag')) || (await find('storage'));
    if (!item) {
      if (!Number.isSafeInteger(price) || price < 0) fail('香价未确认');
      await req('/wanderer/incense', {
        requestId: uid(),
        expectedPrice: price,
      });
      log('购香 · ' + price + ' 灵石');
      item = await find('bag');
    }
    if (!item) fail('未找到引妖香，请检查背包');
    await useOne(item);
  }
  async function makeRoom(view, needed = 1) {
    while (true) {
      const { beasts, lineup } = view,
        ids = lineup.carriedBeastIds,
        stored = beasts.length - ids.length;
      if (ids.length < 8 && ids.length + needed <= 10) return view;
      if (stored >= 49) fail('灵兽袋与仓库均接近满员，已停捕');
      const b = [...ids]
        .reverse()
        .filter((i) => i !== lineup.leadBeastId)
        .map((i) => beasts.find((x) => x.id === i))
        .find((x) => x && !x.locked && !x.isLocked);
      if (!b) fail('无可入库的非首发灵兽');
      view = await req(rosterPath + '/place', {
        beastId: b.id,
        expectedRevision: b.revision,
        location: 'warehouse',
      });
      if (
        view.lineup.carriedBeastIds.includes(b.id) ||
        view.lineup.leadBeastId !== lineup.leadBeastId
      )
        fail('灵兽入库待核对');
      log('已入库 · ' + (b.name || b.speciesId));
    }
  }
  async function catchBattle(enc, targets) {
    let s = await req(wildBase + '/sessions', { encounterId: enc.id });
    const url = wildBase + '/sessions/' + encodeURIComponent(s.sessionId);
    const captured = new Set();
    for (let step = 0; step < 110; step++) {
      if (s.nodeId !== enc.nodeId) fail('遭遇地点发生变化');
      if (s.outcome && s.settlement === 'settled') {
        if (s.outcome !== 'victory') fail('战斗未获胜，已停止');
        return;
      }
      for (const { event } of s.events || [])
        if (event.type === 'unitCaptured') captured.add(event.targetId);
      const live = targets.filter(
        (t) =>
          !captured.has(t.unitId) &&
          s.units.some((u) => u.id === t.unitId && u.hp > 0),
      );
      if (!s.outcome && !live.length) {
        if ((await fight(wildBase, s.sessionId, '捕后清场')) !== 'victory')
          fail('清场未获胜');
        return;
      }
      if (s.outcome) {
        s = await req(url);
        continue;
      }
      if (s.pendingCommand) {
        s = await req(url + '/resolve', { expectedRevision: s.revision });
        continue;
      }
      const opts = s.controlledCommandOptions ?? [s.commandOptions],
        player = opts.find((o) =>
          o?.skills.some((a) => a.skillId === 'beast.capture'),
        );
      const skill = player?.skills.find((a) => a.skillId === 'beast.capture');
      const target = live.find((t) =>
        skill?.selectableTargetIds.includes(t.unitId),
      );
      if (
        !target ||
        !skill.canPreselect ||
        !player.canSubmit ||
        skill.executionReasons.includes('capture-capacity') ||
        !(
          s.units.find((u) => u.id === player.unitId)?.mp >=
          10 + creature(target)[1]
        )
      )
        fail('当前无法捕捉，请在野外检查法力、控制或容量');
      const commands = opts.map((o) => ({
        unitId: o.unitId,
        command:
          o === player
            ? {
                type: 'skill',
                skillId: skill.skillId,
                targets: [target.unitId],
              }
            : { type: 'defend' },
      }));
      info.textContent =
        '捕捉 ' + creature(target)[0] + ' · 第 ' + s.round + ' 回合';
      const accepted = await req(
        url + '/commands/' + encodeURIComponent(s.commandOptions.unitId),
        { expectedRevision: s.revision, commands },
        null,
        false,
        'PUT',
      );
      s = await req(url + '/resolve', { expectedRevision: accepted.revision });
    }
    fail('捕捉回合过多，请核对战局');
  }
  async function hunting(node, limit, price) {
    const region = () => req(wildBase + '/regions/' + encodeURIComponent(node));
    let used = 0,
      count = 0,
      view = await req(rosterPath),
      r = await region();
    const ownerLevel = view.ownerLevel;
    if (
      !Number.isInteger(ownerLevel) ||
      !Number.isSafeInteger(limit) ||
      limit < 2
    )
      fail('等级或灵气额度无效');
    if (
      !habitats.some(
        ([id, , realm]) =>
          id === node &&
          realmsList.indexOf(realm) <= Math.floor((ownerLevel - 1) / 20),
      )
    )
      fail('地点尚未解锁');
    if (r.species.some((x) => !creature(x))) fail('图鉴已更新，请核对地点');
    while (true) {
      if (r.settlingBattleId || r.trainingSessionId)
        fail('已有战斗，请先完成结算');
      if (!(Number.isSafeInteger(r.qiCost) && r.qiCost > 0))
        fail('寻觅消耗未知');
      const targets = (r.encounter?.combatants || [])
        .filter((x) => x.isMutant || creature(x)?.[2])
        .sort((a, b) => Number(!!b.isMutant) - Number(!!a.isMutant));
      if (targets.some((x) => !creature(x) || creature(x)[1] > ownerLevel))
        fail('发现超出携带等级的目标，保留本次遭遇');
      if (
        !targets.length &&
        (used + r.qiCost > limit ||
          (await profile()).resources.currency.data.qi < r.qiCost)
      )
        break;
      view = await makeRoom(view, targets.length);
      if (targets.length) {
        const prev = new Set(view.beasts.map((x) => x.id));
        log(
          '发现 ' +
            targets
              .map((t) => (t.isMutant ? '变异' : '稀有') + creature(t)[0])
              .join('、'),
        );
        await catchBattle(r.encounter, targets);
        view = await req(rosterPath);
        const gained = view.beasts.filter((x) => !prev.has(x.id)).length;
        count += gained;
        log('入袋 ' + gained + ' · 累计 ' + count);
        view = await makeRoom(view);
        const old = r.encounter.id;
        r = await region();
        if (r.encounter?.id === old) fail('本场结算尚未同步');
        continue;
      }
      if (!(r.beastLureSearches > 0)) {
        await lightLure(price);
        r = await region();
        if (!(r.beastLureSearches > 0)) fail('未确认香火，停止寻觅');
      }
      const previous = r.encounter?.id;
      await req(wildBase + '/explorations', { nodeId: node, requestId: uid() });
      used += r.qiCost;
      info.textContent =
        '寻觅 · ' + used + '/' + limit + ' 灵气 · 入袋 ' + count;
      r = await region();
      if (!r.encounter || r.encounter.id === previous)
        fail('寻觅待同步，未重复扣费');
    }
    log('寻觅结束 · ' + used + ' 灵气 · 捕获 ' + count + ' 只');
  }
  const realmsList = '炼气 筑基 金丹 元婴 化神 炼虚 合体 大乘 渡劫'.split(' ');
  const supportNames = {
    boost: '闭关',
    focus: '破境',
    xp: '修为',
    mind: '清心',
    guard: '护脉',
    clean: '解毒',
    insight: '感悟',
  };
  function retreatState(p) {
    const { profile, condition, progress, currency } = p.resources,
      c = profile.data.cultivator,
      g = progress.data,
      h = condition.data;
    const rank = realmsList.indexOf(c.realm),
      major = c.realm_stage === '圆满',
      pct = Math.min(100, (g.cultivation_exp / g.exp_cap) * 100);
    if (
      rank < 0 ||
      !['初期', '中期', '后期', '圆满'].includes(c.realm_stage) ||
      !(g.exp_cap > 0) ||
      ![
        pct,
        g.comprehension_insight,
        h.gauges.pillToxicity,
        currency.data.qi,
        c.age,
        c.lifespan,
      ].every(Number.isFinite)
    )
      fail('境界或修为数据不完整');
    const effects = c.pre_heaven_fates.flatMap((f) => f.effects ?? []);
    const buff = (k) =>
      h.statuses.find(
        (s) =>
          s.key === k &&
          (s.usesRemaining ?? 1) > 0 &&
          (s.duration?.kind !== 'time' ||
            Date.parse(s.duration.expiresAt) > Date.now()),
      );
    return {
      c,
      g,
      h,
      rank,
      major,
      pct,
      buff,
      qi: currency.data.qi,
      stones: currency.data.spiritStones,
      poison: h.gauges.pillToxicity,
      goal: rank >= 6 ? 0.75 : 0.8,
      quality: grade[[2, 3, 4, 5, 7, 7, 7, 7, 7][rank]],
      fate: effects.reduce(
        (v, e) => v + (e.effectType === 'breakthrough_bonus' ? e.value : 0),
        0,
      ),
      focus: buff('breakthrough_focus')?.payload?.breakthroughChanceBonus ?? 0,
      insight: g.comprehension_insight,
      trip: [800, 1440, 2560, 4480, 7200, 11200, 16800, 24000, 33600][rank],
    };
  }
  // 对照 breakthroughCalculator，仅在清心、零丹毒条件下预测。
  function clearChance(s, focus = s.focus, insight = s.insight) {
    const { pct, rank, major } = s;
    if (pct < 60 || (s.major && rank === 8)) return 0;
    const base =
      pct >= 100 && insight >= 50
        ? major
          ? 0.51
          : 0.65
        : pct >= 80
          ? major
            ? 0.28
            : 0.48
          : major
            ? 0.12
            : 0.25;
    const mul =
      pct >= 100
        ? 1.25
        : pct >= 90
          ? 1.1
          : pct >= 80
            ? 0.95
            : pct >= 70
              ? 0.8
              : 0.6;
    return Math.min(
      0.95,
      Math.max(
        0.05,
        base * Math.pow(0.85, rank) * mul * (1 + insight / 400) +
          s.fate +
          focus,
      ),
    );
  }
  function pillPower(item, key) {
    const spec = item?.instanceData?.spec;
    if (
      spec?.kind !== 'pill' ||
      spec.consumeRules?.scene !== 'out_of_battle_only' ||
      spec.family === 'longevity' ||
      !Array.isArray(spec.operations)
    )
      return 0;
    const ops = spec.operations,
      st = (k) => ops.find((o) => o.type === 'add_status' && o.status === k),
      gain = (k) =>
        ops.find((o) => o.type === 'gain_progress' && o.target === k)?.value;
    const power = {
      boost: st('cultivation_boost')?.payload?.retreatExpMultiplier - 1,
      focus: st('breakthrough_focus')?.payload?.breakthroughChanceBonus,
      xp: gain('cultivation_exp'),
      insight: gain('comprehension_insight'),
      mind: st('clear_mind')?.usesRemaining,
      guard: st('protect_meridians')?.payload?.failureExpLossReductionPercent,
      clean: -ops.reduce(
        (a, o) =>
          a +
          (o.type === 'change_gauge' && o.gauge === 'pillToxicity'
            ? o.delta
            : 0),
        0,
      ),
    }[key];
    return Number.isFinite(power) && power > 0 ? power : 0;
  }
  async function shopPills(quality, budget) {
    const listings = [];
    for (let page = 1; page <= 100; page++) {
      const r = await req(
        '/auction/listings?' +
          new URLSearchParams({
            itemType: 'consumable',
            itemQuality: quality,
            itemCategory: 'pill',
            sortBy: 'price_asc',
            limit: 100,
            page,
            maxPrice: budget,
          }),
      );
      listings.push(
        ...r.listings.filter(
          (l) =>
            l.sellerId !== actor &&
            l.remainingQuantity > 0 &&
            l.price > 0 &&
            l.price <= budget &&
            l.item?.instanceData?.quality === quality &&
            (!l.targetCultivatorId || l.targetCultivatorId === actor),
        ),
      );
      if (!r.pagination.hasMore) return listings;
    }
    fail('拍卖页数过多，未能完成比价');
  }
  async function claimPurchase(listing) {
    const mails = async () =>
      (await req('/cultivator/mail?page=1&pageSize=20')).mails;
    const before = new Set((await mails()).map((m) => m.id));
    await req('/auction/buy', {
      requestId: uid(),
      listingId: listing.id,
      quantity: 1,
    });
    log('购入 ' + listing.itemName + ' · ' + listing.price + ' 灵石');
    for (let i = 0; i < 3; i++) {
      const found = (await mails()).filter(
        (m) =>
          !before.has(m.id) &&
          !m.isClaimed &&
          m.title === '拍卖行交易成功' &&
          m.content.startsWith('已购入【' + listing.itemName + '】1') &&
          m.attachments?.length === 1 &&
          m.attachments[0].quantity === 1,
      );
      if (found.length > 1) break;
      if (found.length === 1) {
        await req('/cultivator/mail/claim', { mailId: found[0].id });
        return;
      }
    }
    fail('已购买，未能唯一确认新邮件，请核对后再继续');
  }
  async function retreatCommand(body) {
    const raw = await req(
      '/stream/cultivator/retreat',
      { ...body, requestId: uid() },
      null,
      true,
    );
    for (const line of raw.split('\n'))
      if (line.startsWith('data:') && line.slice(5).trim().startsWith('{')) {
        const event = JSON.parse(line.slice(5));
        if (
          event.type === 'result' &&
          event.data?.action === body.action &&
          !event.data.depleted
        )
          return event.data.summary;
      }
    fail('闭关结果待核对，未重试');
  }
  async function cultivate(budget, allowTrip, once, allowQi = false) {
    if (!Number.isSafeInteger(budget) || budget < 0) fail('购丹额度无效');
    let stage,
      bag,
      spent = 0,
      travelled = false;
    const read = async () => {
      const p = await profile(),
        s = retreatState(p),
        now = s.c.realm + s.c.realm_stage;
      if (p.cultivatorId !== actor || (stage && stage !== now))
        fail('角色或境界已变更');
      stage = now;
      return s;
    };
    let s = await read();
    if (s.rank === 8 && s.major) fail('渡劫圆满，已达上限');
    const gate = async () => {
      if (
        s.major &&
        !(await req('/tasks')).some(
          (t) =>
            t.category === 'breakthrough_major' &&
            t.metadata?.fromRealm === s.c.realm &&
            t.metadata.toRealm === realmsList[s.rank + 1] &&
            t.status === 'completed',
        )
      )
        fail('请先完成大境界破境任务');
    };
    const unlockedBag = async () => {
      const list = await inventory('bag'), locks = pins();
      return list.filter(x=>!Number.isInteger(locks[x.id]));
    };
    const carried = await unlockedBag();
    if (carried.length) {
      await req('/combat-v6/inventory', {
        action: 'transfer_many',
        location: 'storage',
        items: carried.map(({ id, revision }) => ({ id, revision })),
      });
      if ((await unlockedBag()).length) fail('未锁定物品尚未存完，已停止闭关');
      log('已将背包 ' + carried.length + ' 堆物品存入仓库');
    }
    const refresh = async () => {
      bag = (await inventory('bag', 'consumable')).concat(
        await inventory('storage', 'consumable'),
      );
    };
    await refresh();
    const preferred = (item) =>
      ['middle', 'high', 'perfect'].includes(
        item.instanceData?.spec?.alchemyMeta?.appearance,
      );
    const market = new Map();
    const quality = (k) =>
      ['boost', 'focus', 'xp'].includes(k) ? s.quality : '玄品';
    const stock = (k) =>
      bag
        .filter(
          (i) => i.instanceData?.quality === quality(k) && pillPower(i, k) > 0,
        )
        .sort((a, b) => pillPower(b, k) - pillPower(a, k));
    log(
      stage +
        ' · ' +
        Object.keys(supportNames)
          .map(
            (k) =>
              supportNames[k] + stock(k).reduce((v, i) => v + i.quantity, 0),
          )
          .join(' / '),
    );
    async function choices(k, accept = () => true, includeShop = false) {
      const local = stock(k)
        .filter((i) => accept(pillPower(i, k)))
        .map((item) => ({ item, power: pillPower(item, k), price: 0 }));
      if (
        (local.length && !includeShop) ||
        spent >= budget ||
        !s.stones ||
        (s.rank === 0 && ['初期', '中期'].includes(s.c.realm_stage))
      )
        return local;
      const q = quality(k);
      if (!market.has(q))
        market.set(q, await shopPills(q, Math.min(budget - spent, s.stones)));
      return local.concat(
        market
          .get(q)
          .filter(
            (l) =>
              l.remainingQuantity > 0 &&
              l.price <= Math.min(budget - spent, s.stones),
          )
          .map((l) => ({
            listing: l,
            item: l.item,
            price: l.price,
            power: pillPower(l.item, k),
            preferred: preferred(l.item),
          }))
          .filter((x) => x.power && accept(x.power))
          .sort(
            (a, b) =>
              Number(b.preferred) - Number(a.preferred) ||
              a.price / a.power - b.price / b.power ||
              a.price - b.price,
          ),
      );
    }
    async function take(k, pick) {
      if (
        k !== 'clean' &&
        s.poison >= 1000 &&
        !pillPower(pick?.item, 'clean')
      ) {
        await cleanse();
        if (k === 'focus' && clearChance(s) >= s.goal) return;
      }
      if (!pick)
        fail('缺少' + quality(k) + supportNames[k] + '丹，未找到可用报价');
      let item = pick.item;
      if (pick.listing) {
        if (!(pick.price <= budget - spent)) fail('达到购丹额度');
        await claimPurchase(pick.listing);
        spent += pick.price;
        pick.listing.remainingQuantity--;
        await refresh();
        item = stock(k).find(
          (i) =>
            i.location === 'bag' &&
            i.name === pick.listing.itemName &&
            pillPower(i, k) === pick.power &&
            preferred(i) === pick.preferred,
        );
        if (!item) fail('购丹已领取，背包未匹配药效，请检查仓库');
      }
      await useOne(item);
      s = await read();
      await refresh();
    }
    function checkQi(cost) {
      if (s.qi >= cost) return;
      if (!allowQi) fail('灵气不足，未勾选自动用符');
      const available = bag.reduce((sum, item) => {
        const scenario = item.instanceData?.spec?.scenario;
        const amount =
          scenario === 'qi_restore_small'
            ? 50
            : scenario === 'qi_restore_medium'
              ? 100
              : 0;
        return sum + amount * item.quantity;
      }, 0);
      if (available < cost - s.qi) fail('小、中聚灵符不足，已保留现有灵气符');
    }
    async function qi(cost) {
      checkQi(cost);
      while (s.qi < cost) {
        const order =
          cost - s.qi > 50
            ? ['qi_restore_medium', 'qi_restore_small']
            : ['qi_restore_small', 'qi_restore_medium'];
        const item = order
          .map((sc) => bag.find((i) => i.instanceData?.spec?.scenario === sc))
          .find(Boolean);
        if (!item) fail('灵气不足，未找到50或100灵气符');
        const prev = s.qi;
        await useOne(item);
        s = await read();
        if (s.qi <= prev) fail('补灵未生效');
        await refresh();
      }
    }
    async function cleanse() {
      while (s.poison > 0) {
        const prev = s.poison;
        await take('clean', (await choices('clean'))[0]);
        if (s.poison >= prev) fail('丹毒未下降');
      }
    }
    async function attempt(focus) {
      await gate();
      const plan = [];
      for (const [key, status] of [
        ['mind', 'clear_mind'],
        ['guard', 'protect_meridians'],
      ]) {
        if (!s.buff(status)) {
          const option = (await choices(key))[0];
          if (!option)
            fail('缺少玄品' + supportNames[key] + '丹，未消耗突破灵气');
          plan.push(option);
        }
      }
      if (focus) plan.push(focus);
      let cost = plan.reduce((v, p) => v + p.price, 0);
      let poison = s.poison;
      for (const p of plan)
        for (const op of p.item.instanceData.spec.operations)
          if (op.gauge === 'pillToxicity')
            poison = Math.max(0, poison + op.delta);
      if (poison > 0) {
        const reserved = new Map();
        for (const p of plan) {
          const id = p.listing?.id ?? p.item.id;
          reserved.set(id, (reserved.get(id) ?? 0) + 1);
        }
        const detox = await choices('clean', () => true, true);
        for (const x of detox) {
          const n = Math.min(
            Math.ceil(poison / x.power),
            Math.max(
              0,
              (x.listing?.remainingQuantity ?? x.item.quantity) -
                (reserved.get(x.listing?.id ?? x.item.id) ?? 0),
            ),
          );
          cost += x.price * n;
          poison -= x.power * n;
          if (poison <= 0) break;
        }
        if (poison > 0) fail('玄品解毒丹不足，未冲关');
      }
      if (cost > Math.min(budget - spent, s.stones))
        fail('辅助丹与破境丹合计超过可用灵石');
      checkQi(20);
      const expected = clearChance(s, focus?.power ?? s.focus);
      if (!(expected >= s.goal)) fail('预计成功率不足，未冲关');
      check();
      if (
        !window.confirm(
          [
            s.c.name + ' · ' + stage + ' · 确认突破一次？',
            '修为 ' +
              s.pct.toFixed(2) +
              '% · 清心解毒后预计成功率 ' +
              (expected * 100).toFixed(2) +
              '%',
            '消耗 20 灵气' +
              (s.qi < 20 ? '（将先使用聚灵符）' : '') +
              ' · 本次备丹最多 ' +
              cost.toLocaleString() +
              ' 灵石',
            '确认后备丹并尝试一次，失败会损失修为。取消将停在当前境界。',
          ].join('\n'),
        )
      )
        return log('已取消突破，未执行本次冲关准备');
      s = await read();
      await refresh();
      budget = Math.min(budget, spent + cost);
      await qi(20);
      for (const [key, status] of [
        ['mind', 'clear_mind'],
        ['guard', 'protect_meridians'],
      ]) {
        if (!s.buff(status)) await take(key, (await choices(key))[0]);
        if (!s.buff(status)) fail('辅助丹未生效');
      }
      if (focus && clearChance(s) < s.goal && focus.power > s.focus) {
        const current = stock('focus').find(
          (i) => pillPower(i, 'focus') >= focus.power,
        );
        await take('focus', current ? { item: current } : focus);
      }
      await cleanse();
      await gate();
      s = await read();
      const chance = clearChance(s);
      if (
        s.poison !== 0 ||
        s.qi < 20 ||
        !s.buff('clear_mind') ||
        !s.buff('protect_meridians') ||
        !(chance >= expected)
      )
        fail('突破条件发生变化，已保留灵气');
      log('丹毒 0 · 预计 ' + (100 * chance).toFixed(2) + '% · 冲关一次');
      const out = await retreatCommand({ action: 'breakthrough' });
      const after = retreatState(await profile());
      log(
        (out.success ? '突破成功' : '突破未成') +
          ' · ' +
          after.c.realm +
          after.c.realm_stage +
          ' · 购丹 ' +
          spent +
          ' 灵石',
      );
    }
    for (let round = 0; round < 60; round++) {
      check();
      log(
        stage +
          ' · 修为 ' +
          s.pct.toFixed(2) +
          '% · 感悟 ' +
          s.insight +
          ' · 丹毒 ' +
          s.poison,
      );
      if (once && s.pct >= 100) return log('修为已满，单次模式不突破');
      if (!once && s.pct > 70) {
        if (clearChance(s) >= s.goal) return attempt();
        const viable = (v) => v > s.focus && clearChance(s, v) >= s.goal;
        const pick = (await choices('focus', viable))[0];
        if (pick) return attempt(pick);
        if (s.pct < 100 && s.insight < 200) {
          const insight = stock('insight').find((i) => {
            const raised = Math.min(200, s.insight + pillPower(i, 'insight'));
            return (
              clearChance(s, s.focus, raised) >= s.goal ||
              stock('focus').some(
                (t) => clearChance(s, pillPower(t, 'focus'), raised) >= s.goal,
              )
            );
          });
          if (insight) {
            await gate();
            const prev = s.insight;
            await take('insight', { item: insight });
            if (s.insight <= prev) fail('感悟未增加');
            continue;
          }
        }
        if (s.pct >= 100) {
          const candidates = await choices(
            'focus',
            (v) => v > s.focus && clearChance(s, v, 200) >= s.goal,
          );
          if (
            s.insight >= 200 ||
            (!candidates.length && clearChance(s, s.focus, 200) < s.goal)
          )
            fail('满修为仍无法达标，请补充更强破境丹或调整购丹额度');
          await gate();
          const prev = s.insight;
          await take('insight', (await choices('insight'))[0]);
          if (s.insight <= prev) fail('感悟未增加');
          continue;
        }
      }
      if (s.pct <= 70) {
        const xp = (await choices('xp'))[0];
        if (xp) {
          const before = s.g.cultivation_exp;
          await take('xp', xp);
          if (s.g.cultivation_exp <= before) fail('修为未增加');
          if (s.pct > 70) continue;
        }
      }
      const gap = s.g.exp_cap - s.g.cultivation_exp,
        before = s.g.cultivation_exp;
      if (
        s.pct > 70 &&
        gap <= s.trip &&
        !travelled &&
        !once &&
        allowTrip &&
        maps[s.c.realm]?.length
      ) {
        travelled = true;
        await qi(50);
        await roam(maps[s.c.realm][0][0]);
        s = await read();
        await refresh();
      } else {
        const years = 200;
        const cost = 80;
        if (s.c.lifespan - s.c.age <= years)
          fail('剩余寿元须超过200年，未服闭关丹');
        checkQi(cost);
        const active = s.buff('cultivation_boost'),
          boost = active ? null : (await choices('boost'))[0];
        if (!active && !boost) fail('无本境最高品级闭关丹，停止闭关');
        if (active && !(active.payload?.retreatExpMultiplier > 1))
          fail('闭关倍率未知');
        await qi(cost);
        if (boost) await take('boost', boost);
        if (!s.buff('cultivation_boost')) fail('闭关丹未生效');
        if (s.qi < cost || s.c.lifespan - s.c.age <= years)
          fail('灵气或寿元不足，已暂停200年闭关');
        log('闭关 200 年 · 80 灵气');
        await retreatCommand({ action: 'cultivate', years });
        s = await read();
        if (once && s.g.cultivation_exp > before)
          return log(
            '已闭关200年 · 修为 ' +
              s.pct.toFixed(2) +
              '% · 购丹 ' +
              spent +
              ' 灵石',
          );
      }
      if (s.g.cultivation_exp <= before) fail('修为未增长，请检查结算');
    }
    fail('已达到本轮操作上限');
  }
  function wireAssistant($) {
    const box = $('[data-actions]');
    let serial = 0;
    async function open(mode) {
      if (busy) return;
      const turn = ++serial,
        close = box.dataset.mode === mode && !box.hidden;
      root.querySelectorAll('[data-menu]').forEach((el) => (el.hidden = true));
      if (close) return;
      stop = false;
      box.dataset.mode = mode;
      box.hidden = false;
      box.textContent = '核对角色…';
      try {
        const p = await profile(),
          s = retreatState(p);
        if (turn !== serial || box.hidden) return;
        const start = (job) =>
          run(() => {
            if (actor !== p.cultivatorId) fail('角色已切换');
            return job();
          });
        if (mode === 'retreat') {
          box.innerHTML =
            '<div></div><label>购丹上限 <input type="number" min="0" step="1" value="1000000"> 灵石</label><label><input type="checkbox" data-trip checked> 一次云游可补满时优先云游</label><label><input type="checkbox" data-auto-qi> 灵气不足时自动用符（仅50／100）</label><label><input type="checkbox" data-once> 仅闭关一次（不云游、不突破）</label><small>开始时背包全部入仓，购丹优先中品及以上。每次闭关200年消耗80灵气，云游50，突破20 · 突破前需确认，零丹毒冲关一次 · 失败会损失修为</small><button>开始闭关</button>';
          box.firstChild.textContent =
            s.c.name +
            ' · ' +
            s.c.realm +
            s.c.realm_stage +
            ' · 修为 ' +
            s.pct.toFixed(1) +
            '% · ' +
            s.quality +
            ' · 突破 ≥ ' +
            Math.round(s.goal * 100) +
            '%';
          box.querySelector('button').onclick = () => {
            const cap = box.querySelector('input').valueAsNumber,
              trip = box.querySelector('[data-trip]').checked,
              once = box.querySelector('[data-once]').checked,
              allowQi = box.querySelector('[data-auto-qi]').checked;
            start(() => cultivate(cap, trip, once, allowQi));
          };
        } else {
          const price = (await req('/wanderer')).incensePrice;
          if (turn !== serial || box.hidden) return;
          box.innerHTML =
            '<label>地点 <select></select></label><div data-species></div><label>灵气上限 <input type="number" min="2" step="2" value="50"></label><small></small><button>开始抓宠</button>';
          const select = box.querySelector('select'),
            list = box.querySelector('[data-species]'),
            input = box.querySelector('input');
          for (const [node, title, realm] of habitats) {
            const opt = new Option(realm + ' · ' + title, node);
            opt.disabled = realmsList.indexOf(realm) > s.rank;
            select.add(opt);
          }
          select.value =
            [...select.options].filter((o) => !o.disabled).at(-1)?.value || '';
          select.onchange = () => {
            list.replaceChildren();
            for (const key of habitats.find(
              (row) => row[0] === select.value,
            )[3]) {
              const [name, lv, rare, role] = speciesBook[key],
                el = document.createElement('span');
              el.textContent =
                (rare ? '稀有 · ' : '') + name + ' ' + lv + '级 · ' + role;
              if (rare) el.dataset.rare = '';
              list.append(el);
            }
          };
          select.onchange();
          input.oninput = () =>
            (box.querySelector('small').textContent =
              '最多 ' +
              (Math.floor(input.valueAsNumber / 2) || 0) +
              ' 次 · 稀有及变异 · 自动补香 ' +
              price +
              ' 灵石/支 · 满8只移入仓库');
          input.oninput();
          box.querySelector('button').onclick = () => {
            const node = select.value,
              limit = input.valueAsNumber;
            if (!node || !input.checkValidity()) return input.reportValidity();
            start(() => hunting(node, limit, price));
          };
        }
      } catch (e) {
        if (turn === serial) box.textContent = e.message;
      }
    }
    $('[data-retreat]').onclick = () => open('retreat');
    $('[data-hunt]').onclick = () => open('hunt');
    root.addEventListener(
      'click',
      (e) => {
        if (!e.target.closest('[data-actions],[data-retreat],[data-hunt]'))
          box.hidden = true;
      },
      true,
    );
  }

  // Keep the native links, guide targets and live status labels intact.
  function mountLedger(host) {
    const panel = document.createElement('aside');
    panel.id = 'dy-ledger';
    panel.innerHTML = '<h2>本周榜单<button type="button">刷新</button></h2><div data-ranks></div><h2>日常</h2><div data-day></div><h2>周常</h2><div data-week></div>';
    host.querySelector('#dy-ledger')?.remove();
    host.append(panel);
    const ranks = root.querySelector('[data-ranks]');
    panel.querySelector('[data-ranks]').replaceWith(ranks);
    const rows = {};
    for (const [key, label, url, weekly] of [
      ['hunts','讨伐奖励','hunt-team'],
      ['daily','宗门日常','sect/affairs'],
      ['donate','宗门捐赠','sect/industries'],
      ['mine','宗门采矿','sect/spirit-vein'],
      ['divine','每日占卜','divination'],
      ['field','灵田','spirit-field'],
      ['exp','闭关修为','retreat'],
      ['tower','蜃楼秘境','tower',true],
      ['weekly','宗门周常','sect/affairs',true],
      ['stipend','宗门周俸','sect/hall',true],
    ]) {
      const a = document.createElement('a');
      a.href = '/game/' + url;
      a.textContent = label;
      const value = document.createElement('b');
      value.textContent = '待核对';
      a.append(value);
      panel.querySelector(weekly ? '[data-week]' : '[data-day]').append(a);
      rows[key] = value;
    }
    const set = (key, value, done) => {
      rows[key].textContent = value;
      rows[key].dataset.state = done == null ? '' : done ? 'done' : 'todo';
    };
    const count = (k,n,total) => set(k,n+'/'+total,n>=total);
    const flag = (k,v) => { if (typeof v === 'boolean') count(k,Number(v),1); };
    const refresh = panel.querySelector('button');
    const current = () => panel.isConnected && home() && !busy && !stop;
    async function update() {
      if (refresh.disabled || busy || !panel.isConnected || !home()) return;
      stop = false;
      refresh.disabled = true;
      refresh.textContent = '核对中';
      for (const k in rows) set(k,'待核对');
      try {
        const reads = [
          async () => {
            const v = await req('/tower/state');
            if (current() && (v.state || Array.isArray(v.rewards))) count('tower',showTower(v),20);
          },
          async () => {
            const {items} = await tasks();
            for (const kind of ['daily','weekly']) {
              const list = items.filter(x=>x.kind===kind);
              const pending = list.filter(x=>x.state==='claimable');
              if (list.length) count(kind,list.filter(x=>x.state==='claimed').length,list.length);
              rows[kind].parentElement.title = pending.length ? pending.length+' 项待领奖' : '已领奖 / 总数';
              if (pending.length) rows[kind].textContent += ' 待领';
            }
            const mine = items.find(x=>x.definitionId==='spirit_mining');
            if (mine) flag('mine',mine.state==='claimed');
            else set('mine','未列出');
          },
          async () => flag('donate',(await req(sect+'construction-member')).constructedToday),
          async () => {
            const d = await req('/divination');
            if (d.today) flag('divine',d.record?.dayKey===d.today && !!d.record.rewardGranted);
          },
          async () => flag('stipend',(await req(sect+'stipend')).claimed),
          async () => {
            const d = await req('/spirit-field');
            const mature = d.plots.filter(x=>x.plant?.canMature && ['仙品','神品'].includes(x.plant.quality)).length;
            const actions = [d.pendingQuantity && '收'+d.pendingQuantity,mature && '蜕'+mature].filter(Boolean);
            set('field',actions.join(' · ') || '已清',!actions.length);
          },
          async () => {
            const g = (await profile()).resources.progress.data;
            const pct = 100*g.cultivation_exp/g.exp_cap;
            if (Number.isFinite(pct)) set('exp',Math.min(100,pct).toFixed(1)+'%',pct>=70);
          },
          async () => rankings(false),
          async () => {
            const {events} = await req('/hunts');
            let n = 0;
            for (const e of events) {
              if (!current()) return;
              const {claimed} = await req('/hunts/'+e.id);
              if (typeof claimed !== 'boolean') return;
              if (claimed) n++;
            }
            if (events.length) count('hunts',n,events.length);
          },
        ];
        for (const read of reads) {
          if (!current()) break;
          try { await read(); } catch (e) { console.warn('[洞府] 进度读取',e.message); }
        }
      } finally {
        refresh.disabled = false;
        refresh.textContent = '刷新';
      }
    }
    refresh.onclick = update;
    return update;
  }
  window.addEventListener('dy:market-status', syncMarket);
  function syncMarket() {
    if (!root?.isConnected || !home()) return;
    const slot = root.querySelector('[data-shop-slot]');
    if (!slot) return;
    const panel = document.querySelector('#daoyou-market-auto');
    const checkbox = panel?.querySelector('[data-toggle]');
    const button = slot.querySelector('button');
    const {dyMarketVersion, dyMarketConnection} = document.documentElement.dataset;
    const loading = dyMarketConnection === '正在读取角色';
    button.disabled = !checkbox && (!dyMarketVersion || loading);
    button.setAttribute('aria-pressed', String(!!checkbox?.checked));
    const title = checkbox ? '坊市自动购买 · ' + (checkbox.checked ? '开' : '关')
      : !dyMarketVersion ? '坊市模块未加载' : loading ? '坊市连接中' : '重连坊市';
    if (button.textContent !== title) button.textContent = title;
    const waiting = [...document.querySelectorAll('dialog[open], [role="dialog"]')].some(dialog =>
      dialog.getClientRects().length && /^(辨符|在线验证)$/.test(dialog.querySelector('h1,h2,h3,[role=heading]')?.textContent.trim()));
    const text = waiting ? '等待手动辨符' : panel?.querySelector('[data-status]')?.textContent
      || dyMarketConnection || (dyMarketVersion ? '' : '请更新洞府整合版');
    const status = slot.querySelector('span');
    if (status.textContent !== text) status.textContent = text;
    status.toggleAttribute('data-missing', waiting || /未确认|异常|失败/.test(text));
  }

  function mountScenery(host) {
    const article = host.closest('article');
    const figure = article?.querySelector(':scope > figure');
    if (!figure || !host.querySelector('[data-guide="cave.inside"]')) return;
    const key = 'dy.cave.scenery';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'dy-scenery-toggle';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', '洞府画境');
    function paint(on) {
      article.toggleAttribute('data-dy-scenery', on);
      toggle.setAttribute('aria-checked', String(on));
      toggle.textContent = on ? '恢复原貌' : '开启画境';
    }
    toggle.onclick = () => {
      const on = !article.hasAttribute('data-dy-scenery');
      paint(on);
      localStorage.setItem(key, on ? '1' : '0');
    };
    figure.querySelector('.dy-scenery-toggle')?.remove();
    figure.append(toggle);
    paint(localStorage.getItem(key) !== '0');
  }

  function mount() {
    if (root?.isConnected && home()) return;
    if (root?.isConnected) {
      root.parentElement?.querySelector("#dy-ledger")?.remove();
      root.remove();
    }
    if (!home() || busy) return;
    const host =
      document.querySelector('[data-guide="cave.inside"]')?.closest('section')
        ?.parentElement || document.querySelector('article figure + div');
    if (
      !host?.querySelector(
        'a[href="/game/retreat"], a[href*="/game/craft/alchemy"]',
      )
    )
      return;
    root = document.createElement('section');
    root.id = id;
    root.dataset.version = document.documentElement.dataset.dyCaveVersion;
    root.dataset.busy = '0';
    root.innerHTML =
      '<h2 class="text-ink-secondary mb-2 text-xs font-normal tracking-[0.28em]">执事</h2><div class="bar"><button data-all title="含捐赠40万、灵田培育">一键日常周常</button><span data-brew><button aria-haspopup="true" title="悬停选方，双击仅复用实炉">炼丹 ▾</button><div data-menu hidden></div></span><button data-sell title="背包和仓库 · 玄品丹单堆超过50颗 · 确认后公开寄售">一键上架</button><button data-dao>功法悟道 ▾</button><div data-menu data-books hidden></div><button data-retreat>一键闭关 ▾</button><button data-hunt>一键抓宠 ▾</button><div data-menu data-actions hidden></div><button data-tower>秘境探险 <small data-level></small></button><button data-cloud title="按本境云游，续局优先，新局50灵气">云游</button><button data-stop>停止</button></div><div data-ranks aria-live="polite"></div><details><summary aria-live="polite"></summary><ul></ul></details>';
    const $ = (sel) => root.querySelector(sel);
    for (const [title,path] of boards) {
      const item = document.createElement('a');
      item.href = '/game/' + path.split('/')[0];
      item.textContent = title;
      item.append(document.createElement('b'));
      item.lastChild.textContent = '…';
      $('[data-ranks]').append(item);
    }
    info = $('summary');
    historyEl = $('ul');
    level = $('[data-level]');
    menu = $('[data-brew] [data-menu]');
    if (!host.querySelector('a[href*="/game/craft/alchemy"]')) {
      $('[data-brew]').style.display = 'none';
    }
    catalog = null;
    wireAssistant($);
    const books = $('[data-books]');
    $('[data-dao]').onclick = async () => {
      if (busy) return;
      menu.hidden = choices.hidden = true;
      books.hidden = !books.hidden;
      if (!books.hidden)
        try {
          await daoMenu(books);
        } catch (e) {
          books.textContent = e.message;
        }
    };
    menuAt = 0;
    info.textContent = '日课含捐赠40万及灵田培育';
    $('[data-all]').onclick = () => run(daily);
    const merge = document.createElement('button');
    merge.type = 'button';
    merge.textContent = '一键合成阵纹';
    merge.title = '背包及仓库 · 跳过锁定与装备孔位 · 先预览费用';
    merge.style.cssText = 'font-size:13px;letter-spacing:0;margin-left:12px;min-height:24px';
    merge.onclick = () => run(mergeInscriptions);
    $('h2').append(merge);
    $('[data-sell]').onclick = () => run(listPills);
    $('[data-tower]').onclick = () =>
      run(async () => {
        await tactic(0);
        await attribute(1);
        await tower();
      });
    $('[data-stop]').onclick = () => {
      stop = true;
      info.textContent = '正在停止，等待已提交的操作返回';
    };
    const cloud = $('[data-cloud]'),
      choices = document.createElement('div');
    choices.dataset.menu = '';
    choices.hidden = true;
    cloud.after(choices);
    cloud.onclick = async () => {
      if (busy) return;
      menu.hidden = true;
      books.hidden = true;
      choices.hidden = !choices.hidden;
      if (choices.hidden) return;
      choices.textContent = '查看境界…';
      try {
        const realm = (await profile()).resources.profile.data.cultivator.realm;
        choices.textContent = realm + ' · 新局 50 灵气';
        for (const [key, title] of [
          [null, '继续云游'],
          ...(maps[realm] || []),
        ]) {
          const b = document.createElement('button');
          b.textContent = title;
          b.onclick = () => {
            choices.hidden = true;
            run(() => roam(key));
          };
          choices.append(b);
        }
      } catch (e) {
        choices.textContent = e.message;
      }
    };
    const holder = $('[data-brew]'),
      trigger = holder.querySelector('button');
    let leave;
    holder.onmouseenter = () => {
      if (!$('[data-actions]').hidden) return;
      choices.hidden = true;
      books.hidden = true;
      clearTimeout(leave);
      reveal();
    };
    holder.onmouseleave = () => {
      leave = setTimeout(() => (menu.hidden = true), 250);
    };
    holder.onkeydown = (e) => {
      if (e.key === 'Escape') {
        menu.hidden = true;
        trigger.focus();
      }
    };
    holder.onfocusout = (e) => {
      if (!holder.contains(e.relatedTarget)) menu.hidden = true;
    };
    trigger.onclick = () => {
      books.hidden = true;
      reveal();
    };
    trigger.ondblclick = () => run(() => brew());
    const inside = host
      .querySelector('[data-guide="cave.inside"]')
      ?.closest('section');
    if (inside) inside.after(root);
    else host.prepend(root);
    if (location.hostname === 'play.idaoyou.cn') {
      const slot = document.createElement('div');
      slot.dataset.shopSlot = '';
      slot.innerHTML = '<button type="button" disabled>坊市连接中</button><span role="status"></span>';
      slot.querySelector('button').onclick = () => {
        const toggle = document.querySelector('#daoyou-market-auto [data-toggle]');
        if (toggle) toggle.click();
        else window.dispatchEvent(new Event('dy:market-reconnect'));
        syncMarket();
      };
      root.querySelector('[data-ranks]').after(slot);
      syncMarket();
    }
    mountScenery(host);
    const refresh = mountLedger(host);
    const rumors = host.nextElementSibling?.querySelectorAll('section') || [];
    for (const section of rumors) {
      if (section.querySelector('h2')?.textContent === '传闻') section.dataset.dyRumors = '';
    }
    void refresh();
    if (!holder.style.display) void reveal(true);
  }
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);

  // 复用仓库原有筛选回调，保持分页、排序和多选的处理一致。
  function inventoryProps(toolbar) {
    if (toolbar?.matches('button') && alchemyPage())
      return reactProps(toolbar, p => p?.value?.kind && typeof p.onChange === 'function' && p.trigger);
    const button = toolbar?.querySelector('button[aria-haspopup="dialog"]');
    return reactProps(button,props=>props?.value?.kind &&
      typeof props.onChange === 'function' && typeof props.onSortChange === 'function');
  }
  function reactProps(button,match) {
    if (!button) return;
    let node =
      button[Object.keys(button).find((k) => k.startsWith('__reactFiber$'))];
    let root = node;
    while (root?.return) root = root.return;
    if (root?.stateNode?.current !== root) node = node?.alternate;
    for (; node; node = node.return) {
      const props = node.memoizedProps;
      if (match(props)) return props;
    }
  }
  const pinKey = 'dy.bag.pins.v1';
  const pins = () => JSON.parse(localStorage.getItem(pinKey) || '{}');
  const inventoryPage = () => ['/game/inventory','/game/cave/storage/new'].includes(location.pathname);
  const alchemyPage = () => /^\/game\/craft\/alchemy\/?$/.test(location.pathname);
  function alchemyFilter() {
    const scope = matchMedia('(min-width:48rem)').matches
      ? 'aside[aria-label="炼丹物品栏"]' : '[role="dialog"]';
    return [...document.querySelectorAll(scope+' button[aria-haspopup="dialog"]')].find(button =>
      button.getClientRects().length && inventoryProps(button) &&
      reactProps(button, p => typeof p?.onSource === 'function' && typeof p.onFilter === 'function'));
  }
  const bagPage = () => inventoryPage() && !isStorage();
  const itemArea = '[data-guide="inventory.items"]';
  function readBag() {
    const grid = document.querySelector(itemArea + ' .grid');
    if (!grid || !bagPage()) return;
    const cells = Array.from(grid.children);
    const view = reactProps(grid, x => x?.location === 'bag' && typeof x.slotProps === 'function');
    if (!view) return;
    const entries = cells.map((cell, i) => {
      const props = reactProps(cell,x=>x && 'item' in x && 'selected' in x);
      return {cell, props, item:props?.item, i};
    });
    if (entries.filter(x=>x.item).length !== view.items.length) return;
    return {grid,entries,compact:view.compact};
  }
  function syncPins() {
    const bag = readBag();
    if (!bag) return;
    const {grid,entries,compact} = bag;
    const locks = pins();
    let n = 0;
    for (const {cell,item} of entries) {
      const locked = !!item && Number.isInteger(locks[item.id]);
      if (locked) n++;
      cell.toggleAttribute('data-dy-pin',locked);
      if (cell.style.order) cell.style.removeProperty('order');
    }
    const toggle = document.getElementById('dy-pin');
    if (toggle) {
      const label = toggle.ariaPressed === 'true' ? '完成锁定' : '锁定' + (n ? '·'+n : '');
      if (toggle.textContent !== label) toggle.textContent = label;
    }
    if (compact || !n || !grid.hasAttribute('data-local-sort')) return;
    const used = new Set();
    const free = [];
    for (const x of entries) {
      if (!x.item || !Number.isInteger(locks[x.item.id])) free.push(x);
      else {
        const pos = locks[x.item.id];
        used.add(pos);
        x.cell.style.order = pos;
      }
    }
    free.sort((a,b)=>!a.item-!b.item || (a.item?.definitionId || '').localeCompare(b.item?.definitionId || '') ||
      (a.item?.name || '').localeCompare(b.item?.name || '') || a.i-b.i);
    let i = 0;
    for (const x of free) {
      while (used.has(i)) i++;
      x.cell.style.order = i++;
    }
  }
  function stockView(panel) {
    const craft = panel.hasAttribute('data-craft');
    const grid = craft ? panel.parentElement.querySelector(':scope > div > .grid')
                       : document.querySelector(itemArea + ' .grid');
    if (!grid) return;
    const {rank,order,dir} = panel.dataset;
    const cells = [...grid.children].map(cell=>{
      const item = reactProps(cell,x=>x && 'item' in x && (craft || 'selected' in x))?.item;
      const d = item?.instanceData;
      const quality = d?.quality ?? d?.rank ?? d?.seedSpec?.plant?.quality ?? d?.equipment?.quality;
      cell.toggleAttribute('data-dy-hidden',!!rank && quality!==rank);
      if (cell.hasAttribute('data-dy-order')) {
        cell.removeAttribute('data-dy-order');
        if (!grid.hasAttribute('data-local-sort')) cell.style.removeProperty('order');
      }
      return {cell,item,value:order==='quantity'?item?.quantity:grade.indexOf(quality)};
    });
    if (!order) return;
    const locks = pins();
    const free = cells.filter(x=>!x.item || !Number.isInteger(locks[x.item.id]));
    const positions = free.map(x=>Number(x.cell.style.order || cells.indexOf(x))).sort((a,b)=>a-b);
    free.sort((a,b)=>!a.item-!b.item || (a.value-b.value)*Number(dir));
    free.forEach((x,i)=>{
      x.cell.style.order=positions[i];
      x.cell.setAttribute('data-dy-order','');
    });
  }
  function protectHidden(event) {
    const button=event.target.closest('[role=toolbar] button');
    if (!button || !inventoryPage() || !document.querySelector('[data-dy-hidden]')) return;
    const cells=[...document.querySelector(itemArea+' .grid').children].map(cell=>({
      hidden:cell.hasAttribute('data-dy-hidden'),
      p:reactProps(cell,x=>x && 'item' in x && 'selected' in x)
    }));
    const locks=pins();
    const valid=x=>x.p?.item && !x.hidden && !Number.isInteger(locks[x.p.item.id]);
    const text=button.textContent;
    if (/全选/.test(text)) {
      event.preventDefault();event.stopImmediatePropagation();
      const select=cells.some(x=>valid(x)&&!x.p.selected);
      for(const x of cells) if(x.p?.item && !!x.p.selected!==(select&&valid(x))) x.p.onQuickAction?.();
    } else if (/存入|取出|丢弃/.test(text)&&cells.some(x=>x.hidden&&x.p?.selected)) {
      event.preventDefault();event.stopImmediatePropagation();
      alert('含隐藏物品，请重新选择。');
    }
  }
  document.addEventListener('click',protectHidden,true);
  function protectBag(event) {
    if (!bagPage()) return;
    const button = event.target.closest('button,[role=menuitem]');
    if (!button) return;
    const block = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    const mode = document.getElementById('dy-pin')?.ariaPressed === 'true';
    const area = button.closest(itemArea);
    const action = button.textContent.replace(/[\s\[\]【】]/g,'');
    const slot = button.closest(itemArea + ' .grid');
    if (!slot && !(area || button.matches('[role=menuitem]')) ) return;
    if (!slot && !['整理','全选本页','存入','丢弃'].includes(action)) return;
    const locks = pins();
    if (!mode && !Object.keys(locks).length) return;
    const bag = readBag();
    if (!bag) { block(); return; }
    const {entries,grid,compact} = bag;
    const locked = x => x.item && Number.isInteger(locks[x.item.id]);
    if (slot) {
      const x = entries.find(x=>x.cell.contains(button));
      if (mode) {
        block();
        if (!x?.item || event.type !== 'click') return;
        if (locked(x)) delete locks[x.item.id];
        else locks[x.item.id] = compact ? x.item.slotIndex : Number(x.cell.style.order || x.i);
        localStorage.setItem(pinKey,JSON.stringify(locks));
        syncPins();
      } else if (x && locked(x) && x.props.onQuickAction && !x.props.selected) block();
      return;
    }
    if (action === '整理' && (compact || entries.some(locked))) {
      block();
      if (event.type !== 'click') return;
      if (compact) return alert('请先清除筛选和排序，再整理未锁定物品。');
      grid.setAttribute('data-local-sort','');
      syncPins();
      return;
    }
    if (!entries.some(locked)) return;
    if (action === '全选本页') {
      block();
      if (event.type !== 'click') return;
      const selectable = entries.filter(x=>x.item && !locked(x));
      const select = selectable.some(x=>!x.props.selected);
      for (const x of entries)
        if (x.item && !!x.props.selected !== (select && !locked(x))) x.props.onQuickAction?.();
    } else if (entries.some(x=>locked(x) && x.props.selected)) {
      block();
      if (event.type === 'click') alert('已选择锁定物品，请取消选中后再操作。');
    }
  }
  document.addEventListener('click',protectBag,true);
  window.addEventListener('storage',e=>{if(e.key===pinKey && bagPage()) syncPins();});
  const inventoryStyle = document.createElement('style');
  inventoryStyle.textContent = `
    [data-dy-hidden]{display:none!important}
    #dy-stock-side [data-orders]{grid-area:2/1;display:grid;gap:2px;align-content:start;padding:4px 0}
    #dy-stock[data-batch] button,#dy-stock-side[data-batch] button{pointer-events:none;opacity:.72}
    #dy-pin{cursor:pointer;font-size:13px;color:var(--color-teal);white-space:nowrap}
    #dy-pin[aria-pressed=true]{color:var(--color-crimson)}
    [data-dy-pin]::after{content:"锁";position:absolute;top:1px;right:1px;background:#835527;color:#fff6d6;font-size:11px;line-height:16px;width:16px;border-radius:3px;pointer-events:none}
    [data-dy-pin]{box-shadow:inset 0 0 0 1px #aa7739}

    [data-guide="inventory.items"]:has(> #dy-stock-side),div:has(> #dy-stock[data-craft]){container-type:inline-size;display:flow-root}
    @media(min-width:48rem){
      .grid:has(> aside[aria-label="炼丹物品栏"] #dy-stock[data-craft]){
        grid-template-columns:clamp(19rem,38%,28rem) minmax(0,1fr);
        column-gap:12px;
      }
      aside[aria-label="炼丹物品栏"]:has(#dy-stock[data-craft]){padding-left:12px}
    }
    #dy-stock[data-craft],#dy-stock[data-craft] + #dy-stock-side{margin-block:4px}
    #dy-stock[data-craft] ~ div:has(> .grid){display:flow-root}
    #dy-stock[data-craft] ~ div > .grid{gap:4px}
    #dy-stock[data-craft] ~ div:has(> .grid) + *{clear:both}
    @container(min-width:480px){
      div:has(> #dy-stock:not([data-craft])){display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;column-gap:8px;padding-bottom:4px}
      div:has(> #dy-stock:not([data-craft]))>:first-child{display:contents}
      div:has(> #dy-stock:not([data-craft]))>:first-child>span{grid-area:1/3}
      [role=toolbar]:has(+ #dy-stock){grid-area:1/2;gap:4px;margin:0}
      [role=toolbar]:has(+ #dy-stock)>button{margin:0;padding:2px 4px;font-size:.85rem}
      #dy-stock{grid-column:1/-1}
    }
    @media(pointer:fine){
      div:has(> #dy-stock)>:first-child button,[role=toolbar]:has(+ #dy-stock)>button{min-height:32px}
    }
    #dy-stock [data-field=kind]{display:grid;align-items:center;grid-template-columns:30px repeat(14,minmax(0,1fr))}
    @container(max-width:475px){
      #dy-stock [data-field=kind]{grid-template-columns:30px repeat(7,minmax(0,1fr))}
      #dy-stock [data-field=kind]::before{grid-row:span 2}
    }
    #dy-stock-side{float:left;width:88px;display:grid;grid-template-columns:1fr 1fr;align-items:start;margin-right:8px;border-right:1px solid var(--color-ink-border)}
    #dy-stock-side [role=group]{display:grid;text-align:center}
    #dy-stock-side [data-field=materialType]{grid-area:1/1}
    #dy-stock-side [data-field=rank]{grid-area:1/2}
    #dy-stock-side [data-field=element]{grid-area:2/2;grid-template-columns:1fr 1fr;border-top:1px dashed var(--color-ink-border);padding-top:3px;margin-top:3px}
    #dy-stock-side [data-field=element]::before{grid-column:1/-1}
    #dy-stock-side + *{display:flow-root}
    @media(min-width:64rem){
      .grid:has(> [data-guide="inventory.equipment"] + [data-guide="inventory.items"] > #dy-stock-side){
        grid-template-columns:clamp(15rem,26%,21rem) minmax(0,1fr);
        column-gap:12px;
      }
      [data-guide="inventory.equipment"]:has(+ [data-guide="inventory.items"] > #dy-stock-side){padding-right:12px}
    }
    /* 原版桌面最多八列，快筛占宽时减少列数，保留物品名的可读字号。 */
    #dy-stock-side + * > .grid,#dy-stock[data-craft] ~ div > .grid{grid-template-columns:repeat(auto-fill,minmax(min(4.5rem,100%),1fr))}
    @container(min-width:37.75rem){
      #dy-stock-side + * > .grid,#dy-stock[data-craft] ~ div > .grid{grid-template-columns:repeat(8,minmax(0,1fr))}
    }
    :is(#dy-stock,#dy-stock-side) [role=group]::before{content:attr(data-label);font-size:.75rem;color:var(--color-ink-secondary)}
    :is(#dy-stock,#dy-stock-side) button{cursor:pointer;line-height:1.25;min-height:21px;padding:0;white-space:nowrap;font-size:.8rem;border:1px solid transparent;border-radius:3px}
    :is(#dy-stock,#dy-stock-side) button:is(:hover,:focus-visible,[aria-pressed=true]){color:var(--color-crimson);border-color:currentColor}
    :is(#dy-stock,#dy-stock-side) button[aria-pressed=true]{background:color-mix(in srgb,currentColor 10%,transparent);font-weight:600}
    @media(pointer:coarse){:is(#dy-stock,#dy-stock-side) button{min-height:32px}}
  `;
  function makeStockGrid(toolbar) {
    if (!inventoryStyle.isConnected) document.head.append(inventoryStyle);
    const grid = document.createElement('div');
    grid.id = 'dy-stock';
    grid.toggleAttribute('data-craft', alchemyPage());
    const side = document.createElement('div');
    side.id = 'dy-stock-side';
    const shortNames = {
      consumable: '丹药', manual_jade: '玉简', formation_manual: '阵法',
      beast_book: '灵印', beast_refinement: '灵露', beast_rejuvenation: '化生',
      beast_lure: '引妖', mystery_bag: '秘袋', tcdb: '天材',
      monster: '妖兽', gongfa_manual: '典籍', skill_manual: '神通',
    };
    function row(field, title, entries) {
      const group = document.createElement('div');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', title);
      group.dataset.field = field;
      group.dataset.label = ({ kind: '大类', materialType: '子类' })[field] ?? title.replace('材料', '');

      for (const [key, label] of Object.entries(entries)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = shortNames[key] ?? label;
        if (shortNames[key]) {
          button.title = label;
          button.setAttribute('aria-label', label);
        }
        button.dataset.key = key;
        button.onclick = () => {
          const props = inventoryProps(toolbar);
          if (!props) return;
          const current = props.value;
          const active = button.getAttribute('aria-pressed') === 'true';
          if (field==='rank' && !['material','all'].includes(current.kind)) {
            grid.dataset.rank=grid.dataset.rank===key?'':key;
            syncStock();
            return;
          }
          delete grid.dataset.rank;
          if (field === 'kind') {
            props.onChange({ kind: key });
          } else {
            const next =
              current.kind === 'material'
                ? { ...current }
                : { kind: 'material' };
            if (field === 'rank')
              next.minRank = next.maxRank = active ? undefined : key;
            else next[field] = active ? undefined : key;
            props.onChange(next);
          }
          requestAnimationFrame(syncStock);
        };
        group.append(button);
      }
      (field === 'kind' ? grid : side).append(group);
    }
    for (const [field, label, values] of [
      ['rank', '材料品级', '凡品 灵品 玄品 真品 地品 天品 仙品 神品'],
      ['element', '材料属性', '金 木 水 火 土 风 雷 冰'],
    ])
      row(
        field,
        label,
        Object.fromEntries(values.split(' ').map((v) => [v, v])),
      );
    row('kind', '物品类型', {
      all: '全部',
      material: '材料',
      consumable: '丹药消耗',
      equipment: '道装',
      seed: '灵种',
      manual_jade: '功法玉简',
      blueprint: '图纸',

      inscription: '阵纹',
      formation_manual: '阵法秘籍',
      beast_book: '传承灵印',
      beast_refinement: '归元灵露',
      beast_rejuvenation: '化生果',
      beast_lure: '引妖香',
      mystery_bag: '神秘袋',
    });
    row('materialType', '材料分类', {
      herb: '草药',
      ore: '矿石',
      tcdb: '天材地宝',
      aux: '辅料',
      monster: '妖兽材料',
      gongfa_manual: '功法典籍',
      skill_manual: '神通秘术',
    });
    const orders=document.createElement('div');
    orders.dataset.orders='';
    for(const [key,title] of [['quantity','数量'],['quality','品级']]){
      const b=document.createElement('button');
      b.type='button';
      b.title='本页排序 · 降序、升序、取消';
      b.dataset.orderBy=key;
      b.textContent=title;
      b.onclick=()=>{
        const same=grid.dataset.order===key;
        grid.dataset.order=same && grid.dataset.dir==='1'?'':key;
        grid.dataset.dir=same?'1':'-1';
        for(const btn of orders.children){
          const on=btn.dataset.orderBy===grid.dataset.order;
          btn.textContent=btn.textContent.slice(0,2)+(on?(grid.dataset.dir==='1'?'↑':'↓'):'');
          btn.ariaPressed=String(on);
        }
        syncStock();
      };
      orders.append(b);
    }
    side.append(orders);
    toolbar.after(grid);
    const items = toolbar.closest('[data-guide="inventory.items"]');
    if (items && toolbar.parentElement.parentElement === items) toolbar.parentElement.after(side);
    else grid.after(side);
    return grid;
  }
  const isStorage = () => location.pathname === '/game/cave/storage/new'
    ? new URLSearchParams(location.search).get('location') !== 'bag'
    : location.pathname === '/game/inventory' && new URLSearchParams(location.search).get('location') === 'storage';
  let stockFrame = 0;
  function syncStock() {
    const grid = document.getElementById('dy-stock');
    syncPins();
    const toolbar = inventoryPage()
        ? document.querySelector('[role=toolbar][aria-label="物品操作"]')
        : alchemyPage() ? alchemyFilter() : null;
    const pin = document.getElementById('dy-pin');
    if (pin && (!bagPage() || pin.parentElement !== toolbar)) pin.remove();
    if (bagPage() && toolbar && !document.getElementById('dy-pin')) {
      const toggle = document.createElement('button');
      toggle.id = 'dy-pin';
      toggle.type = 'button';
      toggle.ariaPressed = 'false';
      toggle.textContent = '锁定';
      toggle.title = '点击后点选物品锁定或解锁。有锁时仅本地整理，不合堆';
      toggle.onclick = () => {
        toggle.ariaPressed = String(toggle.ariaPressed !== 'true');
        syncPins();
      };
      toolbar.append(toggle);
    }
    const batch=inventoryPage() && document.querySelector('[role=toolbar][aria-label="批量处理物品"]');
    if(batch && grid){
      if(batch.nextElementSibling!==grid) batch.after(grid);
      grid.dataset.batch='';
      document.getElementById('dy-stock-side')?.setAttribute('data-batch','');
      stockView(grid);
      return;
    }
    if (grid) delete grid.dataset.batch;
    document.getElementById('dy-stock-side')?.removeAttribute('data-batch');
    const props = inventoryProps(toolbar);
    if (!props || grid?.previousElementSibling !== toolbar || !document.getElementById('dy-stock-side')) {
      document.getElementById('dy-stock-side')?.remove();
      grid?.remove();
    }
    if (!props) return;
    const panel = grid?.isConnected ? grid : makeStockGrid(toolbar);
    const f = props.value;
    if(panel.dataset.kind!==f.kind) delete panel.dataset.rank;
    panel.dataset.kind=f.kind;
    stockView(panel);
    const signature = JSON.stringify({...f,localRank:panel.dataset.rank});
    if (panel.dataset.filter === signature) return;
    panel.dataset.filter = signature;
    for (const group of document.querySelectorAll('#dy-stock [data-field], #dy-stock-side [data-field]')) {
      const field = group.dataset.field;
      const active = field === 'rank' ? panel.dataset.rank || (f.minRank === f.maxRank ? f.minRank : null) : f[field];
      for (const button of group.children)
        button.setAttribute('aria-pressed',String(button.dataset.key === active));
    }
  }
  function queueStock() {
    if (
      stockFrame ||
      (!inventoryPage() && !alchemyPage() && !document.getElementById('dy-stock') && !document.getElementById('dy-stock-side'))
    )
      return;
    stockFrame = requestAnimationFrame(() => {
      stockFrame = 0;
      syncStock();
    });
  }
  matchMedia('(min-width:48rem)').addEventListener('change', queueStock);
  queueStock();
  let lastPath = location.pathname,
    queued = false;
  let marketFrame = 0;
  new MutationObserver(() => {
    if (root?.isConnected && home() && !marketFrame) {
      marketFrame = requestAnimationFrame(() => {
        marketFrame = 0;
        syncMarket();
      });
    }
    queueStock();
    if (lastPath !== location.pathname) {
      epoch++;
      lastPath = location.pathname;
      if (busy) stop = true;
    }
    if (
      queued ||
      (root?.isConnected && home()) ||
      (!home() && !root?.isConnected)
    )
      return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      mount();
    });
  }).observe(document.body, { childList: true, subtree: true });
  setInterval(() => { try { startVerificationIfNeeded(); } catch { /* 留待下次扫描 */ } }, 700);
  window.addEventListener('daoyou:play-verification-required', () => setTimeout(startVerificationIfNeeded, 50));
  window.addEventListener('pagehide', () => cancelVerificationComputation?.());
  mount();
})();

if (location.hostname === 'play.idaoyou.cn' && window.top === window.self) {


(() => {
  'use strict';
  const KEY = 'daoyou.market.auto-buy.v2';
  const INSTANCE = Symbol.for(KEY);
  if (window[INSTANCE]) return;
  window[INSTANCE] = true;
  document.documentElement.dataset.dyMarketVersion = '2.6.2';
  const API = 'https://api.idaoyou.cn';
  const INTERVAL = 15000;
  // 与游戏地图中的开放坊市和普通货架一致；暗巷是独立玩法。
  const nodes = [
    ['TN_YUE_01', '越国·太岳山脉', 3], ['TN_YW_01', '元武国', 3],
    ['TN_XI_01', '溪国·云梦山脉', 3], ['TN_BAICAO_01', '天南·百草集', 3],
    ['TN_YULING_01', '天南·御灵集', 3], ['TN_BAIQI_01', '天南·百器集', 2],
    ['LX_INNER_01', '乱星海·天星城', 3], ['LX_OUTER_01', '外星海·奇渊岛', 3],
    ['DJ_CENTRAL_01', '大晋·晋京', 3],
  ];
  const layerNames = { common: '凡市', treasure: '珍宝阁', heaven: '天宝殿' };
  const shelves = nodes.flatMap(([node, name, count]) =>
    ['common', 'treasure', 'heaven'].slice(0, count).map(layer => ({ node, name, layer })));
  const fresh = () => ({ enabled: false, cursor: 0, pending: null, due: {} });
  let actor, state, panel, timer, busy = false, failures = 0;
  let message = '已停止';
  // 在线验证由用户完成；不读取题图、不计算匹配、不自动提交。
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function verificationDialog() {
    for (const dialog of document.querySelectorAll('[role="dialog"], dialog[open]')) {
      if (!dialog.getClientRects().length || dialog.getAttribute('aria-hidden') === 'true') continue;
      const title = dialog.querySelector('h1,h2,h3,[role="heading"]')?.textContent?.trim();
      if (title === '辨符' || title === '在线验证') return dialog;
    }
    return null;
  }
  async function waitForVerification(timeoutMs = 90000) {
    const started = Date.now();
    let requestedAt = 0, sawDialog = false;
    while (Date.now() - started < timeoutMs) {
      if (!state.enabled) return false;
      const dialog = verificationDialog();
      if (dialog) {
        sawDialog = true;
        await wait(250);
        continue;
      }
      if (sawDialog) return true;
      if (!requestedAt || Date.now() - requestedAt > 3000) {
        // 坊市脚本用原生 fetch，不会自动派发前端的 428 事件；用游戏自己的事件打开验证弹窗。
        window.dispatchEvent(new Event('daoyou:play-verification-required'));
        requestedAt = Date.now();
      }
      await wait(300);
    }
    return false;
  }
  function load(id) {
    try { return { ...fresh(), ...JSON.parse(localStorage.getItem(`${KEY}:${id}`) || '{}') }; }
    catch { return fresh(); }
  }
  function save({ clearPending = false, start = false } = {}) {
    const previous = load(actor.id);
    if (previous.pending && !clearPending) state.pending = previous.pending;
    if (!start && !previous.enabled) state.enabled = false;
    localStorage.setItem(`${KEY}:${actor.id}`, JSON.stringify(state));
  }
  async function request(path, options = {}) {
    const response = await fetch(API + path, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(20000), ...options });
    let body;
    try { body = await response.json(); } catch { body = {}; }
    if (!response.ok || body.success === false) {
      const error = new Error(body.error || `请求失败 (${response.status})`);
      error.status = response.status;
      error.retryAfter = response.headers.get('Retry-After');
      error.code = body.code;
      throw error;
    }
    return body.data ?? body;
  }
  async function identity() {
    const p = await request('/api/player/resources?keys=profile,currency');
    if (!p.cultivatorId) throw new Error('未找到当前角色');
    return { id: p.cultivatorId, name: p.resources.profile.data.cultivator.name, stones: p.resources.currency.data.spiritStones };
  }
  function matches(item) {
    if (item.isMystery || !Number.isSafeInteger(item.quantity) || item.quantity <= 0 ||
        !Number.isSafeInteger(item.price) || item.price < 0 || typeof item.name !== 'string') return false;
    if (item.definitionId === 'equipment.v6') {
      return item.instanceData?.slot === 'necklace' && Array.isArray(item.instanceData.essenceIds) &&
        item.instanceData.essenceIds.includes('dao_equipment.essence.naling');
    }
    if (item.definitionId) return false;
    if (item.rank === '玄品') return ['herb', 'monster', 'tcdb', 'aux', 'gongfa_manual'].includes(item.type);
    if (item.rank === '地品') return ['tcdb', 'gongfa_manual'].includes(item.type);
    if (item.rank === '仙品') return item.type === 'gongfa_manual';
    return item.rank === '神品' && item.type === 'seed';
  }
  function status(text) { message = text; if (panel) panel.querySelector('[data-status]').textContent = text; }
  function render() {
    if (!panel) return;
    panel.querySelector('[data-name]').textContent = actor.name;
    panel.querySelector('[data-toggle]').checked = !!state.enabled;
    panel.querySelector('details').dataset.running = String(!!state.enabled);
    panel.querySelector('summary').title = '坊市自动购买 · ' + (state.enabled ? '运行中' : '已停止');
    panel.querySelector('[data-status]').textContent = message;
  }
  function schedule(ms = INTERVAL) {
    clearTimeout(timer);
    if (state?.enabled) timer = setTimeout(tick, Math.max(INTERVAL, ms));
  }
  function stop(text) { state.enabled = false; save(); clearTimeout(timer); status(text); render(); }
  function nextShelf() {
    const now = Date.now();
    for (let offset = 0; offset < shelves.length; offset++) {
      const index = (state.cursor + offset) % shelves.length;
      const shelf = shelves[index];
      if ((state.due[`${shelf.node}:${shelf.layer}`] || 0) <= now) {
        state.cursor = (index + 1) % shelves.length;
        return shelf;
      }
    }
    return null;
  }
  async function cycle() {
    const person = await identity();
    if (person.id !== actor.id) { stop('角色已切换，请在新角色重新开启'); return; }
    if (state.pending) { stop('成交未确认，请核对后重新开启'); return; }
    const shelf = nextShelf();
    if (!shelf) { const earliest = Math.min(...shelves.map(x => state.due[`${x.node}:${x.layer}`])); status(`所有货架已检查，下次刷新 ${new Date(earliest).toLocaleTimeString()}`); schedule(Math.max(INTERVAL, earliest - Date.now())); return; }
    save();
    let data;
    try { data = await request(`/api/market/${encodeURIComponent(shelf.node)}?layer=${shelf.layer}`); }
    catch (e) {
      if ([403, 404, 410].includes(e.status)) {
        state.due[`${shelf.node}:${shelf.layer}`] = Date.now() + 60 * 60 * 1000; save();
        status(`${shelf.name} ${layerNames[shelf.layer]}暂不可进入，继续巡查`); schedule(); return;
      }
      throw e;
    }
    if (!data.access?.allowed) {
      state.due[`${shelf.node}:${shelf.layer}`] = Number.isFinite(data.nextRefresh) && data.nextRefresh > Date.now() ? data.nextRefresh + 1000 : Date.now() + 60 * 60 * 1000; save();
      status(`${shelf.name} ${layerNames[shelf.layer]}暂不可进入`); schedule(); return;
    }
    if (!Number.isFinite(data.nextRefresh) || Date.now() >= data.nextRefresh) {
      state.due[`${shelf.node}:${shelf.layer}`] = Date.now() + 30000; save(); schedule(); return;
    }
    let remaining = person.stones;
    const selected = [];
    for (const item of data.listings) {
      if (selected.length >= 40 || !matches(item)) continue;
      if (item.price <= remaining) { selected.push(item); remaining -= item.price; }
    }
    if (!selected.length) {
      state.due[`${shelf.node}:${shelf.layer}`] = data.nextRefresh + 1000; save();
      status(`${shelf.name} ${layerNames[shelf.layer]}已检查`); schedule(); return;
    }
    const payload = { requestId: crypto.randomUUID(), layer: shelf.layer,
      expectedTotal: selected.reduce((sum, item) => sum + item.price, 0),
      items: selected.map(item => ({ listingId: item.id, quantity: 1 })) };
    if (!load(actor.id).enabled) { state.enabled = false; return; }
    const currentPerson = await identity();
    if (currentPerson.id !== actor.id) { stop('角色已切换，请在新角色重新开启'); return; }
    state.pending = { payload, shelf, items: selected.map(i => ({ name: i.name, quantity: i.quantity, price: i.price })), at: Date.now() };
    save();
    if (!state.enabled) { state.pending = null; save({ clearPending: true }); return; }
    try {
      const result = await request(`/api/market/${encodeURIComponent(shelf.node)}/buy`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (!Array.isArray(result.deliveries) || result.totalCost !== payload.expectedTotal ||
          result.deliveries.length !== payload.items.length ||
          !payload.items.every(i => result.deliveries.some(d => d.listingId === i.listingId))) {
        stop('成交回执不完整，请核对后重新开启'); return;
      }
      state.pending = null; save({ clearPending: true }); failures = 0;
      // Revisit this shelf after the other shelves; funds may have been insufficient.
      state.due[`${shelf.node}:${shelf.layer}`] = data.nextRefresh + 1000; save();
      status(`${shelf.name}购入 ${result.deliveries.length} 项，花费 ${result.totalCost} 灵石`); schedule();
    } catch (e) {
      if (e.status === 428 && e.code === 'PLAY_VERIFICATION_REQUIRED') {
        state.pending = null; save({ clearPending: true });
        state.cursor = (state.cursor + shelves.length - 1) % shelves.length; save();
        status('遇到在线验证，请手动完成；购买已暂停');
        const passed = await waitForVerification();
        if (!state.enabled) return;
        if (!passed) { stop('辨符未通过，请手动完成后重新开启'); return; }
        status('辨符已通过，继续巡查'); schedule(); return;
      }
      if (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
        state.pending = null; save({ clearPending: true });
        if (/战斗|占用|锁|繁忙|结算/.test(e.message)) {
          state.cursor = (state.cursor + shelves.length - 1) % shelves.length; save();
          status('战斗或结算中，稍后自动恢复'); schedule(30000); return;
        }
        if (e.status === 409 && /货架|商品|价格|已购/.test(e.message)) {
          status('货架变化，稍后重新检查'); schedule(30000); return;
        }
        if (/灵石不足|囊中羞涩/.test(e.message)) { status('灵石不足，继续巡查'); schedule(60000); return; }
        stop(`购买被拒绝：${e.message}`); return;
      }
      if (e.status === 429) {
        state.pending = null; save({ clearPending: true }); failures++;
        const retry = Number(e.retryAfter);
        status('触发限流，退避后恢复'); schedule(Math.max(60000, Number.isFinite(retry) ? retry * 1000 : 0, Math.min(600000, 30000 * 2 ** failures))); return;
      }
      stop('成交结果未确认，请核对后重新开启');
    }
  }
  async function tick() {
    if (busy || !state?.enabled) return;
    if (verificationDialog()) { status('等待手动完成在线验证'); schedule(3000); return; }
    busy = true;
    try {
      if (!navigator.locks) { stop('浏览器不支持跨标签互斥'); return; }
      await navigator.locks.request(`${KEY}:${actor.id}`, { ifAvailable: true }, async lock => {
        if (!lock) { status('另一标签正在运行'); schedule(30000); return; }
        state = load(actor.id);
        if (state.enabled) await cycle();
      });
    } catch (e) {
      failures++;
      if (e.status === 401 || e.status === 403) stop(`请检查登录：${e.message}`);
      else { const retry = Number(e.retryAfter); status(`暂时无法读取，稍后重试：${e.message}`); schedule(Math.max(Number.isFinite(retry) ? retry * 1000 : 0, Math.min(600000, 30000 * 2 ** Math.min(failures, 4)))); }
    } finally { busy = false; }
  }
  let connecting = false, retryTimer, retryAt = 0, attempts = 0;
  function reportConnection(text) {
    document.documentElement.dataset.dyMarketConnection = text;
    window.dispatchEvent(new Event('dy:market-status'));
  }
  function reconnect() {
    if (panel) {
      if (!panel.isConnected) document.body.append(panel);
      render();
      return;
    }
    if (!connecting && Date.now() >= retryAt) void init();
  }
  window.addEventListener('dy:market-reconnect', reconnect);
  window.addEventListener('online', reconnect);
  async function init() {
    if (connecting || panel) return;
    clearTimeout(retryTimer);
    connecting = true;
    reportConnection('正在读取角色');
    try {
      actor = await identity(); state = load(actor.id);
      if (!state.due || typeof state.due !== 'object' || Array.isArray(state.due)) state.due = {};
      if (!Number.isInteger(state.cursor) || state.cursor < 0 || state.cursor >= shelves.length) state.cursor = 0;
      panel = document.createElement('aside');
      panel.id = 'daoyou-market-auto';
      panel.innerHTML = '<details><summary aria-label="坊市自动购买（点击展开或收起）"><span data-dot></span>坊市</summary><div class="tm-body"><label><input data-toggle type="checkbox"> 自动购买 · <span data-name></span></label><div data-status role="status"></div></div></details>';
      const style = document.createElement('style');
      style.textContent = `
        #daoyou-market-auto{position:fixed;right:0;top:122px;z-index:20;font:12px/1.45 system-ui,sans-serif;color:#28231e;pointer-events:none}
        #daoyou-market-auto details{pointer-events:auto;background:#fffaf0;border:1px solid #8c765d;border-right:0;border-radius:9px 0 0 9px;box-shadow:0 2px 8px #0002;overflow:hidden;opacity:.72;transition:opacity .15s}
        #daoyou-market-auto details:hover,#daoyou-market-auto details:focus-within{opacity:1}
        #daoyou-market-auto summary{cursor:pointer;list-style:none;display:flex;flex-direction:column;align-items:center;gap:4px;padding:7px 3px;user-select:none;white-space:nowrap;font-size:11px;letter-spacing:.08em;writing-mode:vertical-rl}
        #daoyou-market-auto summary::-webkit-details-marker{display:none}
        #daoyou-market-auto details[open] summary{flex-direction:row;padding:5px 8px;writing-mode:horizontal-tb}
        #daoyou-market-auto [data-dot]{width:6px;height:6px;border-radius:50%;background:#9b8d7a;flex:none}
        #daoyou-market-auto details[data-running="true"] [data-dot]{background:#2e8b57;box-shadow:0 0 0 2px #2e8b5733}
        #daoyou-market-auto details[data-running="true"] summary{color:#246b45}
        #daoyou-market-auto .tm-body{padding:2px 9px 8px;border-top:1px solid #d8c9b4;max-width:min(290px,calc(100vw - 16px))}
        #daoyou-market-auto label{display:flex;align-items:center;gap:5px;cursor:pointer;white-space:nowrap}
        #daoyou-market-auto [data-status]{margin-top:4px;color:#7c3429;font-size:11px;line-height:1.35;overflow-wrap:anywhere}
      `;
      document.head.append(style); document.body.append(panel);
      panel.querySelector('[data-toggle]').onchange = async e => {
        if (!e.target.checked) { stop('已停止'); return; }
        if (!navigator.locks) { stop('浏览器不支持跨标签互斥'); return; }
        await navigator.locks.request(`${KEY}:${actor.id}`, { ifAvailable: true }, async lock => {
          if (!lock) { state.enabled = false; render(); status('购买正在进行，请稍后操作'); return; }
          state = load(actor.id);
          if (state.pending) {
            const detail = state.pending.items.map(i => `${i.name}×${i.quantity}（${i.price}灵石）`).join('、');
            if (!confirm(`上次成交结果未确认：${state.pending.shelf.name}，${detail}。请先核对货架和背包；已核对并继续？`)) { state.enabled = false; render(); return; }
            state.pending = null; save({ clearPending: true });
          }
          const person = await identity();
          if (person.id !== actor.id) { stop('角色已切换，请刷新页面'); return; }
          state.due = {}; state.cursor = 0; state.enabled = true; save({ start: true }); render(); status('已开启，准备巡查');
        });
        schedule();
      };
      if (state.pending) { state.enabled = false; save(); status('成交未确认，请核对后重新开启'); }
      else if (state.enabled) { status('已恢复，准备巡查'); schedule(); }
      render();
      reportConnection('');
    } catch (error) {
      panel?.remove();
      panel = null;
      const limited = error.status === 429;
      const auth = [401,403].includes(error.status);
      const seconds = Math.max(Number(error.retryAfter) || 0,
        limited ? 60 : auth ? 30 : Math.min(60, 3 * 2 ** Math.min(attempts++, 5)));
      retryAt = Date.now() + (limited || error.retryAfter ? seconds * 1000 : 1500);
      retryTimer = setTimeout(reconnect, seconds * 1000 + 50);
      const reason = limited ? '请求限流' : auth ? '请检查登录' : '角色读取失败';
      reportConnection(reason + '，' + seconds + '秒后重试');
    } finally {
      connecting = false;
    }
  }
  void init();
})();

}
