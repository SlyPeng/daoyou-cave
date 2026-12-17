// ==UserScript==
// @name         万界道友 · 斗法光影
// @namespace    daoyou.usagi.combat
// @version      6.2.1
// @description  按技能名称与结算单位绘制剑气、术法、治疗、护盾与异常状态，支持多人和回放。
// @match        https://play.idaoyou.cn/*
// @match        http://localhost:5173/*
// @match        http://127.0.0.1:5173/*
// @grant        none
// @sandbox      raw
// @inject-into  page
// @run-at       document-idle
// @noframes
// @updateURL    https://cdn.jsdelivr.net/gh/SlyPeng/daoyou-cave@main/combat-fx.meta.js
// @downloadURL  https://cdn.jsdelivr.net/gh/SlyPeng/daoyou-cave@main/combat-fx.user.js
// ==/UserScript==

(() => {
  'use strict';

  // React 19 的宿主节点可能仍指向上一次提交，按 DOM 当前 props 选取对应分支。
  function props(node) {
    const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'));
    return key && node[key];
  }

  function owner(node, matches) {
    const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
    let fiber = key && node[key];
    const current = props(node);
    if (!current || !fiber) return;
    if (fiber.memoizedProps !== current) fiber = fiber.alternate;
    if (fiber?.memoizedProps !== current) return;
    for (let parent = fiber.return; parent; parent = parent.return) {
      if (matches(parent.memoizedProps)) return parent.memoizedProps;
    }
  }

  function snapshot(field) {
    const battle = field.closest('.cv6-battle');
    if (!battle) return;
    const parent = owner(
      battle,
      (p) => p?.session?.events || p?.record?.events,
    );
    const data = parent?.session ?? parent?.record;
    const children = props(field)?.children;
    if (!Array.isArray(data?.events) || !Array.isArray(children)) return;
    const seq = children.find((child) => child?.props?.entries)?.props
      .visibleSeq;
    if (Number.isInteger(seq))
      return { data, seq, log: field.querySelector('.cv6-log') };
  }

  const posture = document.createElement('style');
  posture.textContent = `
.cv6-field .cv6-unit .cv6-unit-bars{grid-template-rows:9px 3px;gap:2px}
.cv6-field .cv6-unit .cv6-unit-bars.has-rage{grid-template-rows:9px 3px 3px}
.cv6-field .cv6-unit .cv6-hp{isolation:isolate;border-radius:3px;background:#382926;box-shadow:0 0 0 1px #59362766,inset 0 1px 2px #130e0c8a}
.cv6-field .cv6-hp::before{content:"";position:absolute;inset:0 auto 0 0;background:linear-gradient(#fff0ba,#e09938);width:var(--dy-life);transition:width .53s cubic-bezier(.25,.8,.42,1) .16s}
.cv6-field .cv6-hp-fill{background:linear-gradient(#ff9773 0%,#e04c37 32%,#ac211e 76%,#721c1c);box-shadow:inset -1px 0 #ffe8c4;transition:width .17s ease-out}
.cv6-field .cv6-hp::after{content:"";position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(90deg,transparent 0 calc(25% - 1px),#30191055 calc(25% - 1px) 25%)}
.cv6-field .cv6-unit .cv6-shield{background:linear-gradient(90deg,#2998dc,#a5f8ff);height:3px;box-shadow:0 1px 3px #2084ae}
.cv6-field .cv6-hp[data-dy-low] .cv6-hp-fill{animation:dy-fx-heart 1.14s ease-in-out infinite}
@keyframes dy-fx-heart{50%{filter:brightness(1.55) saturate(1.4);box-shadow:inset 0 0 3px #ffd89e}}
@media(max-width:640px){.cv6-field .cv6-unit .cv6-unit-bars{grid-template-rows:7px 2px}.cv6-field .cv6-unit .cv6-unit-bars.has-rage{grid-template-rows:7px 2px 2px}}
@media(prefers-reduced-motion:reduce){.cv6-field .cv6-hp::before,.cv6-field .cv6-hp-fill,.cv6-field .cv6-hp[data-dy-low] .cv6-hp-fill{animation:none;transition:none}}
  .cv6-portrait>span[aria-hidden]{transition:rotate .38s ease-out,translate .38s ease-out,scale .38s ease-out}
  .cv6-portrait[data-dy-fallen]>span[aria-hidden]{translate:0 23%;rotate:-84deg;scale:.89 .94;transition-timing-function:cubic-bezier(.5,0,.75,1.25)}
  .cv6-portrait[data-dy-fallen=right]>span[aria-hidden]{rotate:84deg}
  @media(prefers-reduced-motion:reduce){.cv6-portrait>span[aria-hidden]{transition:none}}
  `;
  document.head.append(posture);
  function roster(field) {
    const units = new Map();
    for (const row of field.querySelectorAll('.cv6-unit')) {
      const portrait = row.querySelector('.cv6-portrait');
      const unit = owner(row, (p) => p?.u?.id != null)?.u;
      if (portrait && unit) {
        units.set(unit.id, {
          portrait,
          unit,
          bar: row.querySelector('.cv6-hp'),
        });
        if ((unit.dead || unit.downed) && !unit.escaped)
          portrait.dataset.dyFallen = unit.side === 1 ? 'right' : 'left';
        else delete portrait.dataset.dyFallen;
      }
    }
    for (const { unit, portrait } of units.values()) {
      const master = units.get(unit.ownerId);
      if (
        master &&
        master.unit.side === unit.side &&
        !unit.dead &&
        !unit.downed &&
        !unit.escaped
      )
        master.pet = { id: unit.id, portrait };
    }
    return units;
  }

  // 按颜色缓存柔光粒子，持续动画不重复创建渐变。
  // 128² 两个墨量缓冲、一个纸纤维缓冲。Wasm 只导出 memory 和 diffuse(src,dst)。
  // 单步为 v + trunc((左+右+上+下-4v) * (1+(纸纹&7)) / 32)。
  const diffusionCode =
    'AGFzbQEAAAABBgFgAn9/AAMCAQAFAwEAAQcUAgZtZW1vcnkCAAdkaWZmdXNlAAAKcQFvAQR/QYEBIQIDQCAAIAJqIQMgAy0AACEEIAMtAAEgA0EBay0AAGogAy0AgAEgA0GAAWstAABqaiAEQQRsayEFIAEgAmogBCAFQQFBByACLQCAgAJxamxBIG1qOgAAIAJBAWohAiACQf/+AEkNAAsL';
  let inkAtlas;
  function bakeInk() {
    const size = 128,
      area = size * size;
    let wasm;
    try {
      const bytes = Uint8Array.from(atob(diffusionCode), (c) =>
        c.charCodeAt(0),
      );
      wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    } catch {
      /* 禁止 Wasm 的页面使用相同的差分计算。 */
    }
    const data = new Uint8Array(
      wasm?.memory.buffer ?? new ArrayBuffer(area * 3),
    );
    let seed = 471;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    for (let i = 0; i < area; i++) {
      data[area * 2 + i] = random() * 256;
      const x = (i % size) - 64,
        y = (i >> 7) - 64;
      const a = Math.atan2(y, x);
      const r = Math.hypot(x, y);
      if (r < 23 + 4 * Math.sin(7 * a) + 3 * Math.cos(9 * a) + random() * 6)
        data[i] = 200 + random() * 55;
    }
    for (let j = 0; j < 90; j++) {
      const a = random() * 6.28,
        r = 27 + random() * 24;
      const x = 64 + Math.floor(r * Math.cos(a)),
        y = 64 + Math.floor(r * Math.sin(a));
      const w = 1 + random() ** 3 * 5;
      for (let dy = -5; dy <= 5; dy++)
        for (let dx = -5; dx <= 5; dx++) {
          if (dx * dx + dy * dy < w * w) data[(y + dy) * 128 + x + dx] = 220;
        }
    }
    const atlas = document.createElement('canvas');
    atlas.width = 512;
    atlas.height = 512;
    const brush = atlas.getContext('2d');
    const pixels = brush.createImageData(512, 512);
    const texture = new Uint8Array(512 * 512);
    let src = 0;
    for (let frame = 0; frame < 16; frame++) {
      for (let pass = 0; pass < 4; pass++) {
        const dst = area - src;
        if (wasm) wasm.diffuse(src, dst);
        else
          for (let i = 129; i < 16255; i++) {
            const p = i + src,
              v = data[p];
            data[dst + i] =
              v +
              Math.trunc(
                ((data[p - 1] +
                  data[p + 1] +
                  data[p - 128] +
                  data[p + 128] -
                  4 * v) *
                  (1 + (data[area * 2 + i] & 7))) /
                  32,
              );
          }
        src = dst;
      }
      for (let i = 0; i < area; i++) {
        const k =
          ((frame >> 2) * 128 + (i >> 7)) * 512 + (frame % 4) * 128 + (i % 128);
        texture[k] = data[src + i];
      }
    }
    // GPU 一次烘焙十六帧纸纹、渗边和积墨，战场不持有常驻 WebGL 上下文。
    const surface = document.createElement('canvas');
    surface.width = surface.height = 512;
    const gl = surface.getContext('webgl2', { antialias: false, depth: false });
    atlas.dataset.engine = wasm ? 'Wasm' : 'JS';
    try {
      if (!gl) throw new Error('WebGL2 unavailable');
      const program = gl.createProgram();
      function shader(type, source) {
        const part = gl.createShader(type);
        gl.shaderSource(part, source);
        gl.compileShader(part);
        if (!gl.getShaderParameter(part, gl.COMPILE_STATUS))
          throw new Error(gl.getShaderInfoLog(part));
        gl.attachShader(program, part);
      }
      shader(
        gl.VERTEX_SHADER,
        `#version 300 es
        void main(){
          vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
          gl_Position=vec4(p*2.-1.,0.,1.);
        }`,
      );
      shader(
        gl.FRAGMENT_SHADER,
        `#version 300 es
        precision highp float;
        uniform sampler2D ink;
        out vec4 outColor;
        float hash(vec2 p){
          vec3 v=fract(p.xyx*vec3(.1031,.1030,.0973));
          v+=dot(v,v.yzx+33.33);
          return fract((v.x+v.y)*v.z);
        }
        float noise(vec2 p){
          vec2 f=fract(p);vec2 b=floor(p);f=f*f*(3.-2.*f);
          return mix(mix(hash(b),hash(b+vec2(1,0)),f.x),mix(hash(b+vec2(0,1)),hash(b+1.),f.x),f.y);
        }
        void main(){
          vec2 uv=vec2(gl_FragCoord.x,512.-gl_FragCoord.y);
          vec2 p=mod(uv,128.);
          float grain=hash(p);
          float wet=noise(p*.085)*.62+noise(p*.26)*.26+grain*.12;
          vec2 drift=vec2(wet-.5,noise(p*.12)-.5);
          float m=texture(ink,(uv+drift*9.)/512.).r;
          float rim=1.-smoothstep(.02,.19,abs(m-.25));
          float a=clamp(pow(m,.62)*(.42+.5*wet)+rim*.19+grain*m*.16,0.,1.);
          vec3 pigment=mix(vec3(.29,.39,.39),vec3(.06,.12,.13),smoothstep(.14,.91,m));
          outColor=vec4(pigment*a,a);
        }`,
      );
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        512,
        512,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        texture,
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR)
        throw new Error('ink draw failed');
      brush.drawImage(surface, 0, 0);
      atlas.dataset.engine += '+WebGL2';
    } catch (error) {
      if (gl) console.warn('[斗法光影] 墨纹转为软件绘制', error);
      for (let i = 0; i < texture.length; i++) {
        pixels.data.set(
          [32, 55, 56, Math.sqrt(texture[i] / 255) * (145 + random() * 90)],
          i * 4,
        );
      }
      brush.putImageData(pixels, 0, 0);
    } finally {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    }
    return atlas;
  }
  function wash(g, x, y, w, h, t, alpha) {
    inkAtlas ??= bakeInk();
    const i = Math.min(15, Math.max(0, Math.floor(t * 16)));
    g.save();
    g.globalAlpha *= alpha;
    g.drawImage(
      inkAtlas,
      (i % 4) * 128,
      (i >> 2) * 128,
      128,
      128,
      x - w / 2,
      y - h / 2,
      w,
      h,
    );
    g.restore();
  }

  function scatter(length, width, bend, color) {
    for (let i = 0; i < 28; i++) {
      const u = i / 27;
      spark(
        ctx,
        (u - 0.5) * length,
        Math.sin(i * 37) * width * 0.46 + bend * u * (1 - u),
        2 + (i % 4),
        color,
        0.7,
      );
    }
  }
  const sprites = new Map();
  function spark(g, x, y, r, color, opacity = 1) {
    let sprite = sprites.get(color);
    if (!sprite) {
      sprite = document.createElement('canvas');
      sprite.width = sprite.height = 48;
      const brush = sprite.getContext('2d');
      const light = brush.createRadialGradient(24, 24, 0, 24, 24, 24);
      light.addColorStop(0, '#ffffee');
      light.addColorStop(0.18, color);
      light.addColorStop(0.45, color + '95');
      light.addColorStop(1, color + '00');
      brush.fillStyle = light;
      brush.fillRect(0, 0, 48, 48);
      sprites.set(color, sprite);
    }
    const alpha = g.globalAlpha;
    g.globalAlpha = alpha * opacity;
    g.drawImage(sprite, x - r, y - r, 2 * r, 2 * r);
    g.globalAlpha = alpha;
  }

  const iceBlock = new Path2D(
    'M-23 -16 L-16 -23 L17 -23 L23 -17 L23 16 L16 23 L-17 23 L-23 16Z',
  );
  const iceFaces = [
    ['#ecf3ebbf', 'M-23 -16 L-16 -23 H17 L23 -17 L15 -15 L-15 -14Z'],
    ['#79908c99', 'M-23 -16 L-15 -14 L-17 14 L-23 16Z'],
    ['#6d919380', 'M23 -17 L15 -15 L17 14 L23 16Z'],
    ['#415c627a', 'M-23 16 L-17 14 L17 14 L23 16 L16 23 H-17Z'],
    [
      '#e8ffffaf',
      'M-23 -16 L-9 -22 L-17 -10 L-20 5Z M23 16 L13 22 L16 9Z M-17 14 L-8 20 L-21 16Z',
    ],
  ].map(([color, path]) => [color, new Path2D(path)]);
  function frozen(g, time) {
    g.save();
    g.lineJoin = 'round';
    g.clip(iceBlock);
    const frost = g.createLinearGradient(0, -22, 0, 22);
    frost.addColorStop(0, '#b5cec5c0');
    frost.addColorStop(0.43, '#a5c3bd42');
    frost.addColorStop(1, '#567b8290');
    g.fillStyle = frost;
    g.fill(iceBlock);
    for (const [color, path] of iceFaces) {
      g.fillStyle = color;
      g.fill(path);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      spark(
        g,
        Math.cos(a) * 21,
        Math.sin(a) * 21,
        3.8,
        '#edffff',
        0.55 + 0.4 * Math.sin(time * 3 + i),
      );
    }
    g.rotate(0.5);
    g.fillStyle = '#ffffff52';
    g.fillRect(((time * 23) % 86) - 43, -35, 5, 70);
    g.restore();
  }

  function silence(g, time) {
    wash(g, 0, 1, 30, 18, 0.4, 0.44);
    printInk(g, 10, 0, 0, 24, 18 + Math.sin(time * 3));
    g.save();
    g.rotate(-0.33);
    g.fillStyle = '#963b2cca';
    g.fill(new Path2D('M-10 -1 Q-3 -3 11 -1 L6 1 L9 2 Q0 0 -10 1'));
    g.restore();
  }

  const phaseArt = new Map([
    ['guanghan.status.new', [0.2, 0]],
    ['guanghan.status.waxing', [0.53, Math.PI]],
    ['guanghan.status.full', [1, 0]],
    ['guanghan.status.waning', [0.53, 0]],
  ]);
  const frozenStatus =
    /冰封|冰冻|冻结|月凝|freeze|frost|(?:guanghan|wuxiang)\.status\.ice/i;
  const iceBarrier = (id) =>
    id === 'guanghan.barrier.ice' || id === 'wuxiang.barrier.ice';
  function drawAura(g, kinds, time, starts, pet) {
    const { sin, cos, PI } = Math;
    const turn = PI * 2;
    g.setTransform(
      g.canvas.width / 56,
      0,
      0,
      g.canvas.height / 56,
      g.canvas.width / 2,
      g.canvas.height / 2,
    );
    g.clearRect(-28, -28, 56, 56);
    g.lineCap = 'round';
    const density = kinds.length > 2 ? 0.65 : 1;
    for (const kind of kinds) {
      g.save();
      if (phaseArt.has(kind)) {
        const [light, angle] = phaseArt.get(kind);
        moon(g, -15, -15 + sin(time * 2), 10, light, angle);
        g.restore();
        continue;
      }
      if (kind === 'beastForm') {
        apparition(g, 0, -6, 4, 44, 0.27 + 0.07 * Math.sin(time * 3), pet);
        g.restore();
        continue;
      }
      if (negative.has(kind)) {
        const age = starts?.has(kind)
          ? Math.max(0, time - starts.get(kind))
          : time;
        statusInk(g, kind, age, density);
        g.restore();
        continue;
      }
      const color = colors[kind];
      g.globalAlpha = kinds.length > 2 ? 0.82 : 1;
      const angle = time * 1.45;
      if (kind === 'shield') {
        // 半透明穹顶只在边缘积色，保留肖像中心。
        const r = 21 + sin(time * 3) * 0.8;
        const glass = g.createRadialGradient(0, 0, 9, 0, 0, r + 4);
        glass.addColorStop(0, '#00eaff00');
        glass.addColorStop(0.58, '#21bce746');
        glass.addColorStop(0.77, '#0077bfba');
        glass.addColorStop(0.82, '#caffffed');
        glass.addColorStop(1, '#008ce300');
        g.fillStyle = glass;
        g.fillRect(-26, -26, 52, 52);
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 13; j++) {
            const a = angle + (i * turn) / 3 - j * 0.056;
            spark(
              g,
              r * cos(a),
              r * sin(a),
              5.1 - j * 0.27,
              j ? '#13bfff' : '#c4ffff',
              1 - j / 14,
            );
          }
        }
      } else if (kind === 'shock') {
        for (const side of [-1, 1])
          lightning(
            g,
            side * 11,
            -18,
            side * 16,
            19,
            time * 7 + side,
            '#5159bd',
            1.15,
          );
      } else if (kind === 'frost') {
        frozen(g, time);
      } else if (kind === 'seal') {
        g.translate(7, 10 + Math.sin(time * 3));
        silence(g, time);
      } else {
        const fire = kind === 'fire',
          poison = kind === 'poison',
          down = kind === 'harm';
        const count = Math.ceil((fire ? 30 : 18) * density);
        for (let i = 0; i < count; i++) {
          const p =
            (time * (fire ? 1.1 : 0.46) * (1 + (i % 4) * 0.1) + i * 0.618) % 1;
          const alpha = sin(PI * p);
          const side = i % 2 ? 1 : -1;
          const y = fire
            ? 22 - p * (16 + (i % 13))
            : (down ? 1 : -1) * (p - 0.5) * 46;
          const x = fire
            ? side * ((i * 7) % 22) + sin(8 * p + i) * 2
            : side *
              (Math.sqrt(Math.max(0, 400 - y * y)) +
                (i % 5) -
                2 +
                2 * sin(6 * p + i));
          const r = 2.8 + (i % 4) * 0.85;
          if (poison) {
            spark(g, x, y, r * 1.7, '#84c900', alpha * 0.62);
            g.fillStyle = '#669e0ac9';
            g.beginPath();
            g.arc(x, y, r * alpha * 0.52, 0, turn);
            g.fill();
            spark(g, x - 0.5, y - 0.8, 1.5, '#eaff80', alpha);
          } else if (fire) {
            spark(g, x, y, 7.5 * (1 - p) + 2, '#ed3506', alpha);
            spark(g, x, y + 1, r, '#ffbb13', alpha);
          } else {
            spark(g, x, y, r * 1.3, color, alpha);
            g.save();
            g.translate(x, y);
            g.globalAlpha *= alpha;
            if (down) g.rotate(PI);
            g.fillStyle = down
              ? '#c01143'
              : kind === 'heal'
                ? '#17c784'
                : '#ffb00c';
            g.beginPath();
            g.moveTo(0, -3);
            g.lineTo(1.4, 1);
            g.lineTo(0, 2);
            g.lineTo(-1.4, 1);
            g.fill();
            g.fillStyle = '#fffdd0';
            g.fillRect(-0.55, -1, 1.1, 1.8);
            g.restore();
          }
        }
      }
      g.restore();
    }
  }

  // 事件分类用于瞬时反馈，头像的具体动作由 statusInk 按 ID 绘制。
  const negative = new Map([
    ['combat.training.status.control', ['seal']], // 封印神通
    ['combat.training.status.debuff', ['harm']], // 训练衰弱
    ['combat.training.status.dot', ['fire']], // 训练灼伤
    ['breakthrough.rift-exposed', ['fracture']], // 法环裂隙
    ['breakthrough.empty-casket', ['curse']], // 空匣执念
    ['duel.opening', ['fracture']], // 收势破绽
    ['enemy.seal', ['seal']], // 禁术
    ['enemy.armor-break', ['fracture']], // 裂甲
    ['enemy.slow-strike', ['vine']], // 缚足
    ['tower.exposed', ['fracture']], // 破绽
    ['tower.bound', ['seal']], // 缚梦
    ['exorcism.taint', ['poison']], // 祟气
    ['exorcism.corrosion.mark', ['poison']], // 祟蚀
    ['exorcism.sap', ['vine']], // 藤刺
    ['exorcism.parasite', ['vine']], // 寄生
    ['exorcism.exposed', ['fracture']], // 破绽
    ['exorcism.soul-wound', ['curse']], // 灵损
    ['exorcism.rot', ['poison']], // 腐气
    ['exorcism.blood-rot', ['poison']], // 血毒
    ['exorcism.bound', ['seal']], // 缚梦
    ['exorcism.debt', ['curse']], // 收债
    ['exorcism.debt-lite', ['curse']], // 收债
    ['beast.poison.status', ['poison']], // 中毒
    ['beast.advanced-poison.status', ['poison']], // 中毒
    ['beast.mind-shatter.status', ['shock']], // 灵息震乱
    ['beast.eightfold-flame.physicalAtk', ['fire']], // 焰蚀·削攻
    ['beast.eightfold-flame.physicalDef', ['fire']], // 焰蚀·削防
    ['beast.eightfold-flame.speed', ['fire']], // 焰蚀·迟滞
    ['beast.eightfold-flame.spirit', ['fire']], // 焰蚀·扰灵
    ['bailu.status.soul', ['seal']], // 失魂
    ['bailu.status.still', ['seal']], // 定身
    ['bailu.status.confusion', ['seal']], // 乱神
    ['bailu.status.memory', ['seal']], // 失念
    ['daleiyin.status.bell', ['shock']], // 春雷余响
    ['daleiyin.status.strong_bell', ['shock']], // 春雷余响
    ['daleiyin.status.rest', ['harm']], // 调息
    ['jiujie.status.tribulation_mark', ['shock']], // 劫痕
    ['jiujie.status.severed_meridians', ['bleed']], // 断脉
    ['guanghan.status.mark', ['curse']], // 月刃标记
    ['guanghan.status.ice', ['frost']], // 月凝
    ['wuxiang.status.ice', ['frost']], // 冰封
    ['wuxiang.status.ice_spender', ['frost']], // 冰封
    ['wuxiang.status.ice_followup', ['frost']], // 冰封
    ['wuxiang.status.fire_mark', ['fire']], // 火纹
    ['tianyan.status.bind', ['vine']], // 森罗缚
    ['tianyan.status.weaken', ['bleed']], // 山河压伤
    ['tianyan.status.seal', ['harm']], // 截流
    ['tianyan.status.foundation_break', ['fracture']], // 裂土
    ['tianyan.status.melt', ['fire']], // 熔锋
    ['tianyan.status.refuse', ['fracture']], // 拒护
    ['tianyan.status.rest', ['seal']], // 归元调息
    ['youdu.status.poison', ['poison']], // 魂毒
    ['youdu.status.poison_mana', ['poison']], // 魂毒·蚀灵
    ['youdu.status.siphon', ['curse']], // 摄魂
    ['youdu.status.stealth_lock', ['harm']], // 幽影遁间隔
    ['youdu.status.soul_seal', ['curse']], // 死亡禁锢
    ['youdu.status.sacrifice_lock', ['curse']], // 舍命·死亡禁锢
    ['lingxiao.status.wound', ['bleed']], // 重创
    ['lingxiao.status.wound_heavy', ['bleed']], // 重创
    ['lingxiao.status.wound_short', ['bleed']], // 重创
    ['wanqiao.status.recovery', ['seal']], // 调息
    ['xiaoyue.status.seal', ['seal']], // 镇形
    ['xiaoyue.status.slow', ['slow']], // 镇形迟滞
    ['dao_equipment.status.lianfeng', ['harm']], // 镇岳印
    ['dao_equipment.status.lianfengyin', ['harm']], // 消兵化锋
    ['dao_equipment.status.liejia', ['fracture']], // 裂甲诀
    ['dao_equipment.status.liejiayin', ['fracture']], // 裂甲术
    ['dao_equipment.status.fuying', ['slow']], // 凝滞术
    ['dao_equipment.status.fuyingyin', ['slow']], // 元磁重域
    ['dao_equipment.status.jifa', ['curse']], // 抑灵咒
    ['dao_equipment.status.kurong', ['curse']], // 蚀灵咒
    ['hunt.demon.mark', ['curse']], // 魔眼标记
  ]);
  // 每个状态从首次出现开始计时，入场只播放一次。动作以头像中心为原点，脚下为 y=20。
  // 内嵌项目已有的水墨图腾裁片，避免战斗时请求资源。
  const paintings = new Image();
  paintings.src =
    'data:image/webp;base64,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';
  function printInk(g, index, x, y, w, h, opacity = 1) {
    if (!paintings.naturalWidth) return;
    g.save();
    g.globalAlpha *= opacity;
    g.drawImage(
      paintings,
      (index % 7) * 96,
      Math.floor(index / 7) * 96,
      96,
      96,
      x - w / 2,
      y - h / 2,
      w,
      h,
    );
    g.restore();
  }
  const silhouettes = new Map();
  function statusInk(g, id, time, density = 1) {
    const { sin, cos } = Math,
      beat = sin(time * 3.8),
      p = time % 1;
    const enter = Math.min(1, time / 0.46),
      rise = 1 - (1 - enter) ** 3;
    const ink = '#38302a',
      steel = '#726d61',
      red = '#a43b32',
      gold = '#c79a51',
      paper = '#ffedbf',
      jade = '#434e3c',
      purple = '#645379';
    function path(d, color) {
      if (!silhouettes.has(d)) silhouettes.set(d, new Path2D(d));
      const pigment = g.createLinearGradient(-6, -6, 6, 6);
      pigment.addColorStop(0, color);
      pigment.addColorStop(0.38, '#443931b0');
      pigment.addColorStop(0.54, color);
      pigment.addColorStop(1, '#3c352984');
      g.fillStyle = pigment;
      g.fill(silhouettes.get(d), 'evenodd');
    }
    function place(x, y, rotate, scale, draw) {
      g.save();
      g.translate(x, y);
      g.rotate(rotate);
      g.scale(scale, scale);
      draw();
      g.restore();
    }
    function oval(x, y, w, h, color, angle = 0) {
      g.fillStyle = color;
      g.beginPath();
      g.ellipse(x, y, w, h, angle, 0, 2 * Math.PI);
      g.fill();
    }
    function mirrored(draw) {
      for (const sign of [-1, 1]) {
        g.save();
        g.scale(sign, 1);
        draw(sign);
        g.restore();
      }
    }
    function shard(x, y, r, color) {
      place(x, y, r, 1, () => path('M-3 -3 L4 -1 L-1 4Z', color));
    }
    function drop(x, y, color, size = 1) {
      place(x, y, 0, size, () => {
        path('M0 -7 C-2 -3 -7 4 0 5 C7 4 2 -3 0 -7', color);
        oval(-1.4, 1, 0.7, 1.6, paper);
      });
    }
    function leaf(x, y, a, s = 1) {
      place(x, y, a, s, () => {
        path('M0 0 Q-3 -9 10 -10 Q10 -1 0 0', jade);
        path('M0 0 L10 -10 Q9 -2 0 0', '#79805a');
      });
    }
    function armor(style) {
      // 错开两片护甲，断面沿原画的斜向留白分开。
      const split = Math.min(1, Math.max(0, (enter - 0.23) * 2.8));
      const r = style === 2 ? 18 : 15;
      place(0, 9, style === 1 ? -0.35 : 0, 1, () => {
        for (const side of [-1, 1]) {
          g.save();
          const gap = split * (2.3 + 0.55 * beat);
          g.translate(side * gap, side * gap * 0.84);
          g.rotate(side * 0.13 * split);
          g.beginPath();
          g.moveTo(-r, r);
          g.lineTo(r, -r);
          g.lineTo(side * r, side * r);
          g.closePath();
          g.clip();
          printInk(g, 0, 0, 0, 2 * r, 2 * r);
          g.restore();
        }
        if (style === 1) printInk(g, 7, -10, -7, 10, 16);
        if (style === 3) fire(0, 12, 0.8);
        if (style === 4) printInk(g, 10, 7, -6, 18, 13);
        if (split < 1) spark(g, 0, 0, 13, paper, 1 - split);
      });
    }
    function roots(tall, thorns = false) {
      wash(g, 0, 19, 54, 10, enter, 0.45);
      mirrored((side) => {
        g.translate(0, 21);
        g.scale(1 - 0.12 * rise, (tall ? 1.85 : 1) * (0.1 + 0.9 * rise));
        g.rotate(0.05 * sin(time * 3 + side));
        path(
          'M-12 -9 Q-5 1 12 -6 Q15 -13 22 -18 Q14 -17 10 -9 Q-1 -6 -12 -9',
          '#45473c',
        );
        path('M-17 -5 Q5 -1 13 -11 Q6 -4 0 -3 Q-13 -2 -17 -5', '#7e8057');
        leaf(14, -13, 0.2 * beat, 0.74);
        leaf(11, -8, -1.1, 0.53);
        if (thorns)
          for (let i = 0; i < 3; i++) shard(6 + i * 4, -4 - i * 4, 0.35, red);
      });
      printInk(g, 1, 0, 13, 30 + beat, 21, 0.79);
    }
    function fire(x, y, s) {
      printInk(g, 5, x, y - 7 * s, 24 * s, (19 + beat * 3) * s, 0.9);
    }
    function eye(x, y, s) {
      printInk(
        g,
        2,
        x,
        y,
        32 * s,
        (5 + 19 * Math.min(1, Math.abs(cos(time * 1.7)) * 4)) * s,
      );
    }
    function spirit(x, y, s) {
      place(x, y, 0.14 * beat, s, () => {
        wash(g, 0, 1, 21, 32, p, 0.38);
        printInk(g, 4, 0, 0, 17, 26, 0.85);
      });
    }
    function coin(x, y, a) {
      place(x, y, a, 0.9, () => {
        oval(0, 0, 7, 7, '#674726');
        oval(0, -1, 6, 6, gold);
        g.fillStyle = '#624021';
        g.fillRect(-2, -3, 4, 4);
        oval(-3, -4, 2, 0.9, paper, -0.65);
      });
    }
    function bell(x, y, s) {
      place(x, y, 0.32 * sin(time * 6), s, () => printInk(g, 3, 0, 0, 23, 25));
    }
    function peak(y, s) {
      wash(g, 0, y - 3, 59, 18, p, 0.36);
      printInk(g, 6, 0, y - 5, 44 * s, 24 * s);
    }
    function blade(x, y, a, broken) {
      place(x, y, a + Math.PI, 1, () => {
        for (const side of [-1, 1]) {
          g.save();
          g.translate(side * rise * 2, side * (1 + beat));
          g.rotate(side * 0.17);
          g.beginPath();
          g.rect(-13, 0, 26, side * 19);
          g.clip();
          printInk(g, 7, 0, 0, 21, 32);
          g.restore();
        }
      });
    }
    function lock(x, y, c) {
      place(x, y, 0.12 * beat, 0.85, () => {
        path('M-7 0 V-6 A7 7 0 0 1 7 -6 V0 H4 V-6 A4 4 0 0 0 -4 -6 V0Z', ink);
        path('M-10 -3 H10 V10 H-10Z', c);
        path('M-10 -3 H10 V0 H-10Z', gold);
        oval(0, 3, 2, 2, paper);
        g.fillStyle = paper;
        g.fillRect(-1, 3, 2, 4);
      });
    }
    function hourglass(x, y) {
      place(x, y, 0.15 * beat, 0.94, () => {
        path('M-8 -11 H8 L2 0 L8 11 H-8 L-2 0Z', ink);
        path('M-5 -9 H5 L0 0Z', paper);
        path('M-5 9 H5 L0 0Z', '#b9d0ce');
        oval(0, 8 - p * 2, 4, 1 + p * 2, gold);
        oval(0, p * 7, 1, 1, gold);
      });
    }
    function crescent(x, y, s) {
      moon(g, x, y, 10 * s, 0.29, 0.24 * beat);
    }
    function wound(n) {
      if (id.startsWith('lingxiao.'))
        jian(g, 0, 7, 39, -0.75 + 0.08 * beat, p, 1);
      for (let i = 0; i < n; i++)
        place(6 * i - 5, 7 + i * 2, -0.24, 0.86, () => {
          path('M-10 11 L-2 -3 L-3 0 L10 -10 L2 4 L4 0Z', red);
          drop(-5, 8 + 8 * ((p + i * 0.29) % 1), red, 0.47);
        });
    }
    function blossom(y) {
      lotus(g, 0, y + 2, 31, 0.72 + 0.22 * beat, false);
    }
    function vapour(x, y, hue, n) {
      for (let i = 0; i < n; i++) {
        const q = (time * 0.63 + i * 0.413) % 1,
          xx = x + sin(i * 7 + q * 4) * 14,
          yy = y - q * 25;
        spark(g, xx, yy, 7, hue, 0.68 * sin(q * Math.PI));
        g.save();
        g.globalAlpha *= sin(q * Math.PI);
        oval(xx, yy, 2.6 - q, 2.6 - q, hue + 'ae');
        oval(xx - 1, yy - 1, 0.65, 0.8, '#ecffbf');
        g.restore();
      }
    }
    function claw(x, y) {
      place(x, y, 0.11 * beat, 1, () => printInk(g, 11, 0, 0, 21, 20));
    }
    g.save();
    g.globalAlpha *= density * (0.84 + 0.09 * cos(time * 2));
    g.translate(0, 2);
    g.scale(0.9, 0.9);
    switch (id) {
      case 'combat.training.status.control': // 封印神通
        silence(g, time);
        break;
      case 'combat.training.status.debuff': // 训练衰弱
        place(-2, 12, 0.16 * beat, 0.61, () => {
          brush(g, 'M-3 13Q5 -8 -16 -17Q6 -14 0 14Z', jade);
          leaf(-14, -13, 0.58, 0.93);
          leaf(0, -2, 1.71, 0.86);
        });
        leaf(14, 4 + 15 * p, 2 + p, 0.72);
        wash(g, 0, 20, 33, 10, p, 0.5);
        break;
      case 'combat.training.status.dot': // 训练灼伤
        fire(0, 22, 1.4);
        break;
      case 'breakthrough.rift-exposed': // 法环裂隙
        mirrored(() => {
          chain(g, 5 + beat, 19, -0.91, 4, time);
          chain(g, 17, -3, -2.16, 4, time);
        });
        lightning(g, 7, -20, -4, 19, time * 4, '#927039', 1.2);
        break;
      case 'breakthrough.empty-casket': // 空匣执念
        place(0, 13, 0, 1, () => {
          brush(
            g,
            'M-17 -6L-10 -10H17L14 7 -11 9Z M-13 -5L-8 -8H13L9 -4Z',
            '#583226',
            '#ad7d45',
            '#3d221b',
          );
          brush(g, 'M-2 -4H4V3H-2Z', '#693a18', '#efc564', '#694126');
          place(-15, -6, -0.56 + 0.1 * beat, 1, () =>
            brush(g, 'M0 0L1 -5 29 -7 32 -1Z', '#522f14', '#ddad59', '#231c14'),
          );
        });
        spirit(1, 5 - 15 * p, 0.75);
        break;
      case 'duel.opening': // 收势破绽
        blade(10, 7 + beat, 0.95, true);
        shard(-12, 11 + beat, 0.1, red);
        break;
      case 'enemy.seal': // 禁术
        lock(-12, 10, purple);
        place(10, 3, 0, 0.86, () => silence(g, time));
        break;
      case 'enemy.armor-break': // 裂甲
        armor(0);
        break;
      case 'enemy.slow-strike': // 缚足
        roots(false);
        break;
      case 'tower.exposed': // 破绽
        armor(2);
        eye(0, 10, 0.52);
        break;
      case 'tower.bound': // 缚梦
        crescent(-11, -6 + beat, 1);
        lock(7, 11, purple);
        break;
      case 'exorcism.taint': // 祟气
        mirrored((s) =>
          spirit(
            16,
            12 - 12 * ((time * 0.6 + s * 0.26 + 1) % 1),
            0.78,
            '#5c6855cf',
          ),
        );
        break;
      case 'exorcism.corrosion.mark': // 祟蚀
        eye(5, 7, 0.93);
        vapour(0, 20, '#697e36', 8);
        break;
      case 'exorcism.sap': // 藤刺
        roots(false, true);
        break;
      case 'exorcism.parasite': // 寄生
        leaf(7, 8, 0.12 * beat, 1.2);
        drop(7, 13, jade, 0.94);
        leaf(5, 8, -1.6, 0.82);
        break;
      case 'exorcism.exposed': // 破绽
        mirrored(() => {
          shard(13 + beat, 14, -0.4, ink);
          shard(17, 4 + beat, 1, red);
        });
        wound(1);
        break;
      case 'exorcism.soul-wound': // 灵损
        printInk(g, 9, 10, 6 + beat, 23, 27);
        drop(8, 12 + 10 * p, purple, 0.69);
        break;
      case 'exorcism.rot': // 腐气
        wash(g, 0, 16, 54, 21, p, 0.54);
        vapour(1, 21, '#7e8932', 11);
        leaf(12, 14, 1.7 + beat * 0.3, 0.67);
        break;
      case 'exorcism.blood-rot': // 血毒
        vapour(0, 20, '#823b27', 7);
        drop(-8, 7 + beat, red, 1.2);
        drop(7, 12 - beat, jade, 0.88);
        break;
      case 'exorcism.bound': // 缚梦
        spirit(-11, -7 + beat, 0.9, purple);
        lock(6, 10, ink);
        break;
      case 'exorcism.debt': // 收债
        for (let j = -1; j <= 1; j++)
          coin(j * 11, 11 + beat * j, j * 0.3 + time);
        break;
      case 'exorcism.debt-lite': // 收债
        coin(9, 8 + beat, time);
        break;
      case 'beast.poison.status': // 中毒
        vapour(0, 20, '#639832', 10);
        drop(10, 10 + beat, '#588032', 1.2);
        break;
      case 'beast.advanced-poison.status': // 中毒
        vapour(0, 20, '#438d37', 14);
        mirrored(() => drop(14, 9 + beat, '#667e30', 1));
        spirit(0, 12, 0.86);
        break;
      case 'beast.mind-shatter.status': // 灵息震乱
        place(0, 10, 0.16 * beat, 1, () => {
          printInk(g, 9, 0, 0, 27 + 3 * beat, 26);
          lightning(g, 2, -13, -3, 11, time * 6, '#7146ac', 1.23);
        });
        break;
      case 'beast.eightfold-flame.physicalAtk': // 焰蚀·削攻
        blade(7, 6, 0.46, true);
        fire(9, 18, 0.82);
        break;
      case 'beast.eightfold-flame.physicalDef': // 焰蚀·削防
        armor(3);
        break;
      case 'beast.eightfold-flame.speed': // 焰蚀·迟滞
        hourglass(-9, 10);
        fire(-8, 21, 0.82);
        break;
      case 'beast.eightfold-flame.spirit': // 焰蚀·扰灵
        eye(4, 4, 0.8);
        fire(6, 18, 0.93);
        break;
      case 'bailu.status.soul': // 失魂
        spirit(-12, 4 - 14 * p, 0.8);
        talisman(g, 10, 10, 0.57, '魂', 1);
        break;
      case 'bailu.status.still': // 定身
        talisman(g, 0, 11, 0.74, '定', 1);
        chain(g, -19, 18, -0.14, 7, time);
        break;
      case 'bailu.status.confusion': // 乱神
        eye(-10, -9, 0.7);
        place(10, 10, 0.27 * beat, 1, () => talisman(g, 0, 0, 0.59, '乱', 1));
        break;
      case 'bailu.status.memory': // 失念
        talisman(g, 10, 9, 0.63, '忘', 1);
        wash(g, 12 * beat, 11, 36, 19, p, 0.77);
        break;
      case 'daleiyin.status.bell': // 春雷余响
        bell(13, 4, 1);
        break;
      case 'daleiyin.status.strong_bell': // 春雷余响
        mirrored((s) => bell(14, 4 + s * beat * 4, 0.95));
        break;
      case 'daleiyin.status.rest': // 调息
        blossom(14 + beat, '#a87565');
        break;
      case 'jiujie.status.tribulation_mark': // 劫痕
        wash(g, 10, -10, 29, 15, 0.8, 0.71);
        lightning(g, 13, -13, 8, 19, time * 4, '#5148c1', 1.85);
        spark(g, 9, 12, 8, '#6f62ca', 0.65 + 0.25 * beat);
        break;
      case 'jiujie.status.severed_meridians': // 断脉
        mirrored(() => lightning(g, 17, -12, 5, 12, time * 7, '#874289', 1.34));
        wound(1);
        break;
      case 'guanghan.status.mark': // 月刃标记
        crescent(10, 5 + beat, 1.31);
        place(6, 10, -0.32 + beat * 0.21, 0.49, () => lunarBlade(g, 0, 0, 0));
        break;
      case 'guanghan.status.ice': // 月凝
        frozen(g, time);
        crescent(-12, 5 + beat, 0.9);
        break;
      case 'wuxiang.status.ice': // 冰封
        frozen(g, time);
        break;
      case 'wuxiang.status.ice_spender': // 冰封
        frozen(g, time);
        blossom(12 + beat, steel);
        break;
      case 'wuxiang.status.ice_followup': // 冰封
        frozen(g, time);
        mirrored(() => shard(15, 12 + beat, 0.2, paper));
        break;
      case 'wuxiang.status.fire_mark': // 火纹
        mirrored(() => fire(13, 12 + beat, 0.9));
        break;
      case 'tianyan.status.bind': // 森罗缚
        roots(true);
        break;
      case 'tianyan.status.weaken': // 山河压伤
        peak(-2 + 5 * rise + beat, 1);
        wound(1);
        break;
      case 'tianyan.status.seal': // 截流
        mirrored(() =>
          place(12 + beat, 13, 0, 0.52, () => sweptWater(g, 0, 0, p, -1, 42)),
        );
        break;
      case 'tianyan.status.foundation_break': // 裂土
        mirrored(() =>
          place(11 + beat, 15, 0.2 * beat, 0.65, () =>
            printInk(g, 6, 0, 0, 26, 27),
          ),
        );
        wash(g, 0, 23, 52, 12, p, 0.49);
        break;
      case 'tianyan.status.melt': // 熔锋
        blade(8, 4, 0.3, false);
        drop(13, 10 + 10 * p, '#d27523', 0.72);
        fire(6, 9, 0.56);
        break;
      case 'tianyan.status.refuse': // 拒护
        armor(4);
        break;
      case 'tianyan.status.rest': // 归元调息
        blossom(13 + beat, steel);
        lock(10, -3, gold);
        break;
      case 'youdu.status.poison': // 魂毒
        spirit(11, 8 + beat, 0.93, jade);
        drop(-10, 11 + beat, purple, 0.79);
        break;
      case 'youdu.status.poison_mana': // 魂毒·蚀灵
        spirit(-12, 6 + beat, 0.92, purple);
        drop(11, 6 + 14 * p, steel, 0.95);
        break;
      case 'youdu.status.siphon': // 摄魂
        spirit(16 * rise, 8 - 20 * p, 0.96, purple);
        oval(12, 16, 10, 3, ink);
        break;
      case 'youdu.status.stealth_lock': // 幽影遁间隔
        crescent(-11, -6, 0.94);
        hourglass(9, 11);
        break;
      case 'youdu.status.soul_seal': // 死亡禁锢
        place(8, 6, 0, 0.87, () => lamp(g, 0, 0, time));
        chain(g, -11, 2, 0.46, 7, time);
        chain(g, -12, 19, -0.54, 7, time);
        break;
      case 'youdu.status.sacrifice_lock': // 舍命·死亡禁锢
        place(-9, 7, 0, 0.86, () => lamp(g, 0, 0, time));
        chain(g, -23, 15, -0.28, 6, time);
        drop(10, 9 + beat, red, 1);
        break;
      case 'lingxiao.status.wound': // 重创
        wound(2);
        break;
      case 'lingxiao.status.wound_heavy': // 重创
        wound(3);
        drop(-12, 11 + beat, red, 0.93);
        break;
      case 'lingxiao.status.wound_short': // 重创
        wound(1);
        break;
      case 'wanqiao.status.recovery': // 调息
        place(0, 11, 0.13 * beat, 0.61, () => instrument(g, '飞流吟', time));
        breeze(g, 0, 17, 31, p, 0.13);
        break;
      case 'xiaoyue.status.seal': // 镇形
        claw(0, 4 + beat);
        lock(0, 14, red);
        break;
      case 'xiaoyue.status.slow': // 镇形迟滞
        claw(-10, 12 + beat);
        hourglass(10, 9);
        break;
      case 'dao_equipment.status.lianfeng': // 镇岳印
        peak(-2 + beat, 0.88);
        talisman(g, 1, 10, 0.55, '山', 1);
        break;
      case 'dao_equipment.status.lianfengyin': // 消兵化锋
        mirrored(() => blade(11, 7 + beat, 0.68, true));
        break;
      case 'dao_equipment.status.liejia': // 裂甲诀
        armor(1);
        break;
      case 'dao_equipment.status.liejiayin': // 裂甲术
        armor(2);
        break;
      case 'dao_equipment.status.fuying': // 凝滞术
        hourglass(7, 7 + beat);
        oval(7, 20, 15, 2, steel);
        break;
      case 'dao_equipment.status.fuyingyin': // 元磁重域
        peak(20, 0.86);
        mirrored(() => {
          chain(g, 4, 15, -0.65 + beat * 0.24, 4, time);
          shard(14, 5 + 4 * beat, time, ink);
        });
        break;
      case 'dao_equipment.status.jifa': // 抑灵咒
        drop(3, 4 + beat, steel, 1);
        lock(3, 12, purple);
        break;
      case 'dao_equipment.status.kurong': // 蚀灵咒
        drop(-9, 8 + beat, purple, 1);
        leaf(4, 9, 1.4 + p, 0.9);
        break;
      case 'hunt.demon.mark': // 魔眼标记
        eye(0, -13, 1.17, red);
        break;
    }
    g.restore();
  }
  function auraKind(status) {
    if (phaseArt.has(status.id)) return status.id;
    if (status.id === 'xiaoyue.status.transform') return 'beastForm';
    if (negative.has(status.id)) return negative.get(status.id)[0];
    const name = status.name + ' ' + status.id;
    if (/中毒|魂毒|毒性|毒伤|瘴|poison|venom/i.test(name)) return 'poison';
    if (/感电|触电|引雷入体|电击|shock|electr/i.test(name)) return 'shock';
    if (/灼|燃烧|火纹|烧伤|burn/i.test(name)) return 'fire';
    if (frozenStatus.test(name)) return 'frost';
    if (status.importance === 'control' || /沉默|封印|禁言|silence/i.test(name))
      return 'seal';
    if (status.importance === 'harmful') return 'harm';
    if (/回春|持续治疗|再生|regen/i.test(name)) return 'heal';
    return 'buff';
  }

  // 每个头像一个小画布，所有头像共享计时，位置由头像容器跟随。
  const layers = new Map();
  let auraFrame = 0,
    lastPaint = 0;
  function animateAuras(now) {
    auraFrame = 0;
    if (document.hidden) return;
    if (now - lastPaint >= (layers.size >= 10 ? 49 : 33) || reduced.matches) {
      lastPaint = now;
      for (const [portrait, layer] of layers) {
        if (!portrait.isConnected) {
          layers.delete(portrait);
          layer.g.canvas.remove();
          continue;
        }
        drawAura(
          layer.g,
          layer.kinds,
          reduced.matches ? 0.75 : now / 1000,
          reduced.matches ? undefined : layer.starts,
          layer.pet,
        );
      }
    }
    if (layers.size && !reduced.matches)
      auraFrame = requestAnimationFrame(animateAuras);
  }
  function wakeAuras() {
    if (layers.size && !auraFrame && !document.hidden)
      auraFrame = requestAnimationFrame(animateAuras);
  }
  function updateAuras(units) {
    const live = new Set();
    for (const { unit, portrait } of units.values()) {
      if (unit.dead || unit.downed || unit.escaped) continue;
      const flags = new Set();
      for (const b of unit.barriers)
        if (b.current > 0) flags.add(iceBarrier(b.id) ? 'frost' : 'shield');
      for (const status of unit.statuses) {
        const kind = auraKind(status);
        if (kind === 'frost') flags.delete('frost');
        flags.add(negative.has(status.id) ? status.id : kind);
      }
      if (!flags.size) continue;
      live.add(portrait);
      let layer = layers.get(portrait);
      if (!layer) {
        const overlay = document.createElement('canvas');
        overlay.width = overlay.height = units.size >= 10 ? 88 : 112;
        overlay.setAttribute('aria-hidden', 'true');
        overlay.style.cssText =
          'position:absolute;pointer-events:none;inset:-13.5%;width:127%;height:127%;max-width:none';
        const g = overlay.getContext('2d');
        if (!g) continue;
        layer = { g, starts: new Map() };
        layers.set(portrait, layer);
      }
      if (layer.g.canvas.parentNode !== portrait)
        portrait.append(layer.g.canvas);
      // 同时冰冻、封印时让禁言气泡露在冰块外面。
      for (const id of [...flags])
        if (id === 'seal' || negative.get(id)?.[0] === 'seal') {
          flags.delete(id);
          flags.add(id);
        }
      for (const id of layer.starts.keys())
        if (!flags.has(id)) layer.starts.delete(id);
      for (const id of flags)
        if (!layer.starts.has(id))
          layer.starts.set(id, performance.now() / 1000);
      layer.pet = units.get(unit.id).pet;
      layer.kinds = [...flags];
      portrait.dataset.dyFx = layer.kinds.join(' ');
    }
    for (const [portrait, layer] of layers) {
      if (live.has(portrait)) continue;
      layer.g.canvas.remove();
      delete portrait.dataset.dyFx;
      layers.delete(portrait);
    }
    wakeAuras();
  }

  const colors = {
    bleed: '#b4092e',
    slow: '#6252ad',
    curse: '#8e1d90',
    fracture: '#c04c12',
    vine: '#398c20',
    fury: '#bd2017',
    cast: '#b17b24',
    slash: '#b23621',
    spell: '#694ac6',
    fixed: '#ad2763',
    fire: '#ea4814',
    frost: '#079bc4',
    shock: '#5155f1',
    poison: '#689414',
    heal: '#00975d',
    mana: '#247fe8',
    shield: '#008ca8',
    absorb: '#227ced',
    break: '#367b96',
    seal: '#9c36a3',
    harm: '#ad2643',
    buff: '#c58009',
    clean: '#17a89c',
    miss: '#617480',
    critical: '#ee810c',
    summon: '#138a84',
  };

  // 每招依次指定主图形、运动方式、图形数量（与伤害段数无关）、收势图形。
  const designs = new Map([
    ['捕捉', ['锁', '合', 6, '爪']],
    ['返血', ['血', '旋', 4, '盾']],
    ['燎原', ['火', '爆', 7, '叶']],
    ['五气归元·生', ['叶', '合', 5, '日']],
    ['五气归元·克', ['剑', '爆', 5, '日']],
    ['惊霆', ['雷', '冲', 3, '星']],
    ['裂土', ['岩', '爆', 4, '刃']],
    ['断枝', ['藤', '斩', 3, '剑']],
    ['魔临无间·心念', ['魂', '围', 9, '火']],
    ['朔风斩延长1回合', ['风', '升', 3, '冰']],
    ['余潮波及', ['浪', '爆', 4, '水']],
    ['飞燎', ['火', '冲', 3, '羽']],
    ['天人·追加', ['星', '落', 2, '剑']],
    ['裂云余响', ['音', '斩', 3, '风']],
    ['雷云覆野', ['雷', '围', 8, '风']],
    ['截流', ['刃', '斩', 3, '水']],
    ['雷厉', ['雷', '冲', 2, '符']],
    ['滋荣', ['叶', '升', 6, '莲']],
    ['凝露', ['水', '合', 3, '花']],
    ['断脉雷敕·劫尽', ['雷', '爆', 5, '符']],
    ['暗影迷心·追击迷心障', ['眼', '冲', 3, '冰']],
    ['蒸腾', ['水', '升', 6, '火']],
    ['烬垒', ['火', '围', 4, '盾']],
    ['无需调息', ['风', '升', 4, '莲']],
    ['熔锋', ['火', '斩', 1, '剑']],
    ['寂念溢出', ['莲', '爆', 2, '魂']],
    ['淬锋', ['剑', '升', 4, '岩']],
    ['索命', ['魂', '冲', 3, '锁']],
    ['镇世·保印', ['印', '围', 3, '符']],
    ['回印', ['印', '合', 5, '星']],
    ['烈念溢出', ['火', '爆', 2, '魂']],
    ['普攻', ['刃', '斩', 1, '星']],
    ['防御', ['盾', '合', 2, '岩']],
    ['保护', ['盾', '旋', 3, '羽']],
    ['召唤', ['星', '升', 4, '爪']],
    ['断尘', ['剑', '斩', 1, '刃']],
    ['惊雷', ['雷', '合', 4, '盾']],
    ['临渊', ['剑', '落', 4, '浪']],
    ['惊鸿掠影', ['羽', '斩', 2, '剑']],
    ['破极剑意', ['剑', '升', 5, '星']],
    ['长驱直入', ['剑', '冲', 3, '风']],
    ['万锋归一', ['剑', '合', 8, '剑']],
    ['万钧雷狱', ['雷', '围', 6, '锁']],
    ['五雷天罚', ['雷', '落', 5, '星']],
    ['震霄雷音', ['音', '震', 3, '雷']],
    ['宁心诀', ['莲', '合', 4, '水']],
    ['引雷入体', ['雷', '合', 3, '日']],
    ['阴阳双霆', ['雷', '落', 1, '月']],
    ['渡劫天雷', ['雷', '落', 7, '火']],
    ['断脉雷敕', ['符', '落', 1, '雷']],
    ['时之月', ['月', '旋', 4, '星']],
    ['月刃', ['月', '斩', 1, '冰']],
    ['月影摇光', ['月', '旋', 3, '刃']],
    ['月凝', ['冰', '合', 6, '月']],
    ['新月步', ['月', '升', 2, '风']],
    ['桂花醉', ['花', '落', 7, '月']],
    ['碎玉击', ['冰', '爆', 8, '刃']],
    ['广寒清辉', ['月', '落', 5, '星']],
    ['失魂', ['符', '升', 1, '魂']],
    ['定身', ['符', '围', 4, '锁']],
    ['乱神', ['符', '旋', 3, '眼']],
    ['失念', ['符', '爆', 2, '魂']],
    ['诛邪', ['符', '冲', 3, '雷']],
    ['护身', ['符', '旋', 4, '盾']],
    ['噤声', ['符', '合', 5, '锁']],
    ['清心', ['莲', '升', 6, '盾']],
    ['地涌金泉', ['水', '升', 5, '日']],
    ['寂灭雷音', ['雷', '震', 3, '音']],
    ['如来印', ['印', '落', 1, '莲']],
    ['三世往生', ['莲', '升', 3, '魂']],
    ['九龙驭风', ['龙', '旋', 9, '风']],
    ['二十诸天', ['星', '旋', 20, '印']],
    ['返本归源', ['水', '合', 6, '莲']],
    ['天降莲花', ['莲', '落', 8, '水']],
    ['我入地狱', ['锁', '合', 3, '火']],
    ['森罗缚', ['藤', '围', 4, '叶']],
    ['焚天流火', ['火', '落', 6, '星']],
    ['山河倾覆', ['岩', '落', 3, '浪']],
    ['天锋一线', ['剑', '冲', 1, '星']],
    ['沧海横流', ['浪', '冲', 4, '水']],
    ['澄灵诀', ['水', '旋', 3, '叶']],
    ['五气归元', ['星', '合', 5, '日']],
    ['万壑生潮', ['浪', '升', 5, '音']],
    ['裂云', ['风', '斩', 2, '音']],
    ['共潮生', ['浪', '旋', 3, '月']],
    ['以血催潮', ['血', '升', 7, '浪']],
    ['飞流吟', ['水', '落', 4, '音']],
    ['朔风斩', ['风', '斩', 3, '冰']],
    ['鲲翻沧海', ['鱼', '升', 1, '浪']],
    ['鹏啸九霄', ['羽', '爆', 9, '音']],
    ['聚声', ['音', '合', 7, '星']],
    ['一念生相', ['莲', '旋', 2, '火']],
    ['斩业火', ['火', '斩', 2, '莲']],
    ['迷心障', ['眼', '旋', 2, '冰']],
    ['一念成佛', ['莲', '爆', 8, '日']],
    ['一劫为魔', ['爪', '合', 3, '火']],
    ['佛心度厄', ['莲', '围', 6, '盾']],
    ['无相开藏', ['印', '旋', 3, '莲']],
    ['魔临无间', ['火', '旋', 9, '魂']],
    ['兽形', ['爪', '升', 2, '月']],
    ['狮搏', ['爪', '斩', 1, '日']],
    ['鹏击', ['羽', '冲', 4, '刃']],
    ['连环击', ['爪', '斩', 1, '风']],
    ['镇形', ['爪', '落', 1, '锁']],
    ['养息', ['叶', '升', 4, '水']],
    ['裂甲狂身', ['爪', '爆', 4, '盾']],
    ['振翼破阵', ['羽', '斩', 6, '雷']],
    ['合息', ['魂', '合', 2, '爪']],
    ['裂魂咒', ['魂', '爆', 3, '刃']],
    ['销魂蚀骨', ['毒', '旋', 5, '魂']],
    ['摄魂', ['魂', '升', 4, '锁']],
    ['洞幽法眼', ['眼', '合', 2, '星']],
    ['幽影遁', ['魂', '旋', 3, '月']],
    ['涤魂诀', ['水', '爆', 2, '魂']],
    ['拘灵术', ['锁', '围', 5, '魂']],
    ['魂契共鸣', ['魂', '旋', 2, '盾']],
    ['舍命渡魂', ['血', '冲', 3, '魂']],
    ['回元诀', ['水', '升', 2, '叶']],
    ['养元诀', ['叶', '旋', 3, '水']],
    ['续命诀', ['血', '合', 3, '莲']],
    ['抱元诀', ['叶', '合', 4, '盾']],
    ['归真诀', ['星', '合', 6, '水']],
    ['还魂诀', ['魂', '升', 1, '莲']],
    ['清心诀', ['叶', '升', 3, '星']],
    ['涤尘诀', ['水', '落', 6, '风']],
    ['太清诀', ['风', '爆', 6, '莲']],
    ['澄天诀', ['水', '升', 8, '星']],
    ['一念成空', ['印', '合', 1, '风']],
    ['巨力术', ['岩', '升', 2, '爪']],
    ['天罡助威', ['星', '围', 7, '剑']],
    ['金甲术', ['盾', '合', 3, '日']],
    ['金鳞护阵', ['盾', '围', 6, '龙']],
    ['镇岳印', ['岩', '落', 1, '印']],
    ['消兵化锋', ['刃', '合', 4, '风']],
    ['裂甲诀', ['盾', '爆', 3, '剑']],
    ['裂甲术', ['盾', '爆', 6, '爪']],
    ['两仪化法', ['月', '旋', 2, '日']],
    ['青莲庇世', ['莲', '围', 8, '叶']],
    ['凝滞术', ['冰', '围', 3, '锁']],
    ['元磁重域', ['岩', '旋', 6, '锁']],
    ['御风诀', ['风', '升', 2, '羽']],
    ['御风术', ['羽', '旋', 5, '风']],
    ['青冥一气', ['风', '冲', 1, '水']],
    ['抑灵咒', ['符', '合', 2, '月']],
    ['蚀灵咒', ['毒', '围', 4, '符']],
    ['双剑合璧', ['剑', '合', 2, '日']],
    ['三叠仙音', ['音', '震', 3, '花']],
    ['聚灵诀', ['星', '合', 4, '叶']],
    ['万象归灵', ['魂', '合', 8, '星']],
    ['玉露回春', ['水', '落', 5, '花']],
    ['逆命诀', ['血', '升', 1, '日']],
    ['渡厄归生', ['莲', '升', 9, '羽']],
    ['洞金指', ['星', '冲', 1, '岩']],
    ['摧灵斩', ['刃', '斩', 2, '魂']],
    ['荡尘咒', ['风', '旋', 5, '符']],
    ['灵火', ['火', '冲', 1, '星']],
    ['雷击', ['雷', '落', 1, '星']],
    ['落岩', ['岩', '落', 1, '星']],
    ['水击', ['水', '冲', 1, '浪']],
    ['九霄神雷', ['雷', '落', 9, '日']],
    ['山崩地裂', ['岩', '爆', 7, '雷']],
    ['翻江倒海', ['浪', '旋', 6, '鱼']],
    ['红莲业火', ['莲', '升', 8, '火']],
    ['观照万象', ['眼', '围', 6, '日']],
    ['摧山', ['岩', '斩', 2, '刃']],
    ['善恶有报', ['日', '旋', 2, '月']],
    ['灵罡护体', ['盾', '旋', 5, '星']],
    ['凌风掠影', ['风', '冲', 3, '羽']],
    ['壁垒击破', ['盾', '爆', 4, '岩']],
    ['摧心裂魄', ['爪', '斩', 2, '魂']],
    ['横扫四方', ['刃', '旋', 4, '风']],
    ['灵息激发', ['星', '升', 5, '风']],
    ['十日横空', ['日', '围', 10, '火']],
    ['连击', ['刃', '斩', 2, '星']],
    ['反击', ['剑', '斩', 2, '爪']],
    ['必杀', ['刃', '落', 1, '血']],
    ['灵法会心', ['星', '爆', 4, '雷']],
    ['自愈', ['叶', '升', 2, '花']],
    ['回灵', ['水', '升', 3, '月']],
    ['迅捷', ['风', '冲', 2, '星']],
    ['灵法精通', ['印', '旋', 4, '星']],
    ['迟钝', ['岩', '合', 2, '锁']],
    ['噬血', ['血', '合', 2, '爪']],
    ['反震', ['岩', '震', 2, '盾']],
    ['涅槃重生', ['羽', '升', 6, '火']],
    ['灵法反震', ['星', '震', 3, '盾']],
    ['慧根', ['叶', '合', 3, '眼']],
    ['偷袭', ['爪', '冲', 1, '月']],
    ['御法', ['盾', '旋', 2, '符']],
    ['招架', ['剑', '围', 2, '盾']],
    ['铁骨', ['岩', '围', 4, '盾']],
    ['蛮力', ['爪', '升', 3, '岩']],
    ['灵法连击', ['星', '冲', 2, '雷']],
    ['法威无常', ['雷', '旋', 2, '月']],
    ['隐身', ['月', '合', 1, '魂']],
    ['灵觉', ['眼', '升', 1, '月']],
    ['毒性', ['毒', '升', 4, '叶']],
    ['解厄', ['风', '升', 4, '符']],
    ['避厄', ['风', '合', 4, '符']],
    ['定神', ['眼', '围', 3, '莲']],
    ['灵效绵长', ['藤', '升', 3, '星']],
    ['灵魂体', ['魂', '旋', 4, '莲']],
    ['镇魂', ['印', '落', 2, '魂']],
    ['绝灵', ['符', '围', 6, '魂']],
    ['凝光炼彩', ['星', '旋', 7, '花']],
    ['瑞气盈身', ['花', '升', 6, '星']],
    ['嗜血追击', ['血', '斩', 3, '爪']],
    ['出奇制胜', ['刃', '冲', 2, '星']],
    ['灵慧天成', ['眼', '旋', 3, '叶']],
    ['凶威滔天', ['爪', '升', 5, '火']],
    ['出其不意', ['月', '冲', 1, '爪']],
    ['飞行', ['羽', '升', 2, '风']],
    ['幸运', ['花', '旋', 4, '星']],
    ['号令', ['音', '震', 2, '印']],
    ['宝相庄严', ['莲', '合', 6, '日']],
    ['风起龙游', ['龙', '升', 2, '风']],
    ['招财进宝', ['日', '落', 6, '花']],
    ['浊息压脉', ['毒', '落', 3, '锁']],
    ['离火吐丹', ['日', '冲', 1, '火']],
    ['照见妄心', ['眼', '震', 2, '魂']],
    ['妄念炽盛', ['火', '升', 4, '眼']],
    ['振羽叩神', ['羽', '震', 4, '音']],
    ['断碑开界', ['岩', '斩', 1, '印']],
    ['负岳雷甲', ['岩', '合', 5, '雷']],
    ['负岳震脉', ['岩', '震', 4, '雷']],
    ['空匣攫念', ['锁', '合', 4, '眼']],
    ['天衡钟鸣', ['音', '震', 5, '日']],
    ['末劫余响', ['雷', '震', 4, '魂']],
    ['沉身蓄劲', ['岩', '合', 3, '星']],
    ['破势一击', ['刃', '冲', 1, '火']],
    ['点灵诀', ['星', '升', 1, '水']],
    ['掩阵诀', ['盾', '围', 4, '风']],
    ['回元', ['叶', '升', 3, '水']],
    ['连刃', ['刃', '斩', 2, '风']],
    ['流火', ['火', '落', 3, '风']],
    ['噬灵', ['魂', '合', 3, '毒']],
    ['横扫', ['刃', '斩', 1, '风']],
    ['群焰', ['火', '升', 5, '风']],
    ['禁术咒', ['符', '落', 2, '锁']],
    ['三才缄灵咒', ['符', '围', 3, '印']],
    ['裂甲', ['盾', '爆', 2, '刃']],
    ['缚足', ['藤', '合', 2, '锁']],
    ['借甲', ['盾', '升', 2, '岩']],
    ['助焰', ['火', '旋', 3, '羽']],
    ['裂阵蓄势', ['剑', '合', 3, '岩']],
    ['裂阵冲击', ['剑', '冲', 4, '岩']],
    ['震阵蓄势', ['音', '合', 4, '岩']],
    ['震阵横扫', ['浪', '斩', 3, '岩']],
    ['训练封禁', ['符', '围', 2, '锁']],
    ['训练衰弱', ['毒', '落', 2, '叶']],
    ['训练灼伤', ['火', '升', 2, '星']],
    ['训练伤势', ['血', '爆', 3, '刃']],
    ['训练击倒', ['岩', '落', 2, '爪']],
    ['训练停手', ['印', '合', 2, '锁']],
    ['祟气弥漫', ['魂', '围', 7, '毒']],
    ['腐爪', ['爪', '斩', 1, '毒']],
    ['腐骨瘴', ['毒', '升', 6, '魂']],
    ['血牙', ['爪', '合', 2, '血']],
    ['潮汐', ['浪', '合', 2, '月']],
    ['翻浪', ['浪', '升', 3, '水']],
    ['尸变再起', ['魂', '升', 3, '毒']],
    ['噬灵回元', ['魂', '合', 4, '叶']],
    ['缚梦咒', ['锁', '旋', 3, '月']],
    ['隐去身形', ['魂', '合', 2, '月']],
    ['残魂一击', ['魂', '冲', 1, '刃']],
    ['山魈暴怒', ['爪', '爆', 3, '岩']],
    ['血契', ['血', '旋', 2, '印']],
    ['祟眼', ['眼', '升', 1, '魂']],
    ['祟蚀', ['毒', '合', 4, '眼']],
    ['藤鞭', ['藤', '斩', 2, '叶']],
    ['岩击', ['岩', '冲', 1, '刃']],
    ['寒流', ['冰', '冲', 4, '浪']],
    ['噬气', ['风', '合', 3, '毒']],
    ['尸爪', ['爪', '斩', 1, '魂']],
    ['种下寄生', ['藤', '升', 1, '毒']],
    ['枯荣', ['叶', '旋', 2, '魂']],
    ['蓄势', ['星', '合', 3, '岩']],
    ['断脉重击', ['刃', '落', 1, '雷']],
    ['岩傀重击', ['岩', '落', 2, '雷']],
    ['吸灵', ['星', '合', 3, '魂']],
    ['镜阵', ['冰', '围', 6, '眼']],
    ['镜侍护主', ['冰', '合', 4, '盾']],
    ['裂影斩', ['刃', '斩', 3, '月']],
    ['叠浪双斩', ['浪', '斩', 2, '刃']],
    ['幻影轻击', ['月', '冲', 2, '刃']],
    ['蟠身蓄势', ['龙', '合', 2, '浪']],
    ['横江摆尾', ['龙', '斩', 1, '浪']],
    ['凶爪', ['爪', '冲', 2, '血']],
    ['妖火', ['火', '旋', 2, '毒']],
    ['妖焰', ['火', '爆', 5, '魂']],
    ['魔眼凝视', ['眼', '合', 1, '火']],
    ['摧山重击', ['岩', '落', 4, '爪']],
    ['双生护体', ['盾', '旋', 2, '魂']],
    ['破甲凶袭', ['爪', '冲', 3, '盾']],
    ['碎梦', ['月', '爆', 5, '魂']],
    ['负碑重击', ['岩', '落', 1, '锁']],
    ['碎镜灵光', ['冰', '爆', 6, '星']],
    ['照影潮', ['浪', '围', 3, '月']],
    ['续灯', ['火', '升', 1, '莲']],
    ['魔势', ['魂', '升', 5, '火']],
    ['破军', ['剑', '爆', 4, '日']],
    ['镇岳', ['岩', '围', 3, '印']],
    ['回春', ['叶', '升', 5, '花']],
    ['凝神', ['眼', '合', 3, '月']],
    ['护心', ['盾', '合', 1, '莲']],
    ['疾行', ['风', '冲', 3, '星']],
    ['斩邪', ['剑', '斩', 1, '符']],
    ['明心', ['莲', '合', 2, '眼']],
    ['背水', ['浪', '升', 4, '剑']],
    ['灵牙', ['爪', '冲', 2, '星']],
    ['护灵', ['盾', '旋', 3, '魂']],
    ['强攻', ['刃', '冲', 3, '火']],
    ['灵威', ['星', '震', 4, '印']],
    ['锋芒', ['剑', '冲', 2, '日']],
    ['会心', ['星', '爆', 6, '刃']],
    ['坚守', ['盾', '围', 5, '岩']],
    ['厚血', ['血', '合', 4, '叶']],
    ['护体', ['盾', '合', 4, '星']],
    ['兽威', ['爪', '震', 3, '日']],
    ['灵迅', ['风', '升', 3, '星']],
    ['兽甲', ['盾', '合', 3, '爪']],
    ['青霆', ['雷', '冲', 1, '水']],
    ['紫霆', ['雷', '斩', 1, '魂']],
    ['高级连击', ['刃', '斩', 6, '星']],
    ['高级反击', ['剑', '斩', 6, '爪']],
    ['高级必杀', ['刃', '落', 5, '血']],
    ['高级灵法会心', ['星', '爆', 8, '雷']],
    ['高级自愈', ['叶', '升', 6, '花']],
    ['高级回灵', ['水', '升', 7, '月']],
    ['高级迅捷', ['风', '冲', 6, '星']],
    ['高级灵法精通', ['印', '旋', 8, '星']],
    ['高级噬血', ['血', '合', 6, '爪']],
    ['高级反震', ['岩', '震', 6, '盾']],
    ['高级涅槃重生', ['羽', '升', 10, '火']],
    ['高级灵法反震', ['星', '震', 7, '盾']],
    ['高级慧根', ['叶', '合', 7, '眼']],
    ['高级偷袭', ['爪', '冲', 5, '月']],
    ['高级御法', ['盾', '旋', 6, '符']],
    ['高级招架', ['剑', '围', 6, '盾']],
    ['高级铁骨', ['岩', '围', 8, '盾']],
    ['高级蛮力', ['爪', '升', 7, '岩']],
    ['高级灵法连击', ['星', '冲', 6, '雷']],
    ['高级法威无常', ['雷', '旋', 6, '月']],
    ['高级隐身', ['月', '合', 5, '魂']],
    ['高级灵觉', ['眼', '升', 5, '月']],
    ['高级毒性', ['毒', '升', 8, '叶']],
    ['高级避厄', ['风', '合', 8, '符']],
    ['高级定神', ['眼', '围', 7, '莲']],
    ['高级灵效绵长', ['藤', '升', 7, '星']],
    ['高级灵魂体', ['魂', '旋', 8, '莲']],
    ['高级镇魂', ['印', '落', 6, '魂']],
    ['高级绝灵', ['符', '围', 10, '魂']],
    ['高级飞行', ['羽', '升', 6, '风']],
    ['高级幸运', ['花', '旋', 8, '星']],
    ['高级号令', ['音', '震', 6, '印']],
  ]);

  const motifs = {
    刃: ['#c44629', 'M-9 8 Q-2 -6 10 -9 Q0 -1 -9 8Z'],
    星: ['#c58412', 'M0 -10 Q1 -1 8 0 Q1 1 0 10 Q-1 1 -8 0 Q-1 -1 0 -10Z'],
    盾: ['#108aa4', 'M0 -9 L8 -6 Q9 5 0 10 Q-9 5 -8 -6 Z M0 -6 V6'],
    岩: [
      '#98633d',
      'M-9 3 L-6 -6 3 -9 9 -2 6 7 -4 8Z M-6 -6 L0 0 9 -2 M0 0 L-4 8',
    ],
    羽: ['#008f99', 'M-8 9 L7 -8 Q-5 -9 -6 4 M-3 5 Q7 4 7 -8 L3 -1'],
    爪: ['#b53526', 'M-10 6 Q-7 -4 0 -9 M-5 9 Q0 -5 6 -8 M2 8 Q6 -3 10 -4'],
    剑: ['#31768c', 'M0 -13 L2 4 H-2 Z M-5 4 H5 M0 4 V10'],
    雷: ['#5452de', 'M4 -12 L-6 1 H1 L-4 12 7 -2 H0 Z'],
    浪: [
      '#007da6',
      'M-10 6 Q-4 5 -3 -3 Q0 -13 9 -5 Q0 -7 4 2 Q6 6 10 5 M-5 8 Q0 4 7 8',
    ],
    风: ['#188e84', 'M-10 -2 Q10 -10 8 -3 Q6 2 3 -2 M-9 4 Q7 -3 5 6 Q3 10 0 6'],
    锁: [
      '#693583',
      'M-2 2 Q-5 -3 4 -9 Q12 -11 8 -3 L4 1 M2 -2 Q5 3 -4 9 Q-12 11 -8 3 L-4 -1 M-4 4 L4 -4',
    ],
    音: ['#9b6b26', 'M-9 2 V-2 M-5 6 V-6 M0 10 V-10 M5 7 V-7 M9 3 V-3'],
    莲: [
      '#cc5580',
      'M0 8 Q-9 0 0 -10 Q9 0 0 8 Q-10 6 -10 -3 Q0 0 0 8 Q10 6 10 -3 Q0 0 0 8',
    ],
    水: ['#008fca', 'M0 -10 C-22 16 22 16 0 -10 M-4 2 Q-4 5 0 6'],
    日: [
      '#e78b14',
      'M0 -6 A6 6 0 1 0 .1 -6Z M0 -10 V-7 M0 7 V10 M-10 0 H-7 M7 0 H10',
    ],
    月: ['#428acb', 'M3 -10 C-14 -7 -9 15 8 7 Q-6 5 3 -10Z'],
    火: ['#df4414', 'M0 10 Q-12 6 -7 -5 L-4 1 Q2 -5 0 -11 Q14 5 0 10Z'],
    符: ['#bc401c', 'M-5 -10 H5 V10 H-5 Z M-3 -5 H3 M0 -8 V-2 L-3 2 H3 L-1 7'],
    冰: [
      '#009fbd',
      'M0 -10 V10 M-9 -5 L9 5 M-9 5 L9 -5 M-3 -7 L0 -4 3 -7 M-3 7 L0 4 3 7',
    ],
    花: [
      '#dd8021',
      'M0 0 C-14 -14 14 -14 0 0 C14 -14 14 14 0 0 C14 14 -14 14 0 0 C-14 14 -14 -14 0 0',
    ],
    魂: [
      '#7743a0',
      'M7 -10 C-12 -4 -9 11 0 9 Q12 8 3 -2 Q-2 -5 7 -10 M-3 2 V4 M2 2 V4',
    ],
    眼: [
      '#7942aa',
      'M-10 0 Q0 -12 10 0 Q0 12 -10 0Z M0 -4 Q-4 0 0 4 Q4 0 0 -4',
    ],
    印: ['#b83b2e', 'M-8 -8 H8 V8 H-8Z M-4 -5 V4 H-1 V-4 H4 V2 H2 M1 -4 V6'],
    龙: [
      '#009276',
      'M-7 10 C14 2 -12 2 -3 -5 L5 -7 9 -3 3 -2 M0 -6 L-6 -10 M2 -7 L1 -11',
    ],
    藤: [
      '#40863e',
      'M-6 10 C9 0 -9 1 5 -10 M0 3 Q9 3 9 -4 Q1 -4 0 3 M-1 0 Q-9 0 -9 -7 Q-1 -6 -1 0',
    ],
    叶: ['#219754', 'M-7 8 Q-10 -6 9 -9 Q8 7 -7 8 L4 -4'],
    血: ['#b11e3e', 'M0 -11 C-20 15 20 15 0 -11Z'],
    鱼: ['#136eb3', 'M-5 0 Q0 -10 11 0 Q0 10 -5 0 L-10 -5 V5 Z M6 0 H5'],
    毒: [
      '#669b11',
      'M0 -8 A6 6 0 1 0 .1 -8 M-6 6 L6 10 M6 6 L-6 10 M-3 -3 L-1 -2 M3 -3 L1 -2',
    ],
  };
  const paths = new Map(
    Object.entries(motifs).map(([k, [, d]]) => [k, new Path2D(d)]),
  );

  function particle(g, key, x, y, t, scale = 1, color = motifs[key][0]) {
    const seed = key.charCodeAt(0);
    const n = 5 + (seed % 6);
    spark(g, x, y, 8 * scale, color, 0.56);
    for (let i = 0; i < n; i++) {
      const a = i * 2.4 + t * (1 + (seed % 4));
      const r = scale * (2 + ((seed * i) % 11) * 0.61);
      const px = x + r * Math.cos(a),
        py = y + r * Math.sin(a);
      spark(
        g,
        px,
        py,
        scale * (1.4 + 2 * Math.abs(Math.cos(a))),
        i % 3 ? color : '#f9dc99',
      );
    }
  }
  function mark(k, x, y, angle, size, ink = motifs[k][0]) {
    particle(ctx, k, x, y, angle, size, ink);
    if ('叶月羽花莲火血'.includes(k)) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.scale(size, size);
      ctx.fillStyle = ink + 'ab';
      ctx.fill(paths.get(k));
      ctx.restore();
    }
  }
  function flash(x, y, size, color, power) {
    if (power <= 0) return;
    ctx.save();
    ctx.translate(x, y);
    spark(ctx, 0, 0, size, color, power * 0.65);
    ctx.globalCompositeOperation = 'screen';
    spark(ctx, 0, 0, size * 0.64, '#fff6cc', power);
    ctx.scale(1, 0.24);
    spark(ctx, 0, 0, size * 1.12, '#fff7ce', power * 0.94);
    ctx.restore();
  }
  function burst(color, t, cast, hit = 0) {
    const p = cast ? 1 - t : 1 - (1 - t) ** 3;
    wash(ctx, 0, 0, 42 + 26 * p, 39 + 21 * p, t, 0.31);
    for (let i = 0; i < 32; i++) {
      const a = i * 2.4 + t * ((i % 3) - 1) + hit * 0.78;
      const r = (7 + ((i * 13) % 23)) * p;
      spark(
        ctx,
        Math.cos(a) * r,
        Math.sin(a) * r + 6 * t * t,
        1.5 + (i % 4),
        i % 4 ? color : '#deb168',
        0.82,
      );
    }
    flash(
      0,
      0,
      24,
      color,
      cast ? Math.sin(t * Math.PI) : Math.max(0, 1 - t * 2),
    );
  }
  // 起势先聚后放，随后留出短暂亮相。只在确认命中后才绘制目标反馈。
  // 人物动作按神通原始 ID 与目标范围编排，伤害和命中单位仍只看结算。
  const namedSkills = new Map([
    ['xiaoyue.skill.transform', '兽形'],
    ['xiaoyue.skill.lion_strike', '狮搏'],
    ['xiaoyue.skill.eagle_strike', '鹏击'],
    ['xiaoyue.skill.chain_strike', '连环击'],
    ['xiaoyue.skill.elephant_seal', '镇形'],
    ['xiaoyue.skill.mana_breath', '养息'],
    ['xiaoyue.skill.demon_unbound', '裂甲狂身'],
    ['xiaoyue.skill.rage_eagle', '振翼破阵'],
    ['xiaoyue.skill.beast_union', '合息'],
    ['lingxiao.skill.triple', '断尘'],
    ['lingxiao.skill.waiting', '惊雷'],
    ['lingxiao.skill.formation', '临渊'],
    ['lingxiao.skill.shadow_strike', '惊鸿掠影'],
    ['lingxiao.skill.sword_aura', '破极剑意'],
    ['lingxiao.skill.long_drive', '长驱直入'],
    ['lingxiao.skill.rage_finisher', '万锋归一'],
    ['jiujie.skill.thunder_prison', '万钧雷狱'],
    ['jiujie.skill.fivefold_judgment', '五雷天罚'],
    ['jiujie.skill.sky_rumble', '震霄雷音'],
    ['jiujie.skill.clarity_rite', '宁心诀'],
    ['jiujie.skill.draw_lightning', '引雷入体'],
    ['jiujie.skill.twin_thunder', '阴阳双霆'],
    ['jiujie.skill.heavenly_tribulation', '渡劫天雷'],
    ['jiujie.skill.thunder_edict', '断脉雷敕'],
    ['guanghan.passive.cycle', '时之月'],
    ['guanghan.skill.blade', '月刃'],
    ['guanghan.skill.radiance', '月影摇光'],
    ['guanghan.skill.freeze', '月凝'],
    ['guanghan.skill.step', '新月步'],
    ['guanghan.skill.osmanthus', '桂花醉'],
    ['guanghan.skill.shatter', '碎玉击'],
    ['guanghan.skill.glory', '广寒清辉'],
    ['tianyan.skill.wood', '森罗缚'],
    ['tianyan.skill.fire', '焚天流火'],
    ['tianyan.skill.earth', '山河倾覆'],
    ['tianyan.skill.metal', '天锋一线'],
    ['tianyan.skill.water', '沧海横流'],
    ['tianyan.skill.clarity', '澄灵诀'],
    ['tianyan.skill.five_qi', '五气归元'],
    ['wanqiao.skill.chorus', '万壑生潮'],
    ['wanqiao.skill.pierce', '裂云'],
    ['wanqiao.skill.harmony', '共潮生'],
    ['wanqiao.skill.blood_refill', '以血催潮'],
    ['wanqiao.skill.clear_chime', '飞流吟'],
    ['wanqiao.skill.pine_chord', '朔风斩'],
    ['wanqiao.skill.resonate', '鲲翻沧海'],
    ['wanqiao.skill.rage_finisher', '鹏啸九霄'],
    ['wanqiao.passive.gathering', '聚声'],
    ['bailu.skill.shihun', '失魂'],
    ['bailu.skill.dingshen', '定身'],
    ['bailu.skill.luanshen', '乱神'],
    ['bailu.skill.shiyi', '失念'],
    ['bailu.skill.zhuxie', '诛邪'],
    ['bailu.skill.hushen', '护身'],
    ['bailu.skill.jinsheng', '噤声'],
    ['bailu.skill.qingxin', '清心'],
    ['daleiyin.skill.rain_heal', '地涌金泉'],
    ['daleiyin.skill.bell_strike', '寂灭雷音'],
    ['daleiyin.skill.golden_guard', '如来印'],
    ['daleiyin.skill.relight', '三世往生'],
    ['daleiyin.skill.cloud_step', '九龙驭风'],
    ['daleiyin.skill.wake', '二十诸天'],
    ['daleiyin.skill.last_lamp', '返本归源'],
    ['daleiyin.skill.dharma_rain', '天降莲花'],
    ['daleiyin.skill.take_burdens', '我入地狱'],
    ['wuxiang.skill.mind', '一念生相'],
    ['wuxiang.skill.pierce', '斩业火'],
    ['wuxiang.skill.strike', '迷心障'],
    ['wuxiang.skill.stars', '一念成佛'],
    ['wuxiang.skill.burn', '一劫为魔'],
    ['wuxiang.skill.ward', '佛心度厄'],
    ['wuxiang.skill.open_vessel', '无相开藏'],
    ['wuxiang.skill.overload', '魔临无间'],
    ['youdu.skill.edict', '裂魂咒'],
    ['youdu.skill.wither', '销魂蚀骨'],
    ['youdu.skill.siphon', '摄魂'],
    ['youdu.skill.insight', '洞幽法眼'],
    ['youdu.skill.stealth', '幽影遁'],
    ['youdu.skill.dispel', '涤魂诀'],
    ['youdu.skill.soul_seal', '拘灵术'],
    ['youdu.skill.soul_chase', '魂契共鸣'],
    ['youdu.skill.sacrifice', '舍命渡魂'],
    ['dao_equipment.skill.huiyuan', '回元诀'],
    ['dao_equipment.skill.yangyuan', '养元诀'],
    ['dao_equipment.skill.xuming', '续命诀'],
    ['dao_equipment.skill.baoyuan', '抱元诀'],
    ['dao_equipment.skill.guizhen', '归真诀'],
    ['dao_equipment.skill.huanhun', '还魂诀'],
    ['dao_equipment.skill.qingxin', '清心诀'],
    ['dao_equipment.skill.dichen', '涤尘诀'],
    ['dao_equipment.skill.taiqing', '太清诀'],
    ['dao_equipment.skill.chengtian', '澄天诀'],
    ['dao_equipment.skill.cuozhi', '一念成空'],
    ['dao_equipment.skill.hanyue', '巨力术'],
    ['dao_equipment.skill.hanyueyin', '天罡助威'],
    ['dao_equipment.skill.huti', '金甲术'],
    ['dao_equipment.skill.hutiyin', '金鳞护阵'],
    ['dao_equipment.skill.lianfeng', '镇岳印'],
    ['dao_equipment.skill.lianfengyin', '消兵化锋'],
    ['dao_equipment.skill.liejia', '裂甲诀'],
    ['dao_equipment.skill.liejiayin', '裂甲术'],
    ['dao_equipment.skill.xuanling', '两仪化法'],
    ['dao_equipment.skill.xuantian', '青莲庇世'],
    ['dao_equipment.skill.fuying', '凝滞术'],
    ['dao_equipment.skill.fuyingyin', '元磁重域'],
    ['dao_equipment.skill.yufeng', '御风诀'],
    ['dao_equipment.skill.yufengyin', '御风术'],
    ['dao_equipment.skill.lingyan', '青冥一气'],
    ['dao_equipment.skill.jifa', '抑灵咒'],
    ['dao_equipment.skill.kurong', '蚀灵咒'],
    ['dao_equipment.skill.diefeng', '双剑合璧'],
    ['dao_equipment.skill.sandie', '三叠仙音'],
    ['dao_equipment.skill.juling', '聚灵诀'],
    ['dao_equipment.skill.wanxiang', '万象归灵'],
    ['dao_equipment.skill.zebei', '玉露回春'],
    ['dao_equipment.skill.niming', '逆命诀'],
    ['dao_equipment.skill.due', '渡厄归生'],
    ['dao_equipment.skill.dongxu', '洞金指'],
    ['dao_equipment.skill.cuiling', '摧灵斩'],
    ['dao_equipment.skill.dangchen', '荡尘咒'],
    ['beast.spirit-flame', '灵火'],
    ['beast.combo', '连击'],
    ['beast.advanced-combo', '高级连击'],
    ['beast.counter', '反击'],
    ['beast.advanced-counter', '高级反击'],
    ['beast.critical', '必杀'],
    ['beast.advanced-critical', '高级必杀'],
    ['beast.spell-critical', '灵法会心'],
    ['beast.advanced-spell-critical', '高级灵法会心'],
    ['beast.regeneration', '自愈'],
    ['beast.advanced-regeneration', '高级自愈'],
    ['beast.meditation', '回灵'],
    ['beast.advanced-meditation', '高级回灵'],
    ['beast.agility', '迅捷'],
    ['beast.advanced-agility', '高级迅捷'],
    ['beast.spell-mastery', '灵法精通'],
    ['beast.advanced-spell-mastery', '高级灵法精通'],
    ['beast.sluggish', '迟钝'],
    ['beast.thunder', '雷击'],
    ['beast.falling-rock', '落岩'],
    ['beast.water-attack', '水击'],
    ['beast.lifesteal', '噬血'],
    ['beast.advanced-lifesteal', '高级噬血'],
    ['beast.reflection', '反震'],
    ['beast.advanced-reflection', '高级反震'],
    ['beast.divine-revival', '涅槃重生'],
    ['beast.advanced-divine-revival', '高级涅槃重生'],
    ['beast.spell-reflection', '灵法反震'],
    ['beast.advanced-spell-reflection', '高级灵法反震'],
    ['beast.wisdom', '慧根'],
    ['beast.advanced-wisdom', '高级慧根'],
    ['beast.sneak-attack', '偷袭'],
    ['beast.advanced-sneak-attack', '高级偷袭'],
    ['beast.spell-resistance', '御法'],
    ['beast.advanced-spell-resistance', '高级御法'],
    ['beast.parry', '招架'],
    ['beast.advanced-parry', '高级招架'],
    ['beast.defense', '铁骨'],
    ['beast.advanced-defense', '高级铁骨'],
    ['beast.strength', '蛮力'],
    ['beast.advanced-strength', '高级蛮力'],
    ['beast.thunderstorm', '九霄神雷'],
    ['beast.mountain-crush', '山崩地裂'],
    ['beast.flood', '翻江倒海'],
    ['beast.wildfire', '红莲业火'],
    ['beast.spell-combo', '灵法连击'],
    ['beast.advanced-spell-combo', '高级灵法连击'],
    ['beast.spell-fluctuation', '法威无常'],
    ['beast.advanced-spell-fluctuation', '高级法威无常'],
    ['beast.stealth', '隐身'],
    ['beast.advanced-stealth', '高级隐身'],
    ['beast.perception', '灵觉'],
    ['beast.advanced-perception', '高级灵觉'],
    ['beast.poison', '毒性'],
    ['beast.advanced-poison', '高级毒性'],
    ['beast.miracle', '解厄'],
    ['beast.advanced-miracle', '高级避厄'],
    ['beast.concentration', '定神'],
    ['beast.advanced-concentration', '高级定神'],
    ['beast.eternity', '灵效绵长'],
    ['beast.advanced-eternity', '高级灵效绵长'],
    ['beast.ghost', '灵魂体'],
    ['beast.advanced-ghost', '高级灵魂体'],
    ['beast.exorcism', '镇魂'],
    ['beast.advanced-exorcism', '高级镇魂'],
    ['beast.denial', '绝灵'],
    ['beast.advanced-denial', '高级绝灵'],
    ['beast.all-seeing', '观照万象'],
    ['beast.mountain-breaker', '摧山'],
    ['beast.karmic-retribution', '善恶有报'],
    ['beast.radiant-barrier', '凝光炼彩'],
    ['beast.auspicious-vitality', '瑞气盈身'],
    ['beast.bloodthirsty-pursuit', '嗜血追击'],
    ['beast.surprise-spell', '出奇制胜'],
    ['beast.innate-wisdom', '灵慧天成'],
    ['beast.overwhelming-might', '凶威滔天'],
    ['beast.spirit-guard', '灵罡护体'],
    ['beast.wind-strike', '凌风掠影'],
    ['beast.barrier-breaker', '壁垒击破'],
    ['beast.mind-shatter', '摧心裂魄'],
    ['beast.unanticipated', '出其不意'],
    ['beast.flight', '飞行'],
    ['beast.advanced-flight', '高级飞行'],
    ['beast.fortune', '幸运'],
    ['beast.advanced-fortune', '高级幸运'],
    ['beast.coordination', '号令'],
    ['beast.advanced-coordination', '高级号令'],
    ['beast.sweeping-strike', '横扫四方'],
    ['beast.spirit-surge', '灵息激发'],
    ['beast.spirit-conversion', '宝相庄严'],
    ['beast.wind-pursuit', '风起龙游'],
    ['beast.golden-strike', '招财进宝'],
    ['beast.eightfold-flame', '十日横空'],
  ]);
  const selfArts = new Set([
    '聚声',
    '一念生相',
    '时之月',
    '兽形',
    '裂甲狂身',
    '合息',
    '惊雷',
    '破极剑意',
    '引雷入体',
    '新月步',
    '桂花醉',
    '共潮生',
    '以血催潮',
    '护身',
    '清心',
    '无相开藏',
    '抱元诀',
    '归真诀',
    '聚灵诀',
    '灵罡护体',
    '灵息激发',
  ]);
  const allyArts = new Set([
    '养息',
    '宁心诀',
    '澄灵诀',
    '飞流吟',
    '朔风斩',
    '地涌金泉',
    '如来印',
    '三世往生',
    '九龙驭风',
    '二十诸天',
    '返本归源',
    '天降莲花',
    '我入地狱',
    '佛心度厄',
    '洞幽法眼',
    '幽影遁',
    '魂契共鸣',
    '舍命渡魂',
    '回元诀',
    '养元诀',
    '续命诀',
    '还魂诀',
    '清心诀',
    '涤尘诀',
    '太清诀',
    '澄天诀',
    '巨力术',
    '天罡助威',
    '金甲术',
    '金鳞护阵',
    '两仪化法',
    '青莲庇世',
    '御风诀',
    '御风术',
    '青冥一气',
    '万象归灵',
    '玉露回春',
    '逆命诀',
    '渡厄归生',
  ]);
  const aspects = new Image();
  aspects.src =
    'data:image/webp;base64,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';
  function apparition(g, index, x, y, size, opacity, pet) {
    const img = pet?.portrait.isConnected && pet.portrait.querySelector('img');
    if (img && !img.complete) return;
    if (img?.naturalWidth && img.naturalHeight) {
      const scale = size / Math.max(img.naturalWidth, img.naturalHeight);
      const w = img.naturalWidth * scale,
        h = img.naturalHeight * scale;
      g.save();
      g.globalAlpha *= Math.max(0, Math.min(1, opacity));
      const filter = img.closest('.font-emoji')?.style.filter;
      if (filter) g.filter = filter;
      g.drawImage(img, x - w / 2, y - h / 2, w, h);
      g.restore();
      return;
    }
    if (!aspects.naturalWidth) return;
    g.save();
    g.globalAlpha *= Math.max(0, Math.min(1, opacity));
    g.drawImage(
      aspects,
      index * 160,
      0,
      160,
      160,
      x - size / 2,
      y - size / 2,
      size,
      size,
    );
    g.restore();
  }
  function manifest(g, t, rage = false, pet) {
    const u = 1 - (1 - Math.min(1, t * 1.8)) ** 3;
    const fade = Math.min(1, (1 - t) * 3.5);
    g.save();
    g.globalAlpha *= fade;
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4;
      wash(
        g,
        Math.cos(a) * 18 * u,
        14 - 32 * u + Math.sin(a) * 11,
        38,
        60,
        t,
        0.56,
      );
    }
    apparition(g, rage ? 2 : 0, 0, 16 - 30 * u, 22 + 55 * u, 0.94, pet);
    for (let i = 0; i < 27; i++) {
      const v = (t + i * 0.39) % 1;
      spark(
        g,
        Math.sin(i * 17) * (9 + v * 20),
        19 - 55 * v,
        2 + (i % 3),
        rage ? '#c04b26' : '#ba9046',
        1 - v,
      );
    }
    g.restore();
  }

  // 分层绘制可动部件，实战、战报与状态共用同一套笔色。
  // 大片彩墨叠加纸纤维，细部保留清晰的边缘。
  let fibres;
  function inkTexture(g) {
    if (!fibres) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 128;
      const bg = tile.getContext('2d');
      let seed = 271;
      function nextGrain() {
        seed = (Math.imul(1664525, seed) + 1013904223) | 0;
        return (seed >>> 0) / 4294967296;
      }
      for (let i = 0; i < 4000; i++) {
        bg.fillStyle = i % 3 ? '#1b161540' : '#fffce68c';
        bg.fillRect(
          128 * nextGrain(),
          128 * nextGrain(),
          0.8 + nextGrain() ** 5 * 12,
          0.2 + nextGrain() * 0.95,
        );
      }
      fibres = g.createPattern(tile, 'repeat');
      fibres?.setTransform(new DOMMatrix().rotate(-29).scale(0.49));
    }
    return fibres;
  }
  function brush(g, d, ...colors) {
    if (!silhouettes.has(d)) silhouettes.set(d, new Path2D(d));
    if (colors.length === 1) g.fillStyle = colors[0];
    else {
      const grad = g.createLinearGradient(-6, -9, 4, 9);
      colors.forEach((c, i) => grad.addColorStop(i / (colors.length - 1), c));
      g.fillStyle = grad;
    }
    g.fill(silhouettes.get(d), 'evenodd');
    if (colors.length > 1 && inkTexture(g)) {
      g.fillStyle = fibres;
      g.fill(silhouettes.get(d), 'evenodd');
    }
  }
  function layer(g, x, y, r, s, paint, opacity = 1) {
    g.save();
    g.globalAlpha *= opacity;
    g.translate(x, y);
    g.rotate(r);
    g.scale(s, s);
    paint();
    g.restore();
  }
  function jian(g, x, y, length, angle, t, variant = 0) {
    layer(g, x, y, angle, length / 100, () => {
      const dark = '#162f40',
        gold = '#bc863b',
        light = '#fff2b1';
      const trim = variant === 1 ? '#935330' : variant === 2 ? '#3b816f' : gold;
      // 剑脊、开刃、吞口、云纹剑格与缠丝柄。
      brush(g, 'M-28 -5L33 -3.6 53 0 33 3.6 -28 5Z', dark);
      brush(g, 'M-26 -4L33 -2.9 51 0 -26 0Z', '#1b5476', '#b8effc', '#5980a2');
      brush(g, 'M-26 0L51 0 32 2.9 -26 4Z', '#8bb0c9', '#255778', dark);
      brush(g, 'M-23 0L-10 -1 47 0 -10 .7ZM-24 3.7L35 2.3 29 3.2Z', '#f7ffff');
      brush(g, 'M-49 -2L-29 -3 -28 3 -49 2Z', dark);
      for (let i = 0; i < 5; i++)
        layer(g, -46 + 3.4 * i, 0, 0, 1, () =>
          brush(g, 'M-1 -2L1 -2 2 2Z', trim),
        );
      brush(g, 'M-52 0L-49 -5 -45 -3 -45 3 -49 5Z', dark, trim, dark);
      for (const side of [-1, 1]) {
        g.save();
        g.scale(1, side);
        brush(
          g,
          variant === 2
            ? 'M-32 0Q-33 -13 -17 -17L-23 -10 -18 -9 -26 -4 -16 0Z'
            : 'M-33 0Q-33 -8 -22 -15L-17 -13 -22 -12 -26 -7 -18 0Z',
          dark,
        );
        brush(
          g,
          'M-31 0Q-30 -9 -21 -13L-28 -6 -24 -2 -18 0Z',
          trim,
          light,
          trim,
        );
        g.restore();
      }
      brush(g, 'M-33 0L-27 -6 -14 0 -27 6Z', trim, light, trim);
      brush(g, 'M-30 0L-27 -3 -21 0 -27 3Z', dark);
      layer(g, -49, 0, Math.sin(t * 9) * 0.28 - 0.26, 1, () => {
        brush(
          g,
          'M0 0Q-9 5 -14 0Q-22 -4 -28 3Q-20 -1 -15 4Q-8 8 0 0M-6 3Q-16 12 -23 6Q-15 9 -6 3',
          variant === 2 ? '#147477' : '#ad3525',
        );
      });
      spark(g, 27 + 15 * Math.sin(6 * t), -1, 6, '#a0efff', 0.76);
    });
  }
  // 树状闪电的每次回击保持数帧，分支从主干生长。
  function lightning(g, x, y, endX, endY, seed, color, width, progress = 1) {
    const flicker = Math.floor(seed);
    function fork(ax, ay, bx, by, thick, main) {
      const steps = main ? 17 : 8;
      const points = [[ax, ay]];
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const swing =
          Math.sin(i * 41.7 + flicker * 2.1 + ax) * 0.42 +
          Math.cos(i * 1.21 + flicker) * 0.65;
        const amp =
          Math.min(14, Math.abs(by - ay) * 0.14) * Math.sin(Math.PI * u);
        points.push([
          ax + (bx - ax) * u + amp * swing,
          ay + (by - ay) * u + amp * 0.24 * Math.sin(i * 4.5 + ax),
        ]);
      }
      const count = Math.min(steps, Math.ceil(progress * steps));
      if (main)
        for (const i of [4, 7, 11, 13]) {
          if (i >= count) continue;
          const [xx, yy] = points[i],
            d = Math.min(32, Math.abs(by - ay) * 0.33);
          fork(
            xx,
            yy,
            xx + (i % 2 ? 1 : -1) * d,
            yy + d * 0.8,
            thick * 0.38,
            false,
          );
        }
      for (const [size, ink] of [
        [4, color + '20'],
        [2, color + '65'],
        [1, color],
        [0.42, '#fbfcff'],
      ]) {
        g.fillStyle = ink;
        g.beginPath();
        for (const side of [1, -1])
          for (let j = 0; j <= count; j++) {
            const i = side === 1 ? j : count - j,
              [xx, yy] = points[i];
            g.lineTo(xx + side * size * thick * (1 - (i / steps) * 0.78), yy);
          }
        g.fill();
      }
    }
    fork(x, y, endX, endY, width, true);
  }
  function tempest(g, x, y, h, t, name, hit = 0) {
    const pair = name === '阴阳双霆',
      jail = name === '万钧雷狱',
      five = name === '五雷天罚';
    const hue =
      pair && hit % 2 === 0
        ? '#138d99'
        : name === '断脉雷敕'
          ? '#8244ab'
          : '#5145b1';
    const n = five ? 5 : jail ? 3 : name === '渡劫天雷' ? 2 : 1;
    const shift = pair ? (hit % 2 ? -1 : 1) * 25 : 0;
    const seed = Math.floor(t * 7) + hit * 11;
    for (let i = -2; i <= 2; i++) {
      wash(
        g,
        x + shift + i * 13,
        y - h + 3 * Math.sin(i * 8),
        58,
        23,
        0.82,
        0.7,
      );
      spark(g, x + shift + i * 10, y - h + 4, 14, hue, 0.32);
    }
    for (let i = 0; i < n; i++) {
      const k = i - (n - 1) / 2,
        age = t * (five ? 1.9 : 1.35) - i * (five ? 0.24 : 0.09);
      if (age <= 0) continue;
      const sx = x + shift + k * (jail ? 29 : 17);
      g.save();
      g.globalAlpha *= Math.max(0.15, Math.min(1, (1.23 - age) * 1.6));
      lightning(
        g,
        sx,
        y - h,
        x + (jail ? 16 * k : k * 2),
        y,
        seed + i * 4,
        hue,
        n === 1 ? 2.7 : 1.8,
        Math.min(1, age * 3.4),
      );
      g.restore();
    }
    if (t > 0.25) spark(g, x, y, 27, hue, 0.65 + 0.25 * Math.cos(37 * t));
  }
  function moon(g, x, y, r, phase, angle = 0) {
    layer(g, x, y, angle, r / 20, () => {
      const full = phase > 0.98;
      spark(g, 0, 0, 35, '#90c2ee', 0.45);
      g.beginPath();
      g.arc(0, 0, 20, 0, Math.PI * 2);
      if (!full) {
        g.moveTo(19 + phase * 32, -5);
        g.arc(phase * 32, -5, 19, 0, Math.PI * 2);
      }
      // 月面只在外圆内显色。
      g.save();
      g.clip('evenodd');
      g.beginPath();
      g.arc(0, 0, 20, 0, Math.PI * 2);
      g.clip();
      const grad = g.createRadialGradient(-5, -6, 3, 0, 0, 20);
      for (const [stop, c] of [
        [0, '#fffceb'],
        [0.56, '#fff6cd'],
        [0.83, '#b6d9f1'],
        [0.96, '#5886b5'],
        [1, '#224879'],
      ])
        grad.addColorStop(stop, c);
      g.fillStyle = grad;
      g.fillRect(-20, -20, 40, 40);
      for (let i = 0; i < 9; i++)
        wash(
          g,
          Math.sin(i * 7) * 14,
          Math.cos(i * 11) * 15,
          8 + i,
          6 + i,
          0.7,
          0.25,
        );
      g.restore();
      if (!full) {
        g.save();
        g.beginPath();
        g.arc(0, 0, 20, 0, Math.PI * 2);
        g.clip();
        g.beginPath();
        g.arc(phase * 32, -5, 19, 0, Math.PI * 2);
        g.lineWidth = 1.2;
        g.strokeStyle = '#6086b3';
        g.stroke();
        g.restore();
      }
    });
  }
  function breeze(g, x, y, size, t, tilt = 0, fall = false) {
    layer(g, x, y, tilt, size / 60, () => {
      for (let j = 0; j < 3; j++) {
        const q = (t + j * 0.32) % 1;
        layer(
          g,
          0,
          6 * j - 5 + Math.sin(q * 6.28) * 5,
          0.07 * j,
          0.76 + q * 0.47,
          () => {
            brush(
              g,
              'M-43 5Q-20 -11 8 -5C39 3 39 -20 25 -17C19 -16 20 -8 27 -11Q23 -11 24 -14C31 -20 38 -4 16 -7Q-27 -15 -43 5Z',
              '#196f71',
              '#bcf5e8',
              '#338f91',
            );
            brush(
              g,
              'M-33 4Q-9 -8 5 -2T40 -5Q29 5 7 0Q-7 -5 -33 4',
              '#559896',
              '#ffffff',
              '#468f9b',
            );
          },
          Math.sin(Math.PI * q),
        );
      }
      for (let i = 0; i < 7; i++) {
        const q = (t + 0.37 * i) % 1;
        layer(
          g,
          66 * q - 33,
          Math.sin(q * 9 + i) * 13,
          5 * q + i,
          0.47 + 0.38 * Math.sin(q * 3),
          () => {
            brush(
              g,
              'M-7 1Q-4 -6 7 -2Q4 4 -7 1M-6 1L4 -2 0 0Z',
              fall ? '#785324' : '#165e51',
              fall ? '#c78c31' : '#5a9e6c',
              '#315446',
            );
          },
          Math.sin(q * Math.PI),
        );
      }
    });
  }
  function lotus(g, x, y, size, t, green = true) {
    layer(g, x, y, 0, size / 42, () => {
      const hue = green ? '#168857' : '#bc7924';
      spark(g, 0, -4, 29, hue, 0.43);
      for (let i = -4; i <= 4; i++) {
        const r = i * (0.16 + 0.24 * t);
        layer(g, 0, 4, r, 1 - Math.abs(i) * 0.074, () => {
          brush(
            g,
            'M0 0Q-10 -7 0 -23Q10 -7 0 0',
            '#f5ffdd',
            green ? '#60c888' : '#f2bc4e',
            hue,
          );
          brush(g, 'M0 -1Q-6 -9 0 -21Q-3 -12 0 -1', '#fcffe9');
        });
      }
      brush(
        g,
        'M-20 0Q-4 0 0 6Q8 0 20 0Q4 15 -20 0',
        hue,
        green ? '#307456' : '#a16c2c',
      );
      spark(g, 0, 1, 7, '#f6d177', 1);
    });
  }
  function vitality(g, x, y, t, name, mana = false) {
    const hue = mana ? '#248cdb' : '#138957';
    const bloom =
      name === '天降莲花' || name === '三世往生' || name === '玉露回春';
    spark(g, x, y + 5, 33, hue, 0.33);
    for (let i = 0; i < 18; i++) {
      const q = (t + i * 0.419) % 1,
        angle = i * 2.4 + q * 4;
      const xx = x + Math.cos(angle) * (bloom ? 23 : 18) * (mana ? 1 - q : 1),
        yy = y + 22 - 51 * q;
      spark(g, xx, yy, 3 + (i % 5), hue, Math.sin(Math.PI * q));
      if (!mana && i % 3 === 0)
        layer(
          g,
          xx,
          yy,
          angle,
          0.68,
          () =>
            brush(
              g,
              'M-8 2Q-6 -7 7 -3Q6 4 -8 2M-7 2L4 -3 1 0Z',
              '#1c713e',
              '#4cbe69',
              '#17432a',
            ),
          Math.sin(Math.PI * q),
        );
    }
    if (bloom) lotus(g, x, y + 7, 48, t);
    else if (!mana)
      layer(g, x, y + 14, 0, 1, () => {
        for (const side of [-1, 1]) {
          g.scale(side, 1);
          brush(
            g,
            'M0 0Q-2 -17 18 -20Q18 -3 0 0M1 -1Q6 -10 15 -17L5 -3Z',
            '#279b57',
            '#83d879',
            '#175438',
          );
        }
      });
  }

  const decree = {
    失魂: '魂',
    定身: '定',
    乱神: '乱',
    失念: '忘',
    诛邪: '诛',
    护身: '护',
    噤声: '禁',
    清心: '清',
  };
  function pen(g, x, y, t, size) {
    layer(g, x, y, 0.62 + 0.14 * Math.sin(12 * t), size, () => {
      brush(
        g,
        'M0 0Q-8 -4 -4 -17L4 -17Q6 -7 0 0',
        '#efe1bf',
        '#38312e',
        '#120f11',
      );
      brush(
        g,
        'M-4 -13L-3 -52Q0 -56 3 -52L4 -13Z',
        '#241a18',
        '#8b471c',
        '#231916',
      );
      brush(
        g,
        'M-4 -14V-20H4V-14ZM-3 -46V-50H3V-46Z',
        '#745028',
        '#f5c876',
        '#89531f',
      );
      brush(g, 'M-1 -22V-45L0 -41V-22Z', '#ffc976');
    });
  }
  const banStrokes = [
    [-19, -12, -3, -14],
    [-11, -21, -12, -2],
    [-11, -13, -22, -3],
    [-10, -11, -3, -6],
    [2, -13, 18, -16],
    [9, -22, 10, -2],
    [9, -14, -2, -2],
    [10, -13, 22, -5],
    [-11, 3, 11, 1],
    [-19, 9, 18, 6],
    [1, 8, 1, 21, -6, 17],
    [-9, 12, -18, 19],
    [9, 11, 19, 18],
  ];
  function talisman(g, x, y, scale, word, t, writing = false) {
    layer(g, x, y, -0.08, scale, () => {
      const q = Math.min(1, t * 1.48);
      let tipX = 14 * Math.sin(q * 15),
        tipY = 40 * q - 20;
      wash(g, 0, 6, 53, 42, 0.86, 0.28);
      const ink = word === '清' || word === '护' ? '#216660' : '#8e1e16';
      g.save();
      g.shadowColor = '#fff4de';
      g.shadowBlur = 4;
      if (word === '禁') {
        for (
          let i = 0;
          i < banStrokes.length && i < q * banStrokes.length;
          i++
        ) {
          const [a, b, c, d, e, f] = banStrokes[i],
            u = Math.min(1, q * banStrokes.length - i);
          tipX = a + (c - a) * u;
          tipY = b + (d - b) * u;
          layer(g, a, b, Math.atan2(d - b, c - a), 1, () => {
            const len = Math.hypot(d - b, c - a) * u;
            g.scale(len / 20, 1);
            brush(
              g,
              'M-1 -1Q5 0 16 -2L21 0Q18 3 12 2L2 2Z',
              ink,
              '#ab2a1b',
              '#5f140f',
            );
          });
          if (e != null && u === 1)
            layer(g, c, d, Math.atan2(f - d, e - c), 1, () =>
              brush(g, 'M-2 -2L9 0 0 2Z', ink),
            );
        }
      } else {
        g.beginPath();
        g.rect(-27, -28, 54, q * 58);
        g.clip();
        g.font = 'bold 47px "Ma Shan Zheng","Kaiti SC","KaiTi","STKaiti",serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = ink;
        g.fillText(word, 0, 2);
      }
      g.restore();
      if (writing && q < 1) pen(g, tipX, tipY, t, 0.94);
      if (q >= 1)
        for (let i = 0; i < 9; i++) {
          g.fillStyle = i % 2 ? ink : '#312320';
          g.beginPath();
          g.ellipse(
            24 * Math.sin(i * 2.3),
            21 * Math.cos(i * 2.3),
            0.6,
            1.3,
            i,
            0,
            Math.PI * 2,
          );
          g.fill();
        }
    });
  }
  function instrument(g, name, t) {
    const strings = /万壑生潮|共潮生|以血催潮|鲲翻沧海/.test(name);
    const vertical = /聚声|鹏啸九霄/.test(name);
    layer(
      g,
      vertical ? 15 : 0,
      strings ? 12 : 0,
      (vertical ? 1.4 : -0.23) + 0.07 * Math.sin(t * 6),
      1,
      () => {
        if (strings) {
          brush(
            g,
            'M-34 -8Q-14 -5 17 -8L21 -6 33 -7 36 7 24 6 18 9Q-10 6 -35 10Z',
            '#211715',
            '#834523',
            '#2b1a16',
          );
          for (let i = -3; i <= 3; i++) {
            g.beginPath();
            g.moveTo(-31, i * 2);
            g.quadraticCurveTo(
              4,
              Math.sin(36 * t + i) * 1.6 + i * 1.8,
              31,
              i * 1.4,
            );
            g.strokeStyle = '#ffdf9e';
            g.lineWidth = 0.53;
            g.stroke();
          }
          for (let i = 0; i < 9; i++)
            spark(g, 26 - i * 6, 6, 1.4, '#fbd18a', 1);
          spark(g, 16 * Math.sin(9 * t), 1, 6, '#94dbbc', 0.92);
        } else {
          brush(
            g,
            'M-35 -3Q-36 0 -35 3L35 3 35 -3Z',
            '#182a22',
            '#c39547',
            '#234a32',
          );
          for (let i = -3; i <= 3; i++) {
            g.fillStyle = '#1d261b';
            g.beginPath();
            g.ellipse(i * 5 + 3, -0.5, 1.5, 1.1, 0, 0, 6.29);
            g.fill();
          }
          for (let i of [-32, -24, 25, 31])
            layer(g, i, 0, 0, 1, () =>
              brush(g, 'M-1 -3H1V3H-1Z', '#24180a', '#f9df98', '#3a2e18'),
            );
          layer(g, -25, 2, vertical ? -1.3 : Math.sin(7 * t) * 0.3, 1, () =>
            brush(
              g,
              'M0 0Q-3 5 1 9L-3 20 1 18 2 22 4 19 3 8Q7 4 0 0',
              '#b88944',
              '#8b2114',
              '#be4d26',
            ),
          );
        }
      },
    );
  }
  function lunarBlade(g, x, y, angle) {
    layer(g, x, y, angle, 1, () => {
      brush(
        g,
        'M-17 4Q13 12 39 -15Q25 14 -17 10Z',
        '#16354c',
        '#e6fbff',
        '#3564a0',
      );
      brush(g, 'M-16 9Q19 13 38 -14Q26 8 -16 11', '#ffffee');
      brush(g, 'M-32 0L-14 5 -16 10 -34 4Z', '#183349', '#386182', '#142942');
      brush(g, 'M-12 -2L-14 7 -21 16 -20 8Z', '#a57029', '#f8d589', '#674c25');
    });
  }
  function lamp(g, x, y, t) {
    layer(g, x, y, 0.12 * Math.sin(7 * t), 1, () => {
      brush(
        g,
        'M-13 14Q-7 27 0 19Q6 28 13 14ZM-11 13L-9 -6 0 -13 10 -6 12 13ZM-8 9L-6 -4 0 -8 7 -4 9 9Z',
        '#2a2137',
        '#8a673d',
        '#37203d',
      );
      spark(g, 0, 1, 17, '#8966ce', 0.85);
      printInk(g, 4, 0, 1 + 2 * Math.sin(t * 5), 12, 19);
    });
  }

  function scripture(g, x, y, t, open) {
    layer(g, x, y, -0.13, 1, () => {
      const w = 10 + 19 * open;
      g.scale(w / 29, 1);
      brush(
        g,
        'M-28 -16Q0 -19 28 -15V15Q0 12 -28 16Z',
        '#8e602e',
        '#fff3d1',
        '#f1dfb1',
        '#977544',
      );
      for (const s of [-1, 1])
        layer(g, s * 28, 0, 0, 1, () =>
          brush(g, 'M-2 -19H2V19H-2Z', '#423229', '#d19c4b', '#563a2b'),
        );
      g.fillStyle = '#453329';
      g.font = '7px serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      Array.from('天地有正气杂然赋流形下则为河岳上则为日星').forEach((c, i) =>
        g.fillText(
          c,
          20 - 8 * Math.floor(i / 4),
          -11 + 7 * (i % 4) + Math.sin(t * 5 + i) * 0.5,
        ),
      );
    });
  }
  function chain(g, x, y, r, n, t) {
    layer(g, x, y, r, 1, () => {
      for (let i = 0; i < n; i++)
        layer(g, 6 * i, Math.sin(i * 0.7 + t * 5) * 2, 0, 1, () => {
          g.scale(1, i % 2 ? 0.48 : 1);
          brush(
            g,
            'M-2 -3H2C7 -3 7 3 2 3H-2C-7 3 -7 -3 -2 -3ZM-2 -1.35H2C5 -1 5 1 2 1.35H-2C-5 1 -5 -1 -2 -1.35Z',
            '#241831',
            '#bba3c5',
            '#353148',
            '#191626',
          );
        });
    });
  }
  function palm(g, x, y, scale, angle, demon = false) {
    layer(g, x, y, angle, scale, () => {
      const pigment = demon
        ? ['#241420', '#9f3620', '#291723']
        : ['#9d5f1d', '#ffe4a0', '#b97d2d'];
      spark(g, 0, 0, 35, demon ? '#ae2920' : '#f4bb46', 0.45);
      brush(
        g,
        'M-9 23Q-9 15 -15 8C-26 -9 -19 -10 -12 0L-13 -17Q-11 -23 -8 -18L-6 -5 -6 -24Q-4 -29 -1 -25L0 -5 1 -26Q4 -31 6 -26L6 -4 8 -21Q11 -25 13 -19L13 0Q13 9 9 15L9 23Z',
        ...pigment,
      );
      brush(
        g,
        'M-13 0Q4 -1 -6 15Q-2 4 -13 0M-5 0Q6 4 11 -2Q6 7 -5 0',
        '#81501d',
      );
      if (demon)
        for (let i = 0; i < 4; i++)
          layer(g, i * 7 - 10, -[17, 24, 26, 20][i], 0, 1, () =>
            brush(
              g,
              'M-2 1Q-3 -8 6 -10Q2 -6 2 1Z',
              '#231524',
              '#9b4b31',
              '#210f15',
            ),
          );
      else lotus(g, 2, 8, 13, 0.8, false);
    });
  }
  function aspect(g, t, demon) {
    const dark = demon ? '#491a23' : '#935321',
      lit = demon ? '#e26a45' : '#ffe2a0';
    layer(
      g,
      0,
      -10,
      0,
      1,
      () => {
        spark(g, 0, -3, 47, lit, 0.7);
        brush(
          g,
          'M-31 24Q-27 14 -9 8L-6 1H6L9 8Q27 14 31 24Q0 19 -31 24Z',
          dark,
          lit,
          dark,
        );
        brush(
          g,
          'M-14 -6Q-18 -25 -6 -26Q0 -38 6 -26Q20 -21 14 -7L18 -10Q18 6 12 4Q0 26 -12 4Q-18 6 -18 -10Z',
          dark,
          lit,
          dark,
        );
        for (const side of [-1, 1]) {
          g.save();
          g.scale(side, 1);
          if (demon)
            brush(g, 'M8 -12Q15 -12 23 -32Q27 -12 10 -5Z', dark, lit, dark);
          brush(
            g,
            demon ? 'M1 -2L13 -10 8 -2Z' : 'M2 -3Q8 -1 12 -4Q9 1 2 -3',
            dark,
          );
          g.restore();
        }
        spark(g, 0, -10, 5, lit, 0.9);
      },
      0.87,
    );
  }
  function featherWing(g, x, y, t, scale) {
    for (const dir of [-1, 1])
      layer(g, x, y, dir * (-0.37 + 0.51 * Math.cos(t * 6)), scale, () => {
        g.scale(dir, 1);
        for (let i = 0; i < 8; i++)
          layer(g, 0, 0, i * 0.135 - 0.84, 1 - i * 0.054, () => {
            brush(
              g,
              'M0 0Q21 -12 49 -4Q28 6 0 3ZM12 0L42 -3 19 1Z',
              '#132534',
              '#567887',
              '#e1d9bc',
              '#23445a',
            );
          });
      });
  }
  function dragon(g, x, y, t, dir) {
    layer(g, x, y, 0, 1, () => {
      g.scale(dir, 1);
      for (let i = 25; i >= 0; i--) {
        const q = i / 25;
        layer(
          g,
          24 - 61 * q,
          11 * Math.sin(8 * q + t * 6),
          0.44 * Math.cos(8 * q + t * 6),
          1 - 0.71 * q,
          () => {
            brush(
              g,
              'M-5 0L-8 -11 -1 -6Q9 -4 3 6Q-6 7 -5 0',
              '#563511',
              '#ffdc74',
              '#ad6820',
            );
            brush(g, 'M-2 0Q2 2 4 -2Q5 4 -2 0', '#73401d');
          },
        );
      }
      layer(g, 24, 11 * Math.sin(t * 6), 0.22 * Math.cos(t * 6), 1, () => {
        brush(
          g,
          'M4 -6L-11 -21 -8 -12 -18 -16 -5 -4M4 -5L14 -16 6 -4',
          '#603b23',
          '#c48623',
          '#805215',
        );
        brush(
          g,
          'M-11 -7L-16 -10 -4 -9Q6 -12 9 -4L17 -2 18 3 7 3 14 7 2 8 -4 5 -16 10 -11 3 -18 2Z',
          '#56361b',
          '#f6c653',
          '#844320',
        );
        brush(
          g,
          'M5 -3L15 -5Q28 -12 27 1Q23 -9 16 -3ZM8 4Q22 15 29 1Q23 17 8 4',
          '#885529',
        );
        spark(g, 4, -4, 3, '#ac3024', 1);
      });
    });
  }
  function carp(g, x, y, t, dir) {
    layer(g, x, y, -dir * Math.cos(t * Math.PI) * 0.64, 1, () => {
      g.scale(dir, 1);
      layer(g, -27, 0, 0.43 * Math.sin(t * 10), 1, () => {
        brush(
          g,
          'M4 0Q-9 -18 -25 -14Q-22 -7 -15 0Q-25 7 -22 19Q-7 16 4 0',
          '#142d39',
          '#43839a',
          '#162e43',
        );
      });
      brush(
        g,
        'M-35 0Q-10 -17 -19 -23L1 -15C37 -26 50 3 29 11Q6 24 -35 0',
        '#163651',
        '#367d94',
        '#9ec7cc',
        '#e7e7c9',
      );
      brush(g, 'M-13 10Q22 17 39 1Q22 24 -13 10', '#f4efdd');
      brush(g, 'M12 2Q4 7 -8 22Q8 22 16 2', '#133744', '#366374', '#14283a');
      brush(
        g,
        'M18 -13Q9 -4 17 7Q6 0 18 -13M20 3Q28 5 37 1Q31 6 20 3',
        '#123447',
      );
      for (let row = 0; row < 3; row++)
        for (let i = 0; i < 7; i++)
          layer(
            g,
            8 - i * 4 + (row % 2) * 2,
            row * 3 - 7 + 0.02 * i * i,
            0,
            0.75,
            () => brush(g, 'M-3 -2Q-1 2 3 -2Q-1 5 -3 -2', '#ceeddd'),
            0.69,
          );
      layer(g, 25, -4, 0, 1, () => {
        brush(g, 'M-5 1Q0 -5 5 -1Q0 4 -5 1', '#092337');
        spark(g, 0, 0, 2.6, '#efc258', 1);
      });
    });
  }
  function sweptWater(g, x, y, t, dir, size) {
    layer(g, x, y, 0, 1, () => {
      g.scale(dir, 1);
      printInk(g, 8, 0, 0, size, size * 0.82);
      for (let i = 0; i < 15; i++) {
        const q = (t + i * 0.39) % 1;
        spark(
          g,
          (q - 0.28) * size,
          -Math.sin(q * 3.14) * (13 + (i % 7)) - 5,
          2 + (i % 3),
          '#5ca4b0',
          1 - q,
        );
      }
    });
  }

  const sectOf = new Map();
  for (const [sect, names] of Object.entries({
    凌霄: [
      '断尘',
      '惊雷',
      '临渊',
      '惊鸿掠影',
      '破极剑意',
      '长驱直入',
      '万锋归一',
    ],
    九劫: [
      '万钧雷狱',
      '五雷天罚',
      '震霄雷音',
      '宁心诀',
      '引雷入体',
      '阴阳双霆',
      '渡劫天雷',
      '断脉雷敕',
    ],
    广寒: [
      '时之月',
      '月刃',
      '月影摇光',
      '月凝',
      '新月步',
      '桂花醉',
      '碎玉击',
      '广寒清辉',
    ],
    天衍: [
      '森罗缚',
      '焚天流火',
      '山河倾覆',
      '天锋一线',
      '沧海横流',
      '澄灵诀',
      '五气归元',
    ],
    白鹿: ['失魂', '定身', '乱神', '失念', '诛邪', '护身', '噤声', '清心'],
    大雷音: [
      '地涌金泉',
      '寂灭雷音',
      '如来印',
      '三世往生',
      '九龙驭风',
      '二十诸天',
      '返本归源',
      '天降莲花',
      '我入地狱',
    ],
    无相: [
      '一念生相',
      '斩业火',
      '迷心障',
      '一念成佛',
      '一劫为魔',
      '佛心度厄',
      '无相开藏',
      '魔临无间',
    ],
    幽都: [
      '裂魂咒',
      '销魂蚀骨',
      '摄魂',
      '洞幽法眼',
      '幽影遁',
      '涤魂诀',
      '拘灵术',
      '魂契共鸣',
      '舍命渡魂',
    ],
    万窍: [
      '万壑生潮',
      '裂云',
      '共潮生',
      '以血催潮',
      '飞流吟',
      '朔风斩',
      '鲲翻沧海',
      '鹏啸九霄',
      '聚声',
    ],
    啸月: [
      '兽形',
      '狮搏',
      '鹏击',
      '连环击',
      '镇形',
      '养息',
      '裂甲狂身',
      '振翼破阵',
      '合息',
    ],
  }))
    for (const n of names) sectOf.set(n, sect);
  const healNames = new Set(
    '地涌金泉 三世往生 返本归源 天降莲花 回元诀 养元诀 续命诀 抱元诀 归真诀 还魂诀 涤尘诀 澄天诀 玉露回春 逆命诀 渡厄归生 返血 滋荣'.split(
      ' ',
    ),
  );
  const manaNames = new Set('养息 聚灵诀 归灵诀'.split(' '));
  function perform(name, t, phase, hit = 0, a, b, kind) {
    const sect = name === '燎原' ? '天衍' : sectOf.get(name),
      main = designs.get(name)?.[0];
    const heal = kind === 'heal' || (kind !== 'mana' && healNames.has(name)),
      mana = kind === 'mana' || manaNames.has(name);
    const wind = main === '风' || /九龙驭风|御风术|飞流吟|风起龙游/.test(name);
    const sword = main === '剑' || sect === '凌霄',
      thunder = main === '雷' || sect === '九劫';
    if (!sect && !heal && !mana && !wind && !thunder && !sword && main !== '月')
      return false;
    const g = ctx,
      { sin, cos, PI } = Math;
    const flight = phase === 'flight',
      cast = phase === 'cast',
      impact = phase === 'impact',
      self = phase === 'self';
    const s = b?.size || 1;
    const u = t * t * (3 - 2 * t),
      v = 1 - u,
      p = sin(PI * t),
      odd = hit % 2 ? -1 : 1;
    const dx = flight && a ? (a.x - b.x) / s : 0,
      dy = flight && a ? (a.y - b.y) / s : 0;
    const top = b ? Math.min(153, Math.max(12, (b.y - 7) / s)) : 39;
    const X = dx * v,
      Y = dy * v,
      dir = dx > 0 ? -1 : 1;
    const aim = dx || dy ? Math.atan2(-dy, -dx) : -0.72;
    const alpha = flight
      ? Math.min(1, t * 8)
      : cast || self
        ? Math.min(1, p * 1.6)
        : Math.min(1, (1 - t) * 1.8);
    g.save();
    if (flight) {
      g.translate(b.x, b.y);
      g.scale(s, s);
    }
    g.globalAlpha *= alpha;
    function fan(n, fn) {
      for (let i = 0; i < n; i++) fn(i - (n - 1) / 2, i);
    }
    function motes(x, y, color, r = 24, n = 13) {
      for (let i = 0; i < n; i++) {
        const q = (t * 0.9 + i * 0.317) % 1;
        const angle = i * 2.4 + hit;
        spark(
          g,
          x + cos(angle) * r * q,
          y + sin(angle) * r * q - 8 * q,
          2 + (i % 4),
          color,
          sin(PI * q) * 0.92,
        );
      }
    }
    if (sect === '万窍' && cast) {
      instrument(g, name, t);
    } else if (heal || mana) {
      const height =
        name === '天降莲花'
          ? -top * 0.7 * v
          : name === '地涌金泉'
            ? 28 * v
            : Y - p * 18;
      const x = /天降莲花|地涌金泉/.test(name) ? 0 : X;
      if (name === '地涌金泉')
        fan(5, (k) => {
          for (let i = 0; i < 7; i++) {
            const q = (t + i / 7) % 1;
            spark(g, k * 8 * q, 19 - 41 * sin(q * PI), 5, '#19905d', 1 - q);
          }
        });
      if (name === '返本归源') {
        palm(g, x, height + 12, 0.59, -1.14);
        spark(g, x + 4, height, 11, '#26b756', 0.84);
      }
      if (name === '三世往生')
        fan(3, (k) => lotus(g, k * 20 * p, 19 - 28 * u, 17, p));
      vitality(g, x, height, t, name, mana);
    } else if (sword) {
      const blade = (x, y, l, r, style = 0) => jian(g, x, y, l, r, t, style);
      if (cast && name === '临渊') {
        layer(g, -11, 6, -0.28, 1, () => {
          brush(g, 'M-8 -16H8V22H-8Z', '#151d26', '#87381a', '#23212a');
          brush(
            g,
            'M-8 -16H8V-11H-8ZM-8 14H8V19H-8Z',
            '#875122',
            '#f1d589',
            '#53361b',
          );
          fan(3, (k) =>
            blade(k * 12 * u, -12 - 17 * u, 38, -PI / 2 + 0.42 * k * u, 2),
          );
        });
      } else if (cast) {
        blade(0, -8 * u, 49, -PI / 2 + v * 0.79, 2);
      } else if (name === '惊雷') {
        for (let i = 0; i < 4; i++) {
          const a = (i * PI) / 2 + u * PI;
          blade(21 * cos(a), 21 * sin(a), 39, a + PI / 2, 2);
        }
        spark(g, 0, 0, 28, '#599fc5', 0.4);
      } else if (name === '破极剑意') {
        fan(5, (k) =>
          blade(
            k * 12 * p,
            8 - 22 * p + Math.abs(k) * 6,
            66 - Math.abs(k) * 11,
            -PI / 2 + k * 0.39 * p,
            1,
          ),
        );
      } else if (name === '临渊') {
        fan(3, (k) =>
          blade(
            k * (14 + v * 12),
            -top * 0.76 * v - 16 - Math.abs(k) * 8,
            60 - Math.abs(k) * 16,
            PI / 2 + k * 0.16,
            2,
          ),
        );
      } else if (name === '万锋归一' && hit < 0) {
        blade(0, -top * 0.57 * v, impact ? 67 : 108, PI / 2, 1);
        motes(0, 0, '#e1b257', 36);
      } else if (name === '万锋归一') {
        fan(3, (k) => {
          const a = hit * 2.4 + k * 0.55;
          const d = impact ? 21 * v : 25 + (56 + 8 * k) * v;
          blade(cos(a) * d, sin(a) * d, 54 - 10 * Math.abs(k), a + PI, 1);
        });
      } else if (name === '惊鸿掠影') {
        breeze(g, X, Y - 22 * p, 68, t, -dir * 0.32);
        blade(X, Y - 32 * p, 64, aim - dir * 0.45 * cos(PI * t), 2);
      } else if (name === '天锋一线') {
        layer(g, X, Y, aim, 1, () => {
          fan(5, (k) =>
            layer(g, 8 * Math.abs(k), k * 17 * v, k * 0.44 * v, 1, () =>
              brush(
                g,
                'M-30 0L-8 -3 37 0 -9 3Z',
                '#613414',
                '#fbd377',
                '#8c5420',
              ),
            ),
          );
          spark(g, 28, 0, 15, '#d49f38', 0.94);
        });
      } else if (name === '长驱直入') {
        const f = 1 - t ** 2;
        const x = dx * f,
          y = dy * f;
        fan(3, (k) => {
          if (k) spark(g, x - k * 4, y + k * 5, 19, '#7fcce5', 0.42);
        });
        blade(x, y, impact ? 63 : 88 + 21 * t, aim, 1);
      } else {
        const k = (hit % 3) - 1;
        const x = X - 18 * k * p * sin(aim),
          y = Y + 18 * k * p * cos(aim);
        const angle = flight
          ? aim + k * 0.75 * cos(PI * t)
          : -0.15 + k * 0.83 + odd * 0.54 * (u - 0.5);
        blade(x, y, flight ? 78 : 55, angle, hit % 3);
        motes(x + cos(angle) * 25, y + sin(angle) * 25, '#75b2d3', 13);
      }
      if (impact) motes(0, 0, '#4b9fcb', 34, 19);
    } else if (thunder) {
      if (name === '宁心诀') {
        lotus(g, X, Y + 11, 39, u, false);
        fan(2, (k) =>
          lightning(g, X + k * 32, Y - 22, X, Y, 3 + t * 6, '#5578ad', 0.77),
        );
      } else if (cast) {
        for (let i = 0; i < 3; i++)
          lightning(
            g,
            18 * cos(i * 2 + t * 5),
            -23,
            0,
            4,
            Math.floor(t * 8) + i,
            '#514597',
            1.4,
          );
      } else if (impact) {
        for (let i = 0; i < 3; i++)
          lightning(
            g,
            0,
            -14,
            19 * sin(i * 3.8 + hit),
            18,
            7 * t + i,
            '#6357b4',
            1.4,
          );
        motes(0, 0, '#5a62cd', 28);
      } else {
        tempest(g, 0, 0, top, t, name, hit);
        if (name === '震霄雷音' || name === '寂灭雷音')
          layer(g, 0, -top * 0.69, 0.3 * sin(t * 14), 1, () =>
            printInk(g, 3, 0, 0, 39, 42),
          );
        if (name === '引雷入体')
          fan(3, (k) =>
            lightning(g, k * 33, -24, 0, 8, t * 7 + k, '#4969cd', 1.8),
          );
        if (name === '断脉雷敕') talisman(g, 0, -top * v * 0.56, 1.25, '敕', t);
      }
    } else if (sect === '广寒' || main === '月') {
      let x = X,
        y = Y,
        r = cast ? 15 : 22,
        lit = 0.3,
        turn = 0;
      if (cast) {
        y = -16 * u;
        turn = -v * 0.8;
      } else
        switch (name) {
          case '时之月':
            lit = 0.15 + 0.85 * p;
            turn = t > 0.5 ? PI : 0;
            y = -18 * p;
            break;
          case '月刃':
            y += odd * 15 * p;
            turn = aim + PI + odd * 0.5 * cos(PI * t);
            r = 24;
            break;
          case '月影摇光':
            x += 17 * sin(t * 6.28);
            y -= 28 * p;
            lit = 0.65;
            turn = 2 * u;
            fan(2, (k) => moon(g, x + k * 44, y + k * 23, 10, 0.24, -k * PI));
            break;
          case '月凝':
            x = 0;
            y = -31 + 16 * u;
            lit = 1;
            motes(0, 5, '#5e9fc6', 27);
            break;
          case '新月步':
            x = 26 * sin(2 * PI * t);
            y = 13 * cos(2 * PI * t);
            turn = -1.5 + t * 3;
            r = 17;
            break;
          case '桂花醉':
            lit = 1;
            y = -21;
            layer(g, -12, -21, 0.11 * sin(t * 5), 1, () => {
              brush(
                g,
                'M-28 -12Q-16 -7 7 -9L24 -16 10 -7 25 -4Q-12 -9 -18 -1L-14 -6Z',
                '#543725',
              );
              fan(5, (k) =>
                layer(g, 8 * k, -8, k * 0.7, 0.84, () =>
                  brush(
                    g,
                    'M0 0Q-10 -11 -16 -5Q-11 2 0 0',
                    '#455933',
                    '#839553',
                    '#192f2a',
                  ),
                ),
              );
            });
            for (let i = 0; i < 14; i++) {
              const q = (i * 0.313 + t) % 1;
              layer(
                g,
                sin(i * 12 + q * 4) * 28,
                68 * q - 34,
                q * 5,
                0.46,
                () => {
                  for (let j = 0; j < 5; j++) {
                    g.rotate(1.257);
                    brush(
                      g,
                      'M0 0C-10 -12 10 -12 0 0',
                      '#b87722',
                      '#ffcf57',
                      '#a9671d',
                    );
                  }
                },
              );
            }
            break;
          case '碎玉击':
            turn = 4 * t;
            lit = 0.82;
            r = 19;
            fan(6, (k, i) =>
              spark(g, x + 23 * cos(i), y + 20 * sin(i), 7, '#499fbb', 0.8),
            );
            break;
          case '广寒清辉':
            lit = 1;
            x = 0;
            y = -top * 0.57 * v - 14;
            r = 25;
            for (let i = 0; i < 17; i++)
              spark(
                g,
                cos(i * 4) * 18,
                y + (14 - y) * ((t + 0.38 * i) % 1),
                4,
                '#86bbdc',
                0.85,
              );
            break;
        }
      moon(g, x, y, r, lit, turn);
      if (!cast && ['月刃', '月影摇光', '碎玉击', '广寒清辉'].includes(name))
        lunarBlade(g, x, y + 10, aim + odd * (t - 0.55) * 1.74);
      if (name === '月影摇光' && flight)
        layer(
          g,
          x,
          y + 22,
          0,
          1,
          () => {
            g.scale(1, -0.24);
            moon(g, 0, 0, r, 0.67, turn);
          },
          0.62,
        );
      if (lit > 0.7) wash(g, x + 21 * (u - 0.5), y + 10, 57, 9, t, 0.51);
      motes(x, y, '#609dcc', 31, 10);
    } else if (wind) {
      const cyclone = /裂云|九龙驭风|风起龙游/.test(name);
      if (cyclone)
        fan(3, (k) =>
          breeze(
            g,
            X + 8 * k,
            Y + k * 13 - 12 * p,
            64 - 13 * k,
            (t + 0.3 * k + 1) % 1,
            k * 0.14,
          ),
        );
      else
        breeze(
          g,
          X,
          Y - 20 * p,
          impact ? 53 : 82,
          t,
          name === '朔风斩' ? -0.77 : 0.27 * cos(t * PI),
        );
      if (name === '九龙驭风') dragon(g, X, Y - 19 * p, t, dir);
      if (name === '飞流吟') sweptWater(g, X, Y - 16 * p, t, dir, 30);
    } else {
      switch (sect) {
        case '白鹿': {
          const word = decree[name];
          if (cast) {
            if (name === '诛邪') scripture(g, 0, -8, t, u);
            if (name === '噤声') talisman(g, 0, 0, 0.85, '禁', t, true);
            else pen(g, -17 + 34 * u, 12 * sin(t * 7), t, 0.88);
          } else {
            if (name === '护身' || name === '清心')
              fan(3, (k) =>
                layer(
                  g,
                  30 * sin(t * 6 + k * 2),
                  13 * cos(t * 6 + k * 2),
                  k * 0.25,
                  0.49,
                  () => scripture(g, 0, 0, t, p),
                  0.7,
                ),
              );
            if (name === '失魂') printInk(g, 4, -16, -22 * u, 19, 27, p);
            if (name === '乱神') g.rotate(0.4 * sin(t * 13));
            if (name === '失念') wash(g, 14 * v, 0, 63, 55, u, 0.78);
            talisman(
              g,
              0,
              name === '定身' ? -25 * v : 0,
              name === '噤声' ? 1.28 : 1,
              word,
              impact ? 1 : t,
              !impact && name !== '噤声' && name !== '诛邪',
            );
          }
          break;
        }
        case '天衍': {
          if (name === '森罗缚') statusInk(g, 'tianyan.status.bind', t * 0.6);
          if (name === '燎原') {
            statusInk(g, 'tianyan.status.bind', 0.5);
            fan(3, (k) => printInk(g, 5, 15 * k, 10 - 20 * u, 24, 31));
          }
          if (name === '焚天流火')
            fan(3, (k) => {
              const x = (k * 29 - dir * 39) * v,
                y = -top * v + Math.abs(k) * 9;
              layer(g, x, y, 0.6 * dir, 1, () => {
                printInk(g, 5, 0, 0, 32, 56);
                motes(0, -21, '#d44017');
              });
            });
          if (name === '山河倾覆') {
            const y = cast ? 16 * v : -top * v * 0.76;
            layer(g, 0, y, cast ? 0 : PI * v, 1, () =>
              printInk(g, 6, 0, 0, cast ? 51 : 86, cast ? 37 : 58),
            );
            motes(0, y, '#976133', 40);
          }
          if (name === '沧海横流')
            fan(3, (k) =>
              sweptWater(g, X + k * 21, Y + k * 7, t, dir, 59 - 10 * k),
            );
          if (name === '澄灵诀') {
            sweptWater(g, X, Y + 17 * v, t, dir, 36);
            motes(X, Y, '#47a494');
          }
          if (name === '五气归元')
            fan(5, (k, i) => {
              const angle = i * 1.257 + t * 3,
                z = cast ? 28 * u : 39 * v + 6,
                x = z * cos(angle),
                y = z * sin(angle);
              printInk(g, [7, 1, 8, 5, 6][i], x, y, 20, 22);
              spark(
                g,
                x,
                y,
                7,
                ['#ffcf6c', '#3b9c55', '#458bd4', '#fa632a', '#b77028'][i],
                0.79,
              );
            });
          break;
        }
        case '大雷音':
          if (name === '如来印') palm(g, 0, -top * v * 0.7, 0.91, 0.14);
          if (name === '二十诸天')
            fan(3, (k) =>
              layer(g, 22 * k * v, -16 * p, k * 0.2, 0.78, () =>
                aspect(g, t, false),
              ),
            );
          if (name === '我入地狱') {
            aspect(g, t, false);
            for (let i = 0; i < 6; i++) {
              let q = (t + 0.052 * i) % 1;
              wash(g, dx * q, dy * q - 13 * sin(q * PI), 24, 27, q, 0.65);
            }
          }
          break;
        case '无相': {
          if (cast) aspect(g, t, /魔|斩业火|迷心障/.test(name));
          else if (name === '一念生相' || name === '无相开藏') {
            for (let side of [-1, 1])
              layer(
                g,
                side * (name === '无相开藏' ? 24 * p : 0),
                0,
                0,
                1,
                () => {
                  g.beginPath();
                  g.rect(0, -55, side * 45, 100);
                  g.clip();
                  aspect(g, t, side === 1);
                },
              );
            if (name === '无相开藏') scripture(g, 0, 14, t, u);
          } else if (name === '斩业火') {
            layer(g, X, Y - 27 * p, aim, 1, () => {
              printInk(g, 5, 0, 0, 46, 59);
              lunarBlade(g, 0, 0, 0.12);
            });
            motes(X, Y, '#d74c12');
          } else if (name === '迷心障') {
            fan(3, (k) =>
              printInk(g, 2, k * 21 * v, odd * k * 16 * p, 34, 8 + 25 * p, 0.8),
            );
          } else if (name === '佛心度厄') {
            fan(2, (k) => palm(g, k * (35 + 27 * v), 0, 0.78, -k * 0.95));
            spark(g, 0, 0, 29, '#479aca', 0.55);
          } else {
            if (name === '魔临无间') {
              layer(g, 0, -8, 0, 0.92, () => aspect(g, t, hit >= 0), 0.55 * v);
              fan(5, (k, i) =>
                printInk(
                  g,
                  hit >= 0 ? 5 : 4,
                  28 * cos(i * 1.257 + t * 4) * v,
                  28 * sin(i * 1.257 + t * 4) * v,
                  16,
                  22,
                  p,
                ),
              );
            }
            const demon =
              name === '一劫为魔' || (name === '魔临无间' && hit >= 0);
            palm(
              g,
              demon ? odd * 32 * v : 0,
              demon ? -28 * v : -Math.max(0, top - 29) * v,
              1.15,
              demon ? odd * (2.1 + u) : 0.12,
              demon,
            );
            motes(0, 0, demon ? '#ad3921' : '#d6942f');
          }
          break;
        }
        case '幽都':
          if (cast) lamp(g, 0, -10 * u, t);
          else
            switch (name) {
              case '裂魂咒':
                fan(2, (k) =>
                  printInk(g, 4, k * 47 * u, -17 * u, 23, 40, 0.93),
                );
                break;
              case '销魂蚀骨':
                fan(3, (k) => {
                  wash(g, k * 16, 20 - 19 * u, 26, 44, t, 0.59);
                  motes(k * 11, 10, '#518c47', 14, 7);
                });
                break;
              case '摄魂':
                palm(g, 0, 22 * v, 0.91, 0.45, true);
                printInk(g, 4, dx * u * 0.42, dy * u * 0.42 - 19 * p, 26, 43);
                break;
              case '洞幽法眼':
                printInk(g, 2, 0, -19 * u, 47, 4 + 28 * p);
                break;
              case '幽影遁':
                fan(6, (k) =>
                  wash(
                    g,
                    k * 5,
                    19 - 39 * ((t + 0.25 * k + 1) % 1),
                    29,
                    46,
                    t,
                    0.76,
                  ),
                );
                break;
              case '涤魂诀':
                lamp(g, X, Y - 19 * p, t);
                fan(3, (k) => printInk(g, 4, k * 17 * v, -18 * p, 14, 21, v));
                break;
              case '拘灵术':
                fan(2, (k) =>
                  chain(
                    g,
                    -23,
                    18 - 42 * u * (k + 0.5),
                    k * 1.53,
                    Math.ceil(11 * u),
                    t,
                  ),
                );
                break;
              case '魂契共鸣':
                lamp(g, 0, -12, t);
                if (flight) lamp(g, dx, dy - 12, t);
                motes(X, Y - 12, '#745194');
                break;
              case '舍命渡魂':
                printInk(g, 5, X, Y + 17 * p, 29, 41);
                motes(X, Y, '#a3302a');
                break;
            }
          break;
        case '万窍':
          if (self) instrument(g, name, t);
          if (cast) break;
          if (name === '鹏啸九霄') {
            featherWing(g, 0, -top * v, t, 1.28);
            apparition(g, 1, 0, -top * v, 61, 0.93, a?.pet);
          }
          if (name === '鲲翻沧海') {
            sweptWater(g, X, Y + 12, t, dir, 65);
            carp(g, X, Y - 28 * p, t, dir);
          }
          if (name === '万壑生潮')
            fan(3, (k) =>
              sweptWater(
                g,
                X - k * 23 * dir,
                Y + 6 * k,
                t + k * 0.23 + 1,
                dir,
                53,
              ),
            );
          if (name === '共潮生')
            fan(2, (k) => sweptWater(g, 44 * k * p, 16, t, -Math.sign(k), 37));
          if (name === '聚声' || name === '以血催潮')
            fan(7, (k, i) =>
              spark(
                g,
                k * 8,
                13 - 25 * ((i * 0.07 + t) % 1),
                6,
                name === '聚声' ? '#348b80' : '#bd392c',
                0.85,
              ),
            );
          break;
        case '啸月': {
          if (name === '兽形') break;
          if (name === '裂甲狂身') {
            statusInk(g, 'enemy.armor-break', t);
            motes(0, 0, '#c83426');
            break;
          }
          if (name === '合息') {
            motes(X, Y - 16 * p, '#a47c32');
            if (flight) apparition(g, 0, X, Y - 16 * p, 50, p, b?.pet);
            break;
          }
          const flying = name === '鹏击' || name === '振翼破阵';
          const y =
            name === '镇形' ? -top * v : Y - (flying ? 35 : odd * 19) * p;
          if (flying) featherWing(g, X, y, t, name === '鹏击' ? 0.89 : 1.29);
          if (flight)
            layer(g, X, y, 0, 1, () => {
              g.scale(-dir, 1);
              apparition(
                g,
                flying ? 1 : name === '狮搏' ? 2 : 0,
                0,
                0,
                62,
                0.93,
                a?.pet,
              );
            });
          if (!flight || t > 0.7)
            layer(
              g,
              0,
              0,
              name === '连环击' ? hit * 1.32 : name === '镇形' ? PI : 0.32,
              1,
              () => printInk(g, 11, 0, 0, 46, 47),
            );
          if (name === '振翼破阵') breeze(g, X, y, 74, t);
          break;
        }
      }
    }
    g.restore();
    return true;
  }
  function personal(g, name, t, pet) {
    g.save();
    const u = Math.sin(Math.PI * t);
    if (
      perform(name, t, 'self') &&
      !['兽形', '合息', '裂甲狂身'].includes(name)
    ) {
      g.restore();
      return;
    }
    if (name === '兽形' || name === '裂甲狂身')
      manifest(g, t, name === '裂甲狂身', pet);
    else if (name === '灵罡护体') {
      printInk(g, 13, 0, 20 - 17 * u, 48 * u, 54 * u, 0.88);
      for (let i = 0; i < 26; i++)
        spark(
          g,
          Math.cos(i * 2.4) * 20,
          18 - 42 * ((t + i * 0.31) % 1),
          3,
          '#629ca4',
          u,
        );
    } else if (name === '合息') {
      apparition(g, 0, -26 * (1 - t), -12 * u, 46, u, pet);
    } else {
      const design = designs.get(name);
      if (design) flourish(design, t, false, 0, name);
    }
    g.restore();
  }
  function exchange(a, b, t, name, design) {
    if (perform(name, t, 'flight', 0, a, b)) return;
    const s = b.size || 1;
    const reverse = name === '我入地狱';
    if (reverse) [a, b] = [b, a];
    if (!a) return;
    const mana = /养息|聚灵|归灵/.test(name);
    const healing = /诀$|往生|莲花|金泉|归源|回春|归生/.test(name);
    const pigment = reverse
      ? '#684774'
      : mana
        ? '#3b87a7'
        : healing
          ? '#438266'
          : '#b5813b';
    for (let j = 0; j < 20; j++) {
      const q = Math.max(0, Math.min(1, t * 1.55 - j * 0.027));
      const x = a.x + (b.x - a.x) * q;
      const y =
        a.y +
        (b.y - a.y) * q -
        Math.sin(Math.PI * q) * (18 + Math.sin(j) * 14) * s;
      spark(ctx, x, y, (2 + (j % 4)) * s, pigment, 0.86);
    }
    if (t > 0.45) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.scale(s, s);
      const v = (t - 0.45) / 0.55;
      if (name === '洞幽法眼') printInk(ctx, 2, 0, -15, 28, 20, v);
      else if (name === '佛心度厄' || name === '魂契共鸣')
        printInk(ctx, 13, 0, 4, 36, 39, v);
      else if (name === '幽影遁') wash(ctx, 0, 0, 54, 68, v, 0.79);
      else if (name === '养息')
        for (let i = 0; i < 5; i++)
          mark(
            '水',
            Math.sin(i * 9) * 14,
            18 - 29 * ((v + i * 0.4) % 1),
            0,
            0.54,
            pigment,
          );
      else if (design) mark(design[0], 0, 14 - 19 * v, 0, 1.5, pigment);
      ctx.restore();
    }
  }
  function flourish(design, t, cast, hit, name, kind) {
    if (perform(name, t, cast ? 'cast' : 'impact', hit, null, null, kind))
      return;
    const [main, move, count, end] = design;
    const mode = staging(name, design);
    const { sin, cos, PI } = Math;
    const color =
      mode === 'thunder'
        ? name === '阴阳双霆' && hit % 2
          ? '#926495'
          : '#527886'
        : motifs[main][0];
    const accent = motifs[end][0];
    ctx.save();
    if (cast) {
      const u = Math.min(1, t * 2.15);
      ctx.globalAlpha = 1 - Math.max(0, t - 0.42) / 0.58;
      for (let i = 0; i < 18 + count; i++) {
        const a = i * 2.4 + u * 0.84;
        const r = (1 - u * u) * (12 + (i % 16)) + 3;
        const y = mode === 'thunder' ? -u * 17 : mode === 'sword' ? 6 : 0;
        spark(
          ctx,
          r * cos(a),
          r * sin(a) + y,
          1.6 + (i % 4),
          i % 3 ? color : '#dfaf55',
          0.84,
        );
      }
      flash(0, mode === 'thunder' ? -17 : 0, 18, color, Math.sin(u * PI));
      ctx.restore();
      return;
    }
    const hold = 0.09;
    const age = Math.max(0, (t - hold) / (1 - hold));
    const u = 1 - (1 - age) ** 3;
    ctx.globalAlpha = Math.min(1, (1 - t) * 1.9);
    const stamp = {
      firestorm: 5,
      vine: 1,
      lotus: 1,
      guard: 13,
      stamp: 10,
      mist: 9,
      tide: 8,
      echo: 3,
    }[mode];
    if (stamp !== undefined) {
      const h = mode === 'lotus' || mode === 'tide' ? 23 : 36;
      printInk(
        ctx,
        stamp,
        0,
        mode === 'lotus' ? 13 - 8 * u : 4 - 7 * u,
        30 + 15 * u,
        h,
        0.7 * (1 - age),
      );
    }
    if (mode === 'thunder' || mode === 'fall') {
      for (const side of [-1, 1]) {
        wash(ctx, side * 17 * u, 15 - 6 * u, 15 + 32 * u, 10 + 24 * u, t, 0.75);
        if (mode === 'fall')
          printInk(
            ctx,
            main === '岩' ? 6 : 5,
            side * 10 * u,
            8 - 6 * u,
            23,
            32,
            0.85 * (1 - age),
          );
      }
    }
    if (mode === 'sword' || mode === 'moon' || mode === 'cut') {
      ctx.save();
      ctx.rotate((hit % 2 ? 1 : -1) * 0.74);
      for (let i = 0; i < 8; i++)
        wash(
          ctx,
          (i - 3.5) * 7 * u,
          Math.sin(i * 4) * 3,
          20,
          9 + 5 * sin(i),
          t,
          0.68,
        );
      ctx.restore();
    }
    const seed = end.charCodeAt(0) + move.charCodeAt(0) + hit * 19;
    for (let i = 0; i < 30 + Math.min(18, count * 2); i++) {
      const a = i * 2.399 + seed;
      const v = 9 + ((seed + i * 37) % 23);
      let x = cos(a) * v * u,
        y = sin(a) * v * u;
      switch (mode) {
        case 'sword':
        case 'cut':
          x *= 0.96;
          y = (hit % 2 ? x : -x) * 0.75 + y * 0.4;
          break;
        case 'thunder':
        case 'fall':
        case 'tide':
          y = 13 - Math.abs(sin(a)) * v * 1.4 * u + 24 * age * age;
          break;
        case 'lotus':
        case 'vine':
          y = 19 - v * 1.6 * u;
          x += sin(i + age * 4) * 3;
          break;
        case 'mist':
        case 'guard':
          x = v * cos(a + u * 2);
          y = v * sin(a + u * 2);
          break;
        case 'moon':
          x = cos(a + t) * v * u;
          y = sin(a + t) * v * u;
          break;
        default:
          y += 12 * age * age;
      }
      if (i % 3 === 0) {
        ctx.fillStyle = i % 2 ? '#383630' : accent;
        ctx.beginPath();
        ctx.ellipse(x, y, 0.56 + (i % 2), 1.2 + 2 * (1 - u), a, 0, tau);
        ctx.fill();
      } else spark(ctx, x, y, 1.7 + (i % 4), i % 4 ? color : '#e5b354', 0.85);
    }
    flash(0, 0, 28, color, Math.max(0, 1 - age * 4));
    ctx.restore();
  }

  function element(name) {
    if (/雷|电|霆|shock|lightning|thunder|electr/i.test(name)) return 'shock';
    if (/毒|蛊|瘴|poison|venom/i.test(name)) return 'poison';
    if (/火|炎|焰|灼|焚|burn|flame|fire/i.test(name)) return 'fire';
    if (/冰|冻|寒|霜|frost|freeze|ice\b/i.test(name)) return 'frost';
  }

  function statusFx(e, unit, display) {
    if (phaseArt.has(e.statusId)) return 'buff';
    const status = unit.statuses?.find((s) => s.id === e.statusId);
    return auraKind(
      status ?? { id: e.statusId, name: display?.statuses?.[e.statusId] ?? '' },
    );
  }

  // 一次行动可同时造成多段伤害、吸血、反击、附加异常。每个落点只取结算事件中的 ID。
  function cues(events, units, display) {
    const result = [];
    const counts = new Map();
    let actor,
      magic,
      name,
      still = 0;
    const hits = new Map();
    const basic = {
      attack: '普攻',
      defend: '防御',
      protect: '保护',
      summon: '召唤',
    };
    const normalize = (value) =>
      String(value ?? '')
        .trim()
        .replace(/[！!]+$/u, '');
    let pending,
      finisher,
      action = 0;
    function strike(e) {
      const kind =
        e.kind === 'physical'
          ? 'slash'
          : (actor === e.sourceId && magic) ||
            (e.kind === 'spell' ? 'spell' : 'fixed');
      const hit = hits.get(e.targetId) ?? 0;
      hits.set(e.targetId, hit + 1);
      const cue = add(
        e.targetId,
        kind,
        e.sourceId,
        true,
        e.sourceId === actor ? name : undefined,
        hit,
      );
      if (cue) {
        cue.strike = true;
        if (cue.skill === '万锋归一') {
          if (finisher) finisher.hit = hit - 1;
          finisher = cue;
          cue.hit = -1;
        }
        if (cue.skill === '魔临无间' && still > 0) {
          cue.hit = -1;
          still--;
        }
      }
      if (cue) {
        cue.damageKind = e.kind;
        cue.damageSource = e.sourceId;
        if (e.crit && (e.kind === 'physical' || e.kind === 'spell'))
          cue.critical = e.kind;
        if (e.type === 'damage') cue.amount = e.amount;
      }
      return cue;
    }
    function add(
      id,
      kind,
      source,
      travel = false,
      skill = travel && actor != null && source === actor ? name : undefined,
      hit = 0,
    ) {
      if (!units.has(id)) return;
      const index = counts.get(id) ?? 0;
      counts.set(id, index + 1);
      result.push({
        action,
        skill,
        design: designs.get(skill),
        hit,
        id,
        kind,
        source: travel && source !== id && units.has(source) ? source : null,
        index,
      });
      return result.at(-1);
    }
    for (const { event: e } of events) {
      switch (e.type) {
        case 'actionStart':
          action++;
          pending = undefined;
          actor = e.unitId;
          hits.clear();
          finisher = undefined;
          still = 0;
          name = normalize(
            e.skillName ??
              namedSkills.get(e.command?.skillId) ??
              display?.skills?.[e.command?.skillId] ??
              basic[e.command?.type] ??
              e.command?.skillId,
          );
          magic = element(name);
          const cast = add(actor, 'cast', null, false, name);
          if (cast && name === '合息')
            cast.source = units.get(actor)?.pet?.id ?? null;
          break;
        // 引擎先发 hit，后结算保护分摊、护盾和伤害。全额吸收时也保留命中动画。
        case 'hit':
          pending = strike(e);
          if (e.fury && !e.crit && e.kind === 'physical')
            add(e.targetId, 'fury');
          break;
        case 'damage':
          if (
            pending &&
            pending.damageSource === e.sourceId &&
            pending.id === e.targetId &&
            pending.damageKind === e.kind
          ) {
            pending.amount = e.amount;
            pending = undefined;
          } else strike(e);
          break;
        case 'miss':
          add(e.targetId, 'miss');
          break;
        case 'heal':
          {
            const healed = add(e.targetId, 'heal', e.sourceId, true);
            if (healed) {
              healed.damageSource = e.sourceId;
              healed.damageKind = 'heal';
              healed.amount = e.amount;
            }
          }
          break;
        case 'unitRevived':
          add(e.unitId, 'heal', null, false, name);
          break;
        case 'mpRestore':
          add(e.unitId, 'mana', null, false, name);
          break;
        case 'mpDamage':
          add(e.targetId, 'harm');
          break;
        case 'mpCost':
          if (e.absorbedDamage) add(e.unitId, 'absorb');
          break;
        case 'barrierChanged':
          // 冰量由关联的冰冻状态展示，避免额外触发普通护盾。
          if (iceBarrier(e.barrierId)) {
            if (e.reason === 'absorbed' && e.before > 0 && e.after === 0)
              add(e.unitId, 'shatter');
            break;
          }
          add(
            e.unitId,
            e.after === 0
              ? 'break'
              : e.reason === 'absorbed' || e.after < e.before
                ? 'absorb'
                : 'shield',
            e.sourceId,
            e.after > e.before,
            e.barrierId === 'youdu.barrier.sacrifice' && e.after > e.before
              ? '返血'
              : undefined,
          );
          break;
        case 'protectTrigger':
          add(e.protectorId, 'shield');
          break;
        case 'statusApplied':
          if (phaseArt.has(e.statusId)) break;
          if (e.statusId === 'xiaoyue.status.transform') {
            if (
              !result.some(
                (c) =>
                  c.id === e.unitId && ['兽形', '裂甲狂身'].includes(c.skill),
              )
            )
              add(e.unitId, 'cast', null, false, '兽形');
            break;
          }
          if (units.has(e.unitId)) {
            const cue = add(
              e.unitId,
              statusFx(e, units.get(e.unitId).unit, display),
              e.sourceId,
              true,
            );
            if (negative.has(e.statusId)) cue.statusId = e.statusId;
          }
          break;
        case 'statusRemoved':
          if (!frozenStatus.test(e.statusId) && !phaseArt.has(e.statusId))
            add(e.unitId, 'clean', e.sourceId, false, name);
          break;
        case 'petSummoned':
          add(e.petId, 'summon', e.unitId, true);
          break;
        case 'unitCaptured':
          add(e.targetId, 'seal');
          break;
        case 'wound':
          add(e.targetId, 'harm');
          break;
        case 'woundChanged':
          add(e.targetId, e.after > e.before ? 'harm' : 'heal');
          break;
        case 'mechanicTriggered':
          if (name === '魔临无间' && e.name?.startsWith('魔临无间 ·')) {
            still = Number(e.name.match(/寂念\s*(\d+)/)?.[1] ?? 0);
            break;
          }
          // 阴阳双霆的 afterStrike 指明本段颜色，法术连击重新从青霆开始。
          if (name === '阴阳双霆' && (e.name === '青霆' || e.name === '紫霆')) {
            const bolt = result.findLast(
              (c) =>
                c.skill === name && c.kind !== 'cast' && c.id === e.targetId,
            );
            if (bolt) {
              bolt.hit = e.name === '青霆' ? 0 : 1;
              break;
            }
          }
          add(
            e.targetId ?? e.sourceId,
            element(e.name) ?? 'cast',
            e.sourceId,
            !!e.targetId,
            e.name?.startsWith('魔临无间 ·')
              ? '魔临无间·心念'
              : normalize(e.name).replaceAll(' ', ''),
          );
          break;
      }
    }
    return result;
  }

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:40';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const tau = Math.PI * 2;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  function shape(path) {
    ctx.fill(new Path2D(path));
  }
  function radial(n, draw) {
    ctx.save();
    for (let i = 0; i < n; i++) {
      draw(i);
      ctx.rotate(tau / n);
    }
    ctx.restore();
  }

  // 头像半径归一化为 22。墨色外沿配浅色内芯，在宣纸和深色背景上均保留轮廓。
  function iceShards(g, t) {
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4,
        r = 8 + (12 + (i % 6)) * t;
      layer(
        g,
        r * Math.cos(a),
        r * Math.sin(a) + 6 * t * t,
        a + 3 * t,
        0.58 + 0.16 * (i % 4),
        () => {
          brush(
            g,
            'M-5 -4L6 -7 3 4 -2 7Z M-3 -3L3 3 1 -4Z',
            '#2f7fa8',
            '#f3ffff',
            '#83c8eb',
          );
        },
        1 - t,
      );
    }
  }
  function impact(kind, t, index) {
    if (kind === 'shatter' && !reduced.matches) {
      iceShards(ctx, t);
      return;
    }
    const color = colors[kind] ?? '#64878b';
    ctx.globalAlpha = Math.min(1, (1 - t) * 2);
    if (reduced.matches) {
      spark(ctx, 0, 0, 18, color, 0.6);
      return;
    }
    burst(color, t, kind === 'shield', index);
    if (kind === 'frost') frozen(ctx, t);
    else if (kind === 'seal') silence(ctx, t);
    else {
      for (let i = 0; i < 20; i++) {
        const a = i * 2.4 + t;
        const r =
          kind === 'shield'
            ? 21
            : kind === 'break'
              ? 10 + t * 21
              : 16 * Math.sin(a * 7);
        const x = r * Math.cos(a);
        const y = ['heal', 'buff', 'mana', 'poison', 'fire'].includes(kind)
          ? 22 - 44 * ((i * 0.61 + t) % 1)
          : kind === 'harm'
            ? -22 + 44 * ((i * 0.61 + t) % 1)
            : r * Math.sin(a);
        spark(ctx, x, y, 4 + (i % 4), color);
      }
    }
  }
  function criticalBurst(t, kind, hit, crowded = false) {
    const physical = kind === 'physical',
      u = 1 - (1 - t) ** 4;
    const hot = physical ? '#bf5b35' : '#574883',
      bright = physical ? '#e8bc77' : '#68a6b2',
      pigment = hot;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - t) * 2);
    wash(ctx, 0, 0, 117 * u, 97 * u, t, 0.47);
    flash(0, 0, 59, bright, 1 - t);
    for (let i = 0; i < (crowded ? 26 : 54); i++) {
      const a =
        hit * 0.4 +
        (physical
          ? Math.PI / 4 + (Math.PI / 2) * (i % 4) + 0.18 * Math.sin(i * 7)
          : i * 2.4 + t * 2);
      const r = (10 + ((i * 13) % 44)) * u;
      spark(
        ctx,
        r * Math.cos(a),
        r * Math.sin(a),
        2 + (i % 6),
        i % 3 ? bright : hot,
        1 - t * 0.45,
      );
    }
    for (let i = 0; i < 48; i++) {
      const a = i * 2.4 + t * ((i % 3) - 1);
      const r = (20 + ((i * 13) % 38)) * (1 - (1 - t) ** (2 + (i % 4)));
      const x = r * Math.cos(a),
        y = r * Math.sin(a);
      if (i % 5 === 0) wash(ctx, x, y, 17, 15, t, 0.68);
      else {
        ctx.fillStyle = i % 3 === 0 ? '#233a38' : i % 2 ? '#c39551' : pigment;
        ctx.beginPath();
        ctx.ellipse(x, y, 0.5 + (i % 3) * 0.34, 1 + (i % 4), a + 1.57, 0, tau);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 演出只消费已确认的施术者和落点；一段行动不虚构其他受击者。
  function staging(skill, design, kind) {
    const [main, move] = design ?? [];
    if (
      kind === 'heal' ||
      kind === 'mana' ||
      /回春|地涌金泉|往生|莲花|还魂|返本归源/.test(skill)
    )
      return 'lotus';
    if (
      kind === 'shield' ||
      main === '盾' ||
      /惊雷$|引雷入体|护身|庇世/.test(skill)
    )
      return 'guard';
    if (main === '雷' || /天雷|神雷|雷狱|雷罚|霆|雷击|雷敕|雷云/.test(skill))
      return 'thunder';
    if (main === '火' || /流火|业火|群焰|灵火|妖焰/.test(skill))
      return 'firestorm';
    if (main === '剑' || /断尘|剑气|剑意|天锋|万锋|临渊|双剑/.test(skill))
      return 'sword';
    if (main === '藤' || /森罗|缚足|寄生/.test(skill)) return 'vine';
    if (main === '月' || /月影|广寒|月刃/.test(skill)) return 'moon';
    if (main === '音' || move === '震') return 'echo';
    if (main === '浪' || main === '鱼' || main === '龙' || main === '水')
      return 'tide';
    if (main === '爪' || main === '刃' || move === '斩' || kind === 'slash')
      return 'cut';
    if (main === '符' || main === '印' || main === '锁' || kind === 'seal')
      return 'stamp';
    if (main === '冰' || kind === 'frost') return 'ice';
    if (main === '毒' || main === '魂' || main === '眼' || main === '血')
      return 'mist';
    if (main === '岩' || move === '落' || main === '火') return 'fall';
    return 'flight';
  }

  function approach(a, b, t, design, skill, kind, hit = 0) {
    if (perform(skill, t, 'flight', hit, a, b, kind)) return;
    if (allyArts.has(skill)) {
      exchange(a, b, t, skill, design);
      return;
    }
    const mode = staging(skill, design, kind);
    const [main, , n = 1] = design ?? [];
    const color = motifs[main]?.[0] ?? colors[kind] ?? '#466568';
    const size = b.size || 1;
    const dx = a ? a.x - b.x : 0,
      dy = a ? a.y - b.y : 0;
    const distance = Math.hypot(dx, dy);
    const height = Math.min(b.y - 4, 205 * size);
    const { sin, cos, PI } = Math;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.lineCap = ctx.lineJoin = 'round';
    if (mode === 'thunder') {
      const forks =
        skill === '五雷天罚' ? 5 : skill === '阴阳双霆' ? 1 : Math.min(3, n);
      const ink =
        skill === '阴阳双霆' ? (hit % 2 ? '#765988' : '#367c83') : '#475a70';
      const top = -height * 0.93;
      for (let i = -2; i <= 2; i++)
        wash(
          ctx,
          i * 16 * size,
          top + 5 * cos(i * 3),
          88 * size,
          46 * size,
          t,
          0.54,
        );
      flash(0, top + 5, 42 * size, '#9dbfd2', 0.7 * Math.sin(PI * t));
      for (let j = 0; j < forks; j++) {
        const phase = (t - 0.06) * (forks + 0.8) - j;
        if (phase < 0 || phase > 1.8) continue;
        const p = Math.min(1, phase * 1.7),
          alpha = Math.min(1, 1.8 - phase);
        const tilt = (j - (forks - 1) / 2) * 19 * size;
        for (let i = 0; i < 50; i++) {
          const q = (i / 49) * p;
          const x =
            tilt * (1 - q) +
            size * (sin(i * 7.8 + j) * 5 + sin(q * 11 + j) * 6) * (1 - q * 0.6);
          const y = top * (1 - q);
          spark(
            ctx,
            x,
            y,
            (4 + (i % 7)) * size,
            i % 4 === 0 ? '#fff8d5' : ink,
            alpha * 0.72,
          );
          if (i % 2 === 0)
            spark(ctx, x + size * sin(i) * 14, y, 2 * size, '#c5a670', alpha);
        }
        flash(tilt * (1 - p), top * (1 - p), size * 21, '#b5dded', alpha);
      }
    } else if (mode === 'firestorm') {
      const airborne = skill !== '红莲业火' && skill !== '地火';
      const count = airborne ? Math.min(n, 5) : 3;
      for (let i = 0; i < count; i++) {
        const u = Math.max(0, (t - i * 0.06) / (1 - i * 0.06));
        const x = airborne
          ? skill === '灵火'
            ? dx * (1 - u * u)
            : sin(i * 8) * 32 * size * (1 - u)
          : size * 12 * (i - 1);
        const y = airborne
          ? skill === '灵火'
            ? dy * (1 - u * u) - Math.sin(u * PI) * 36
            : -height * (1 - u * u)
          : size * (24 - 18 * u);
        const w = size * (airborne ? 30 : 18 + 21 * u);
        wash(ctx, x, y, w * 1.9, w * 2, u, 0.72);
        printInk(ctx, 5, x, y, w, w * (1 + 0.24 * sin(t * 21 + i)));
        for (let j = 1; j <= 15; j++) {
          const f = (t * 2 + j * 0.61) % 1;
          spark(
            ctx,
            x + sin(j * 17 + t * 4) * w * 0.56,
            y - f * w * 1.5,
            (2 + (j % 4)) * size,
            '#f48d28',
            1 - f,
          );
        }
      }
    } else if (mode === 'sword' && distance) {
      const total =
        skill === '万锋归一'
          ? 7
          : skill === '双剑合璧'
            ? 2
            : skill === '临渊'
              ? 3
              : 1;
      for (let i = 0; i < total; i++) {
        const phase = Math.min(
          1,
          Math.max(0, (t - 0.1 - i * 0.028) / (0.9 - i * 0.028)),
        );
        const u = phase * phase;
        const spread = (i - (total - 1) / 2) * 16 + sin(hit * 2) * 17;
        const arc = spread * (1 - u) * (1 + sin(PI * u));
        const x = dx * (1 - u) + (dy / distance) * arc,
          y = dy * (1 - u) - (dx / distance) * arc;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(-y || -dy, -x || -dx));
        ctx.scale(size, size);
        wash(ctx, -17, 0, 58, 11, t, 0.48);
        ctx.fillStyle = '#29484e';
        shape('M-23 -2 L-4 -2 L8 0 L-4 2 L-23 2 Z', true);
        ctx.fillStyle = '#e4eee4';
        shape('M-22 -1.4 L7 0 L-22 0Z', true);
        ctx.fillStyle = '#926838';
        ctx.fillRect(-24, -4, 2, 8);
        ctx.fillRect(-32, -1.5, 9, 3);
        for (let j = 0; j < 12; j++)
          spark(
            ctx,
            -32 - j * 2,
            Math.sin(j * 7 + t * 12) * j * 0.51,
            2 + (j % 3),
            '#cda461',
            1 - j / 12,
          );
        ctx.restore();
      }
    } else if (mode === 'tide' || mode === 'echo') {
      if (distance) ctx.rotate(Math.atan2(-dy, -dx));
      for (let j = 0; j < 5; j++) {
        const p = Math.max(0, t - j * 0.079);
        const x = -distance * (1 - p);
        ctx.save();
        ctx.translate(x, 0);
        ctx.scale(size, size);
        ctx.globalAlpha = 1 - j * 0.16;
        if (mode === 'echo') {
          particle(ctx, '音', 0, 0, p, 2 + p, '#c89148');
        } else {
          ctx.rotate(-PI * 0.48);
          scatter(50, 10, 22, '#357985');
          wash(ctx, 0, 2, 64, 28, t, 0.46);
          if (j === 0) {
            ctx.save();
            ctx.rotate(PI * 0.48);
            printInk(ctx, 8, 0, 0, 55, 49, 0.92);
            ctx.restore();
          }
          if (j === 0 && main === '鱼') mark('鱼', 0, 0, PI / 2, 2);
        }
        ctx.restore();
      }
    } else if (mode === 'fall') {
      for (let i = 0; i < Math.min(n, 7); i++) {
        const q = Math.max(0, (t - i * 0.046) / (1 - i * 0.046));
        const x = (1 - q) * (sin(i * 9) * 48 + 32) * size,
          y = -height * (1 - q * q);
        wash(ctx, x + 4, y - 12, 25, 62, q, 0.45);
        mark(main, x, y, q * 2, 1.3 * size);
      }
    } else if (mode === 'flight' && distance) {
      ctx.translate(-b.x, -b.y);
      flight(a, b, t, color, design);
    } else {
      ctx.scale(size, size);
      if (mode === 'vine') {
        for (const side of [-1, 1]) {
          ctx.beginPath();
          for (let i = 0; i <= 20; i++) {
            const u = (t * i) / 20;
            const x = side * (13 + 7 * sin(u * 10)),
              y = 26 - 51 * u;
            spark(ctx, x, y, 3, '#649560');
            if (i % 5 === 0) mark('叶', x, y, u * 6, 0.52);
          }
        }
      } else if (mode === 'moon') {
        const u = t * PI;
        ctx.translate(
          (dx / size) * (1 - t),
          (dy / size) * (1 - t) - sin(u) * 42,
        );
        ctx.rotate(u + hit * PI);
        mark('月', 0, 0, 0, 2.4);
      } else if (mode === 'lotus') {
        ctx.translate(0, 20 - 9 * t);
        radial(8, () => {
          ctx.rotate(0.04);
          ctx.fillStyle = '#69978588';
          ctx.beginPath();
          ctx.ellipse(0, 12 * t, 4 * t, 13 * t, 0, 0, tau);
          ctx.fill();
        });
        for (let j = 0; j < 8; j++)
          spark(
            ctx,
            18 * cos(j * 4),
            6 - 29 * ((t + j * 0.27) % 1),
            4,
            '#80ad83',
          );
      } else if (mode === 'cut') {
        ctx.rotate(-0.65 + hit * 1.45);
        ctx.translate(30 - 60 * t, 0);
        scatter(71 * t, 14, 19, '#4c4440');
        if (main === '爪') mark('爪', 0, 0, 0, 1.65);
      } else if (mode === 'stamp') {
        ctx.translate(0, -52 * (1 - t) ** 2);
        ctx.rotate((1 - t) * 0.68);
        mark(main ?? '符', 0, 0, 0, 2.8 - t, '#a44334');
      } else if (mode === 'ice') {
        ctx.beginPath();
        ctx.rect(-26, 26 - 52 * t, 52, 52);
        ctx.clip();
        frozen(ctx, t);
      } else if (mode === 'guard') {
        flash(0, 0, 23, color, t * 0.55);
        radial(4, () => mark('盾', 0, -29 + 15 * t, t, 0.8));
      } else {
        for (let i = 0; i < 6; i++) {
          const r = 28 - 20 * t,
            a = t * 3 + (i * tau) / 6;
          wash(ctx, r * cos(a), r * sin(a), 30, 39, t, 0.6);
        }
      }
    }
    ctx.restore();
  }
  function flight(a, b, t, color, design) {
    const move = design?.[1];
    if (design) color = motifs[design[0]][0];
    if (move === '斩' || move === '冲') t = t * t;
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const bend = ['冲', '斩'].includes(move) ? 0 : Math.min(50, length * 0.14);
    const arc = (s) => bend * Math.sin(Math.PI * s * (move === '旋' ? 2 : 1));
    const point = (s) => [
      a.x + dx * s + (dy / length) * arc(s),
      a.y +
        dy * s -
        (dx / length) * arc(s) +
        (move === '落' ? Math.sin(s * Math.PI) * 45 : 0),
    ];
    if (length < 1) return;
    const head = point(t);
    for (let i = 17; i >= 0; i--) {
      const pos = t - i * 0.024;
      if (pos < 0) continue;
      const [x, y] = point(pos);
      wash(ctx, x, y, 26 - i, 20 - i, i / 17, 0.56 * (1 - i / 18));
      ctx.fillStyle = i % 3 ? '#926538' : color;
      ctx.beginPath();
      ctx.arc(
        x + Math.sin(i * 7) * i * 0.55,
        y + Math.cos(i * 3) * i * 0.6,
        0.7 + (i % 3) * 0.24,
        0,
        tau,
      );
      ctx.fill();
    }
    ctx.translate(...head);
    ctx.rotate(Math.atan2(dy, dx));
    scatter(32, 6, -6, color);
    if (design) mark(design[0], 0, 0, Math.PI / 2, 0.78, color);
  }

  // 数字独立于招式画布，后一行动开始时保留尚未读完的结算。
  const numberStyles = {
    physical: ['物理', '#a22f18', '#ffe2a4'],
    spell: ['法术', '#4944ac', '#e0d9ff'],
    fixed: ['固定', '#4b4437', '#fff4d6'],
    heal: ['治疗', '#157043', '#c5ffba'],
  };
  function floatText(g, x, y, value, t, scale = 1, still = false) {
    const { amount, damageKind, critical } = value;
    const [label, ink, bright] = numberStyles[damageKind];
    const text = (damageKind === 'heal' ? '+' : '−') + amount;
    const big = !!critical;
    const zoom = still
      ? 1
      : 1 + (big ? 0.28 : 0.12) * Math.sin(Math.PI * Math.min(1, t * 4));
    g.save();
    g.globalAlpha *= Math.min(1, (1 - t) * 4);
    g.translate(x, y);
    g.scale(scale * zoom, scale * zoom);
    g.lineJoin = 'round';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    function outlined(line, font, base, color, edge, width) {
      g.font = font;
      g.fillStyle = color;
      g.strokeStyle = edge;
      g.lineWidth = width;
      g.strokeText(line, 0, base);
      g.fillText(line, 0, base);
    }
    if (big) {
      spark(g, 0, 1, 28, '#eba932', 0.49 * (1 - t));
      outlined(text, '900 23px Georgia,serif', 1, bright, ink, 4);
    } else outlined(text, 'bold 18px Georgia,serif', 0, ink, '#fff6de', 3);
    outlined(
      label +
        (big ? '暴击' : '') +
        (value.count > 1 ? '·' + value.count + '段' : ''),
      'bold 11px serif',
      big ? -17 : -14,
      ink,
      '#fff9e8',
      3,
    );
    g.restore();
  }
  const pendingNumbers = [];
  let numberFrame = 0;
  const numbers = document.createElement('canvas');
  numbers.setAttribute('aria-hidden', 'true');
  numbers.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:41';
  const numberPen = numbers.getContext('2d');
  function resetNumbers() {
    cancelAnimationFrame(numberFrame);
    numberFrame = 0;
    pendingNumbers.length = 0;
    numbers.remove();
  }
  // 限制高分屏的整屏画布开销，手机仍可按两倍分辨率绘制。
  function pixelRatio(busy) {
    const budget = busy ? 2100000 : 3600000;
    return Math.min(
      devicePixelRatio,
      2,
      Math.max(1, Math.sqrt(budget / Math.max(1, innerWidth * innerHeight))),
    );
  }
  function showNumbers(now) {
    numberFrame = 0;
    if (document.hidden) return resetNumbers();
    if (!pendingNumbers.some((n) => n.at <= now)) {
      if (numbers.isConnected) numbers.remove();
      numberFrame = requestAnimationFrame(showNumbers);
      return;
    }
    if (!numbers.isConnected) document.body.append(numbers);
    const dpr = pixelRatio(true);
    if (
      numbers.width !== Math.round(innerWidth * dpr) ||
      numbers.height !== Math.round(innerHeight * dpr)
    ) {
      numbers.width = Math.round(innerWidth * dpr);
      numbers.height = Math.round(innerHeight * dpr);
    }
    numberPen.setTransform(dpr, 0, 0, dpr, 0, 0);
    numberPen.clearRect(0, 0, innerWidth, innerHeight);
    const used = [];
    const bounds = new Map();
    for (let i = pendingNumbers.length - 1; i >= 0; i--) {
      const { portrait, at, value, duration } = pendingNumbers[i];
      const t = (now - at) / duration;
      if (!portrait.isConnected || t >= 1) {
        pendingNumbers.splice(i, 1);
        continue;
      }
      if (t < 0) continue;
      if (!bounds.has(portrait))
        bounds.set(portrait, portrait.getBoundingClientRect());
      const r = bounds.get(portrait);
      if (!r.width || !r.height) continue;
      const scale =
        Math.min(1.14, Math.max(0.76, r.width / 44)) *
        Math.min(1, 5 / String(value.amount).length);
      const w = Math.max(
          (value.critical ? 16 : 12) * String(value.amount).length * scale + 22,
          (value.count > 1 ? 92 : 54) * scale,
        ),
        h = (value.critical ? 44 : 35) * scale;
      const x = Math.max(
        w / 2,
        Math.min(innerWidth - w / 2, r.left + r.width / 2),
      );
      let y = r.top - 12 - (reduced.matches ? 0 : 34 * (1 - (1 - t) ** 2));
      for (const prev of used)
        if (
          Math.abs(prev.x - x) < (prev.w + w) / 2 &&
          Math.abs(prev.y - y) < (h + prev.h) / 2
        )
          y = prev.y - (h + prev.h) / 2;
      if (y < 26) {
        y = 26;
        for (const prev of used)
          if (
            Math.abs(prev.x - x) < (prev.w + w) / 2 &&
            Math.abs(prev.y - y) < (h + prev.h) / 2
          )
            y = prev.y + (prev.h + h) / 2;
      }
      used.push({ x, y, w, h });
      floatText(numberPen, x, y, value, t, scale, reduced.matches);
    }
    if (pendingNumbers.length) numberFrame = requestAnimationFrame(showNumbers);
    else numbers.remove();
  }
  function travelMs(effect) {
    return effect.kind === 'cast' || reduced.matches
      ? 0
      : effect.design
        ? 268
        : 178;
  }
  function scheduleNumbers(units, effects, start, rate, gap) {
    if (!numberPen) return;
    // 每次行动独立排期。高倍连击只合并同一施术者、招式、目标、伤害类型与暴击标记的数值。
    const groups = new Map();
    for (const e of effects) {
      if (
        !Number.isFinite(e.amount) ||
        e.amount <= 0 ||
        !numberStyles[e.damageKind]
      )
        continue;
      const portrait = units.get(e.id)?.portrait;
      if (!portrait) continue;
      if (!groups.has(portrait)) groups.set(portrait, []);
      groups.get(portrait).push(e);
    }
    for (const [portrait, hits] of groups) {
      const compact = rate >= 2 && hits.length >= 3;
      const entries = [];
      for (const hit of hits) {
        const end = start + (hit.index * gap + travelMs(hit) + 460) / rate;
        const match =
          compact &&
          entries.find(
            ({ value: v }) =>
              v.damageSource === hit.damageSource &&
              v.skill === hit.skill &&
              v.damageKind === hit.damageKind &&
              v.critical === hit.critical &&
              v.action === hit.action,
          );
        if (match) {
          match.value.amount += hit.amount;
          match.value.count++;
          match.at = Math.max(match.at, end);
        } else
          entries.push({
            portrait,
            value: { ...hit, count: 1 },
            at: end,
            duration: Math.max(345, 790 / rate),
          });
      }
      pendingNumbers.push(...entries);
    }
    if (pendingNumbers.length && !numberFrame)
      numberFrame = requestAnimationFrame(showNumbers);
  }

  const barHistory = new WeakMap();
  function updateHealth(units, reset, rate = 1) {
    for (const [id, { unit, bar }] of units) {
      if (!bar) continue;
      const pct = Math.min(
        100,
        Math.max(0, (100 * unit.hp) / Math.max(1, unit.maxHp)),
      );
      if (!Number.isFinite(pct)) continue;
      const prev = barHistory.get(bar);
      if (!reset && prev?.id === id && prev.pct === pct) continue;
      barHistory.set(bar, { id, pct });
      bar.style.setProperty('--dy-life', pct + '%');
      bar.toggleAttribute('data-dy-low', pct > 0 && pct <= 25);
      if (reset || prev?.id !== id) {
        for (const animation of bar.getAnimations({ subtree: true }))
          if (animation.transitionProperty === 'width') animation.cancel();
        continue;
      }
      if (reduced.matches) continue;
      const gain = pct > prev.pct;
      bar.animate(
        [
          { boxShadow: '0 0 0 transparent' },
          {
            boxShadow: '0 0 8px 2px ' + (gain ? '#47ca85' : '#ff753f'),
            offset: 0.25,
          },
          { boxShadow: '0 0 0 transparent' },
        ],
        { duration: 510 / Math.max(1, rate) },
      );
      if (gain)
        bar
          .querySelector('.cv6-hp-fill')
          ?.animate(
            [
              { background: '#2fc878' },
              { background: '#91ffb4' },
              { background: '#24b161' },
            ],
            { duration: 490 / Math.max(1, rate) },
          );
    }
  }
  const acting = new Set();
  function act(units, effects, rate, gap) {
    if (reduced.matches) return;
    const played = new Set();
    for (const e of effects) {
      const cast = e.kind === 'cast';
      if (!cast && !e.strike) continue;
      const personalCast = cast && selfArts.has(e.skill);
      const leap =
        cast &&
        [
          '断尘',
          '狮搏',
          '鹏击',
          '振翼破阵',
          '连环击',
          '惊鸿掠影',
          '长驱直入',
        ].includes(e.skill);
      const unit = units.get(e.id);
      if (!unit) continue;
      const actor = unit.portrait;
      const role = e.id + (cast ? '/cast' : '/hit');
      if (played.has(role)) continue;
      played.add(role);
      const other = units.get(
        cast ? effects.find((c) => c.source === e.id)?.id : e.source,
      )?.portrait;
      const at = actor.getBoundingClientRect();
      const to = other?.getBoundingClientRect();
      const angle = to ? Math.atan2(to.top - at.top, to.left - at.left) : 0;
      const shift = (amount) =>
        Math.cos(angle) * amount + 'px ' + Math.sin(angle) * amount + 'px';
      const kick = e.critical ? 5 : 3;
      const animation = actor.animate(
        personalCast
          ? [
              { scale: '1' },
              { scale: '.84', offset: 0.3 },
              { scale: '1.16', filter: 'brightness(1.5)', offset: 0.55 },
              { scale: '1', filter: 'brightness(1)' },
            ]
          : leap
            ? [
                { translate: '0px 0px' },
                { translate: shift(-5), rotate: '-10deg', offset: 0.24 },
                { translate: shift(10), rotate: '12deg', offset: 0.63 },
                { translate: '0px 0px', rotate: '0deg' },
              ]
            : cast
              ? [
                  { translate: '0px 0px' },
                  { translate: shift(-3), offset: 0.31 },
                  { translate: shift(4), offset: 0.52 },
                  { translate: '0px 0px' },
                ]
              : [
                  { translate: '0px 0px', filter: 'brightness(1)' },
                  {
                    translate: shift(-kick),
                    filter: 'brightness(1.85)',
                    offset: 0.08,
                  },
                  {
                    translate: shift(-kick),
                    filter: 'brightness(1.55)',
                    offset: 0.25,
                  },
                  {
                    translate: shift(1),
                    filter: 'brightness(1)',
                    offset: 0.65,
                  },
                  { translate: '0px 0px', filter: 'brightness(1)' },
                ],
        {
          duration: (cast ? 285 : 245) / rate,
          delay: (e.index * gap + (cast ? 0 : e.design ? 268 : 178)) / rate,
          easing: 'ease-out',
        },
      );
      acting.add(animation);
      animation.onfinish = () => acting.delete(animation);
    }
  }

  let frame = 0;
  function clear() {
    cancelAnimationFrame(frame);
    for (const animation of acting) animation.cancel();
    acting.clear();
    canvas.remove();
  }

  function playbackRate(field) {
    const speedControl = field
      .closest('.cv6-battle')
      ?.querySelector('[aria-label="播放速度"]');
    const speed = Number.parseFloat(speedControl?.textContent);
    return [0.5, 2, 4].includes(speed) ? speed : 1;
  }
  function play(field, units, effects, rate) {
    clear();
    if (!effects.length || document.hidden) return;
    const start = performance.now();
    const gap = Math.min(
      105,
      236 / Math.max(1, ...effects.map((e) => e.index)),
    );
    scheduleNumbers(units, effects, start, rate, gap);
    act(units, effects, rate, gap);
    document.body.append(canvas);
    function draw(now) {
      if (!field.isConnected || document.hidden) return clear();
      const dpr = pixelRatio(units.size >= 10 || rate >= 2);
      const w = Math.round(innerWidth * dpr),
        h = Math.round(innerHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      const points = new Map();
      for (const [id, { portrait }] of units) {
        if (!portrait.isConnected) continue;
        const r = portrait.getBoundingClientRect();
        if (r.width && r.height)
          points.set(id, {
            pet: units.get(id).pet,
            x: r.left + r.width / 2,
            y: r.top + r.height / 2,
            size: Math.min(r.width, r.height) / 44,
          });
      }
      let active = false;
      for (const effect of effects) {
        const {
          id,
          kind,
          source,
          index,
          skill,
          design,
          hit,
          critical,
          statusId,
        } = effect;
        const target = points.get(id);
        const origin = points.get(source);
        const elapsed = (now - start) * rate - index * gap;
        const travel = travelMs(effect);
        if (!target || elapsed >= travel + 460) continue;
        active = true;
        if (elapsed < 0) continue;
        ctx.save();
        // 飞越时允许从施术者起步，落点和起手只保留当前单位。
        ctx.beginPath();
        ctx.rect(0, 0, innerWidth, innerHeight);
        for (const p of points.values()) {
          if (
            p === target ||
            (p === origin && (elapsed < travel || kind === 'cast'))
          )
            continue;
          const r = 26 * p.size + 2;
          // 收势受半径裁剪约束，远处头像无须参与裁剪。
          if (
            elapsed >= travel &&
            kind !== 'cast' &&
            (Math.abs(p.x - target.x) > r + target.size * 66 ||
              Math.abs(p.y - target.y) > r + target.size * 66)
          )
            continue;
          ctx.rect(p.x - r, p.y - r, 2 * r, 2 * r);
        }
        ctx.clip('evenodd');
        if (
          !reduced.matches &&
          selfArts.has(skill) &&
          !source &&
          kind === 'cast'
        ) {
          ctx.translate(target.x, target.y);
          ctx.scale(target.size, target.size);
          personal(ctx, skill, elapsed / 460, target.pet);
        } else if (!reduced.matches && skill === '合息' && kind === 'cast') {
          if (origin) exchange(origin, target, elapsed / 460, skill, design);
          else {
            ctx.translate(target.x, target.y);
            ctx.scale(target.size, target.size);
            personal(ctx, skill, elapsed / 460, target.pet);
          }
        } else if (
          statusId &&
          !(elapsed < travel && design && sectOf.has(skill))
        ) {
          // 负面状态由头像自身表演，避免重复的通用爆炸盖住动作。
          ctx.translate(target.x, target.y);
          ctx.scale(target.size, target.size);
          if (!units.get(id).unit.statuses.some((s) => s.id === statusId)) {
            ctx.globalAlpha = Math.min(1, (travel + 460 - elapsed) / 180);
            statusInk(ctx, statusId, reduced.matches ? 0.8 : elapsed / 1000);
          }
        } else if (elapsed < travel) {
          if (origin || design) {
            approach(
              origin,
              target,
              elapsed / travel,
              design,
              skill,
              kind,
              hit,
            );
          }
        } else {
          ctx.translate(target.x, target.y);
          ctx.scale(target.size, target.size);
          const t = (elapsed - travel) / 460;
          if (critical && !reduced.matches) {
            ctx.save();
            // 在其他头像边缘留空，群攻的暴击不会盖住未暴击单位。
            ctx.beginPath();
            ctx.rect(-65, -65, 130, 130);
            for (const other of points.values()) {
              if (other === target) continue;
              const x = (other.x - target.x) / target.size,
                y = (other.y - target.y) / target.size;
              const radius = (29 * other.size) / target.size;
              ctx.rect(x - radius, y - radius, 2 * radius, 2 * radius);
            }
            ctx.clip('evenodd');
            criticalBurst(t, critical, hit, effects.length >= 6 || rate >= 2);
            ctx.restore();
          }
          // 密集阵容下限制收势范围，落雷、升腾等大幅运动不越入相邻头像。
          ctx.beginPath();
          ctx.arc(0, 0, kind === 'cast' ? 51 : 29, 0, tau);
          ctx.clip();

          if (design && !reduced.matches) {
            flourish(design, t, kind === 'cast', hit, skill, kind);
            if (
              !['cast', 'slash', 'spell', 'fixed'].includes(kind) &&
              t > 0.35
            ) {
              ctx.scale(0.72, 0.72);
              impact(kind, (t - 0.35) / 0.65, index);
            }
          } else impact(kind, t, index);
        }
        ctx.restore();
      }
      if (active) frame = requestAnimationFrame(draw);
      else clear();
    }
    frame = requestAnimationFrame(draw);
  }

  let previous;
  function sync() {
    const field = document.querySelector('.cv6-field');
    const next = field && snapshot(field);
    const last = previous;
    previous = next;
    const units =
      next &&
      (next.seq !== last?.seq ||
        next.log !== last?.log ||
        next.data !== last?.data)
        ? roster(field)
        : null;
    if (units && !inkAtlas) inkAtlas = bakeInk();
    if (units) updateAuras(units);
    else if (!next && layers.size) updateAuras(new Map());
    // 初挂载、回放拖动（战报重挂载）、战局切换均只建立游标。
    if (
      !next ||
      !last ||
      last.log !== next.log ||
      last.data.sessionId !== next.data.sessionId ||
      next.seq < last.seq
    ) {
      clear();
      resetNumbers();
      if (units) updateHealth(units, true);
      return;
    }
    if (!units) return;
    const rate = playbackRate(field);
    updateHealth(units, false, rate);
    if (next.seq === last.seq) return;
    const { events, display } = next.data;
    let end = events.length;
    while (end && events[end - 1].seq > next.seq) end--;
    let begin = end;
    while (begin && events[begin - 1].seq > last.seq) begin--;
    play(field, units, cues(events.slice(begin, end), units, display), rate);
  }

  // 只观察战场内的变化；无可见 DOM 变化的结算帧也要推进游标。
  const observer = new MutationObserver(sync);
  let watched;
  function locate() {
    const field = document.querySelector('.cv6-field');
    if (field !== watched) {
      observer.disconnect();
      watched = field;
      if (field)
        observer.observe(field, {
          childList: true,
          subtree: true,
          characterData: true,
        });
    }
    if (field || previous) sync();
  }
  reduced.addEventListener('change', wakeAuras);
  document.addEventListener('visibilitychange', wakeAuras);
  locate();
  setInterval(locate, 150);
})();
