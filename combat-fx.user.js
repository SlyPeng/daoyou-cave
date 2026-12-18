// ==UserScript==
// @name         万界道友 · 斗法光影
// @namespace    daoyou.usagi.combat
// @version      6.4.1
// @description  斗法光影、水墨锻造与灵兽融合，逐项点亮与手动翻牌。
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

// Forge ceremony — isolate the single forging POST from combat and preview requests.
(() => {
  const names = {"dao_equipment.art.huiyuan":"回元诀","dao_equipment.art.yangyuan":"养元诀","dao_equipment.art.xuming":"续命诀","dao_equipment.art.baoyuan":"抱元诀","dao_equipment.art.guizhen":"归真诀","dao_equipment.art.huanhun":"还魂诀","dao_equipment.art.qingxin":"清心诀","dao_equipment.art.dichen":"涤尘诀","dao_equipment.art.taiqing":"太清诀","dao_equipment.art.chengtian":"澄天诀","dao_equipment.art.cuozhi":"一念成空","dao_equipment.art.hanyue":"巨力术","dao_equipment.art.hanyueyin":"天罡助威","dao_equipment.art.huti":"金甲术","dao_equipment.art.hutiyin":"金鳞护阵","dao_equipment.art.lianfeng":"镇岳印","dao_equipment.art.lianfengyin":"消兵化锋","dao_equipment.art.liejia":"裂甲诀","dao_equipment.art.liejiayin":"裂甲术","dao_equipment.art.xuanling":"两仪化法","dao_equipment.art.xuantian":"青莲庇世","dao_equipment.art.fuying":"凝滞术","dao_equipment.art.fuyingyin":"元磁重域","dao_equipment.art.yufeng":"御风诀","dao_equipment.art.yufengyin":"御风术","dao_equipment.art.lingyan":"青冥一气","dao_equipment.art.jifa":"抑灵咒","dao_equipment.art.kurong":"蚀灵咒","dao_equipment.art.diefeng":"双剑合璧","dao_equipment.art.sandie":"三叠仙音","dao_equipment.art.juling":"聚灵诀","dao_equipment.art.wanxiang":"万象归灵","dao_equipment.art.zebei":"玉露回春","dao_equipment.art.niming":"逆命诀","dao_equipment.art.due":"渡厄归生","dao_equipment.art.dongxu":"洞金指","dao_equipment.art.cuiling":"摧灵斩","dao_equipment.art.dangchen":"荡尘咒","dao_equipment.essence.cangfeng":"藏锋","dao_equipment.essence.ningshen":"凝神","dao_equipment.essence.pojin":"破禁","dao_equipment.essence.dinghun":"定魂","dao_equipment.essence.qingling":"轻灵","dao_equipment.essence.jiangang":"激昂","dao_equipment.essence.guiyuan":"归元","dao_equipment.essence.zhenyue":"镇岳","dao_equipment.essence.shouxin":"守心","dao_equipment.essence.pojia":"破甲","dao_equipment.essence.chuanxuan":"穿玄","dao_equipment.essence.chengnian":"澄念","dao_equipment.essence.huichun":"回春","dao_equipment.essence.huming":"护命","dao_equipment.essence.kuanggu":"狂骨","dao_equipment.essence.shiling":"噬灵","dao_equipment.essence.lianzhu":"连珠","dao_equipment.essence.dingshen":"定神","dao_equipment.essence.jingxin":"镜心","dao_equipment.essence.buqu":"不屈","dao_equipment.essence.jinshen":"金身","dao_equipment.essence.naling":"纳灵","dao_equipment.essence.yuwen":"余温","dao_equipment.essence.tongze":"同泽","dao_equipment.essence.zhige":"止戈","dao_equipment.essence.yunu":"余怒","dao_equipment.essence.xushi":"蓄势","dao_equipment.essence.taxu":"踏虚","dao_equipment.essence.bifeng":"避锋","dao_equipment.essence.juechen":"绝尘"};
  const labels = {
    vitality: '体魄',
    strength: '力道',
    spirit: '灵力',
    endurance: '根骨',
    speed: '身法',
    willpower: '神识',
    physicalAtk: '物攻',
    physicalDef: '物防',
    magicAtk: '法攻',
    magicDef: '法防',
    maxHp: '气血',
    maxMp: '法力',
    healPower: '治疗',
    hit: '命中',
    dodge: '闪避',
    critRate: '物暴',
    spellCritRate: '法暴',
    physicalFuryRate: '物理狂暴',
    sealHit: '封印命中',
    sealResist: '封印抵抗',
  };
  const paper = 'data:image/webp;base64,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';
  const pool = [...Object.values(labels), ...Object.values(names)];
  const rand = () => pool[Math.floor(Math.random() * pool.length)];
  const clamp = (t) => Math.min(1, Math.max(0, t));
  function reveal(e) {
    const {
      attributeBonuses: bonus = [],
      essenceIds: ids = [],
      artId,
      baseStats = [],
    } = e;
    const stats = bonus.length || ids.length || artId ? bonus : baseStats;
    const lines = stats.map(
      (i) =>
        (!bonus.length && i.attr === 'speed'
          ? '速度'
          : labels[i.attr] || i.attr) +
        (i.value >= 0 ? ' +' : ' ') +
        i.value,
    );
    for (const id of ids) lines.push('器蕴·' + (names[id] || id));
    if (artId) lines.push('器诀·' + (names[artId] || artId));
    const tier =
      ids.length && artId
        ? 4
        : ids.length || artId
          ? 3
          : Math.min(2, bonus.length);
    return { lines: lines.length ? lines : [e.name], tier };
  }
  function hammer(g, lift) {
    g.save();
    g.translate(775, 237);
    g.rotate(-0.07 + lift * 0.24);
    const poly = (pts, fill, stroke = '#281e19') => {
      g.beginPath();
      for (const [x, y] of pts) g.lineTo(x, y);
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = stroke;
      g.stroke();
    };
    const grad = (a, b, colors) => {
      const v = g.createLinearGradient(0, a, 0, b);
      colors.forEach((c, i) => v.addColorStop(i / (colors.length - 1), c));
      return v;
    };
    poly(
      [
        [-305, -12],
        [51, -15],
        [64, -9],
        [64, 12],
        [-305, 11],
      ],
      grad(-13, 12, ['#ecc88d', '#844c2a', '#3e2019']),
    );
    for (let x = -58; x < 55; x += 10)
      poly(
        [
          [x, -13],
          [x + 7, -13],
          [x + 1, 13],
          [x - 6, 13],
        ],
        '#593731',
      );
    const brass = grad(-18, 17, ['#ffecb7', '#be843d', '#522e21']);
    for (let x of [-230, -73, 51])
      poly(
        [
          [x, -16],
          [x + 12, -16],
          [x + 12, 16],
          [x, 16],
        ],
        brass,
      );
    g.translate(-293, 0);
    poly(
      [
        [-48, -50],
        [37, -50],
        [47, -39],
        [39, -17],
        [39, 18],
        [49, 39],
        [46, 48],
        [-47, 48],
        [-50, 37],
        [-40, 17],
        [-40, -20],
        [-52, -39],
      ],
      grad(-50, 47, ['#bdb5a2', '#454a4a', '#212226', '#535150', '#ef9051']),
    );
    poly(
      [
        [-52, -39],
        [-38, -56],
        [49, -56],
        [37, -39],
      ],
      '#cbc2a5',
    );
    poly(
      [
        [37, -39],
        [49, -56],
        [57, -40],
        [49, 11],
        [59, 32],
        [46, 48],
        [38, 17],
      ],
      '#28292a',
    );
    poly(
      [
        [-46, 36],
        [46, 36],
        [46, 44],
        [-47, 44],
      ],
      '#efa55a',
    );
    poly(
      [
        [-25, 0],
        [0, -24],
        [25, 0],
        [0, 24],
      ],
      brass,
    );
    poly(
      [
        [-17, 0],
        [0, -16],
        [17, 0],
        [0, 16],
      ],
      '#372e24',
    );
    g.fillStyle = '#ebc67c';
    g.font = 'bold 19px serif';
    g.fillText('火', 0, 6);
    g.restore();
  }
  function ceremony(e) {
    const { tier, lines } = reveal(e);
    const host = document.createElement('dialog'),
      canvas = document.createElement('canvas');
    const g = canvas.getContext('2d');
    if (!g) return;
    canvas.width = 960;
    canvas.height = 540;
    canvas.style.cssText = 'width:100%;height:auto;display:block';
    host.style.cssText =
      'position:fixed;inset:0;margin:auto;padding:0;overflow:hidden;width:min(94vw,820px,145vh);max-width:none;max-height:none;border:1px solid #bc9761;background:#eee4ce;border-radius:5px;box-shadow:0 0 0 100vmax #16140f9c;cursor:pointer';
    host.setAttribute('aria-label', '锻造中，点击跳过');
    host.append(canvas);
    const img = new Image();
    img.src = paper;
    const colors = ['#ff7134', '#a258ff', '#9928ff', '#ffb20a', '#fff6c7'];
    const spectrum = [
      '#ff344b',
      '#ff8f25',
      '#ffdf43',
      '#3bec96',
      '#38d7ff',
      '#436fff',
      '#c454ff',
    ];
    const strikes = [470, 1050, 1580, 2090],
      sparks = [],
      words = [];
    const revealAt = 2660;
    const drums = [
      {
        text: '◆',
        stop: revealAt,
        strip: Array.from({ length: 40 }, () =>
          Array.from({ length: 5 }, rand).join('　·　'),
        ),
      },
    ];
    const fixed = [{ text: lines.join('　·　'), stop: revealAt, strip: [] }];
    return new Promise((resolve) => {
      let raf,
        timeout,
        last = -100,
        hit = 0,
        done = false;
      const start = performance.now(),
        url = location.href;
      function finish() {
        if (done) return;
        done = true;
        cancelAnimationFrame(raf);
        clearTimeout(timeout);
        document.removeEventListener('visibilitychange', finish);
        window.removeEventListener('pagehide', finish);
        host.remove();
        resolve();
      }
      function glow(r, color, alpha) {
        g.save();
        g.globalAlpha = clamp(alpha);
        let v = g.createRadialGradient(480, 302, 0, 480, 302, r);
        v.addColorStop(0, '#fffede');
        v.addColorStop(0.34, color);
        v.addColorStop(1, color + '00');
        g.fillStyle = v;
        g.fillRect(480 - r, 302 - r, r * 2, r * 2);
        g.restore();
      }
      function paint(t) {
        g.textAlign = 'center';
        g.fillStyle = '#f4ecdc';
        g.fillRect(0, 0, 960, 540);
        if (img.naturalWidth) g.drawImage(img, 0, 0, 960, 540);
        while (hit < 4 && t >= strikes[hit]) {
          const at = strikes[hit++];
          for (let i = 0; i < 38; i++)
            sparks.push({
              at,
              vx: (Math.random() - 0.5) * 940,
              vy: -90 - Math.random() * 510,
              life: 360 + Math.random() * 390,
            });
          for (let i of [-1, 1])
            words.push({
              at,
              dx: i * (160 + Math.random() * 120),
              label: rand(),
            });
        }
        const age = t - (strikes[hit - 1] ?? -1000),
          charge = clamp((t - 1650) / 960),
          bloom = clamp((t - revealAt) / 330);
        const light = colors[tier];
        glow(70 + hit * 18, '#ff7926', 0.23 + charge * 0.52);
        if (t < 2530) {
          let lift =
            hit === 4
              ? clamp(age / 410)
              : 1 - Math.pow(clamp(1 - (strikes[hit] - t) / 300), 3);
          if (hit && age < 220)
            lift = Math.min(lift, 1 - (1 - clamp(age / 220)) ** 2);
          g.save();
          g.globalAlpha = clamp((2530 - t) / 400);
          hammer(g, lift);
          g.restore();
        }
        glow(138, '#ffa125', 1 - age / 165);
        if (bloom) {
          g.save();
          g.translate(480, 302);
          g.globalAlpha = bloom * (tier === 2 ? 0.75 : 0.54);
          for (let i = 0; i < 28; i++) {
            g.rotate(Math.PI / 14);
            const c = tier === 4 ? spectrum[i % 7] : light;
            const length =
              (tier === 4 ? (i % 2 ? 380 : 545) : i % 2 ? 231 : 376) *
              (0.45 + 0.55 * charge) *
              (tier === 1 ? 0.75 : 1);
            const ramp = g.createLinearGradient(0, 0, length, 0);
            ramp.addColorStop(0, c);
            ramp.addColorStop(1, c + '00');
            g.fillStyle = ramp;
            g.beginPath();
            g.moveTo(0, 0);
            g.lineTo(length, -16);
            g.lineTo(length, 19);
            g.fill();
          }
          g.restore();
          glow(
            (tier === 1 ? 202 : 286) * charge,
            light,
            bloom * (tier === 2 ? 0.96 : 0.76),
          );
          g.save();
          g.translate(480, 302);
          g.scale(1, tier === 4 ? 0.4 : 0.47);
          g.rotate(t / 1100);
          if (tier === 4) {
            for (let i = 0; i < 7; i++) {
              const a = (i * 2 * Math.PI) / 7;
              g.beginPath();
              g.arc(0, 0, 412 * charge, a, a + 0.9);
              g.lineWidth = 58;
              g.globalAlpha = 0.28 * bloom;
              g.strokeStyle = spectrum[i];
              g.stroke();
            }
          }
          for (let j = 0; j < (tier === 2 || tier === 4 ? 2 : 1); j++)
            for (let i = 0; i < 7; i++) {
              g.beginPath();
              g.arc(
                0,
                0,
                (tier === 4 ? 343 + j * 108 : 213 + j * 81) * charge,
                i * 0.898,
                i * 0.898 + 0.86,
              );
              g.strokeStyle = tier === 4 ? spectrum[i] : light;
              g.lineWidth = tier === 4 ? 10 : 5;
              g.globalAlpha = bloom;
              g.stroke();
            }
          g.restore();
        }
        for (const s of sparks) {
          const a = t - s.at;
          if (a > s.life) continue;
          const u = a / 1000,
            x = 480 + s.vx * u,
            y = 302 + s.vy * u + 500 * u * u;
          g.globalAlpha = 1 - a / s.life;
          g.lineWidth = 3;
          g.strokeStyle = s.vx > 0 ? '#ff9d19' : '#ff5512';
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x - s.vx * 0.026, y - (s.vy + 1000 * u) * 0.026);
          g.stroke();
        }
        g.font = 'bold 26px STKaiti,KaiTi,serif';
        for (const w of words) {
          const u = (t - w.at) / 660;
          if (u > 1) continue;
          g.globalAlpha = 1 - u * u;
          let x = 480 + w.dx * Math.sqrt(u),
            y = 302 - 405 * u + 274 * u * u;
          g.lineWidth = 4;
          g.strokeStyle = '#773210';
          g.strokeText(w.label, x, y);
          g.fillStyle = '#ffda77';
          g.fillText(w.label, x, y);
        }
        g.globalAlpha = 1;
        const reels = t < revealAt ? drums : fixed;
        const width = 850,
          slot = width / reels.length;
        g.save();
        g.translate(480, 62);
        // Lacquer frame, individual ivory drums and a single central payline.
        g.fillStyle = '#35211b';
        g.beginPath();
        g.roundRect(-width / 2 - 16, -55, width + 32, 110, 12);
        g.fill();
        g.strokeStyle = '#d29949';
        g.lineWidth = 3;
        g.stroke();
        g.strokeStyle = '#ffe2a0';
        g.lineWidth = 1;
        g.strokeRect(-width / 2 - 6, -48, width + 12, 96);
        const drum = g.createLinearGradient(0, -43, 0, 43);
        [
          '#69472c',
          '#c5a16c',
          '#f8e8c1',
          '#fff7e1',
          '#f9e5b9',
          '#c8a574',
          '#66452d',
        ].forEach((c, i) => drum.addColorStop(i / 6, c));
        reels.forEach((r, i) => {
          const x = (i + 0.5) * slot - width / 2,
            age = t - r.stop;
          const remaining = Math.max(0, -age);
          // Constant-speed spin, quadratic braking, then one damped detent.
          const speed = 1 / (78 + 5 * (i % 4));
          const phase =
            remaining > 680
              ? (remaining - 340) * speed
              : (remaining * remaining * speed) / 1360;
          const recoil =
            age >= 0 && age < 195
              ? Math.sin((age / 195) * Math.PI * 2) * 0.22 * (1 - age / 195)
              : 0;
          const nearest = Math.round(phase);
          g.save();
          g.translate(x, 0);
          g.beginPath();
          g.roundRect(-slot / 2 + 4, -43, slot - 8, 86, 4);
          g.clip();
          g.fillStyle = drum;
          g.fillRect(-slot / 2, -43, slot, 86);
          if (age >= 0) {
            g.fillStyle = age < 135 ? '#fff3a5' : '#ffdfa788';
            g.fillRect(-slot / 2, -19, slot, 38);
          }
          for (let k = nearest - 2; k <= nearest + 2; k++) {
            const y = (k - phase + recoil) * 40;
            if (Math.abs(y) > 56) continue;
            if (age >= 0 && k !== 0) continue;
            const center = 1 - clamp(Math.abs(y) / 53);
            g.save();
            g.translate(0, y);
            g.scale(1, 0.5 + 0.5 * center);
            g.globalAlpha = 0.19 + 0.81 * center;
            g.fillStyle = age >= 0 ? '#842915' : '#312318';
            g.font = 'bold 27px STKaiti,KaiTi,serif';
            g.fillText(
              k === 0 ? r.text : r.strip[(k + r.strip.length) % r.strip.length],
              0,
              9,
              slot - 19,
            );
            g.restore();
          }
          g.strokeStyle = '#9c4d2580';
          g.lineWidth = 1;
          for (const y of [-19, 19]) g.strokeRect(-slot / 2, y, slot, 0);
          g.restore();
          for (const y of [-50, 50]) {
            g.fillStyle =
              age >= 0 || Math.floor(t / 110 + i) % 2 ? '#ffdf79' : '#9f6a38';
            g.beginPath();
            g.arc(x, y, 3.5, 0, Math.PI * 2);
            g.fill();
          }
        });
        for (const side of [-1, 1]) {
          const x = side * (width / 2 + 12);
          g.fillStyle = '#bd3b21';
          g.beginPath();
          g.moveTo(x, -10);
          g.lineTo(x - side * 21, 0);
          g.lineTo(x, 10);
          g.closePath();
          g.fill();
          g.strokeStyle = '#ffda83';
          g.stroke();
        }
        g.restore();
        g.font = 'bold 23px STKaiti,KaiTi,serif';
        g.fillStyle = '#502e1b';
        if (t >= 2870)
          g.fillText(
            [
              '锻造成器',
              '附灵',
              '双附灵',
              e.artId ? '器诀显现' : '器蕴显现',
              '器蕴 · 器诀',
            ][tier],
            480,
            151,
          );
      }
      function tick(now) {
        const t = now - start;
        if (t >= 3890 || location.href !== url || !host.isConnected)
          return finish();
        try {
          if (t - last >= 31) {
            paint(t);
            last = t;
          }
          raf = requestAnimationFrame(tick);
        } catch {
          finish();
        }
      }
      timeout = setTimeout(finish, 4200);
      host.onclick = finish;
      host.oncancel = finish;
      document.addEventListener('visibilitychange', finish);
      window.addEventListener('pagehide', finish);
      document.body.append(host);
      host.showModal();
      raf = requestAnimationFrame(tick);
    });
  }
    const key=Symbol.for('daoyou.forge.ceremony');
  if(window[key])return;
  const original=window.fetch;
  let busy=false;
  window.fetch=function(input,init){
    const request=original.apply(this,arguments);
    if(busy||(init?.method??input?.method??'GET')!=='POST')return request;
    try{
      const path=new URL(input?.url??input,location.href).pathname;
      if(path!=='/api/combat-v6/forging')return request;
    }catch{return request}
    return request.then(async response=>{
      if(!response.ok||busy||document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches)return response;
      busy=true;
      try{
        const body=await response.clone().json();
        if(body.success&&body.data?.equipment&&!document.hidden)await ceremony(body.data.equipment);
      }catch(error){console.warn('[斗法光影] 锻造动画跳过',error)}
      finally{busy=false}
      return response;
    });
  };
  window[key]=true;
;
})();

// Spirit fusion. Show the server's actual inheritance decisions.
(() => {
  const { species, skills, background } = {"species":{"combat.wild.species.spirit-fox":{"name":"烛尾狐","icon":"/assets/icons/beast-spirit-fox.webp","core":["beast.spirit-flame"],"role":"法宠"},"combat.wild.species.rock-boar":{"name":"钢背猪","icon":"/assets/icons/beast-rock-boar.webp","core":[],"role":"肉宠"},"combat.wild.species.wind-wolf":{"name":"精灵狼","icon":"/assets/icons/beast-wind-wolf.webp","core":[],"role":"物理宠"},"combat.wild.species.mimi":{"name":"咪咪","icon":"/assets/icons/beast-mimi.webp","core":[],"role":"物理宠"},"combat.wild.species.fire-crow":{"name":"火鸦","icon":"/assets/icons/beast-fire-crow.webp","core":["beast.wildfire"],"role":"法宠"},"combat.wild.species.red-tail-scorpion":{"name":"双尾蝎","icon":"/assets/icons/beast-red-tail-scorpion.webp","core":["beast.advanced-poison"],"role":"物理宠"},"combat.wild.species.stoneback-bear":{"name":"抱月熊","icon":"/assets/icons/beast-stoneback-bear.webp","core":[],"role":"肉宠"},"combat.wild.species.snow-crane":{"name":"琉璃鹤","icon":"/assets/icons/beast-snow-crane.webp","core":[],"role":"速宠"},"combat.wild.species.moon-marten":{"name":"无影貂","icon":"/assets/icons/beast-moon-marten.webp","core":["beast.stealth"],"role":"速宠"},"combat.wild.species.dark-shell-turtle":{"name":"蛇颈玄龟","icon":"/assets/icons/beast-snake-neck-turtle.webp","core":["beast.advanced-defense"],"role":"肉宠"},"combat.wild.species.ink-jiao":{"name":"墨蛟","icon":"/assets/icons/beast-ink-jiao.webp","core":["beast.flood"],"role":"法宠"},"combat.wild.species.silverwing-mantis":{"name":"银翅螳螂","icon":"/assets/icons/beast-silverwing-mantis.webp","core":[],"role":"物理宠"},"combat.wild.species.rock-horn-rhino":{"name":"狰","icon":"/assets/icons/beast-zheng.webp","core":[],"role":"物理宠"},"combat.wild.species.three-legged-golden-toad":{"name":"三足金蟾","icon":"/assets/icons/beast-three-legged-golden-toad.webp","core":["beast.wildfire"],"role":"法宠"},"combat.wild.species.thunder-peng":{"name":"雷鹏","icon":"/assets/icons/beast-thunder-peng.webp","core":["beast.thunderstorm"],"role":"法宠"},"combat.wild.species.six-eyed-ape":{"name":"六目灵猿","icon":"/assets/icons/beast-six-eyed-ape.webp","core":["beast.advanced-perception"],"role":"物理宠"},"combat.wild.species.ghost-lantern-butterfly":{"name":"冥灯蝶","icon":"/assets/icons/beast-ghost-lantern-butterfly.webp","core":["beast.ghost"],"role":"速宠"},"combat.wild.species.nether-tiger":{"name":"幽冥虎","icon":"/assets/icons/beast-nether-tiger.webp","core":["beast.advanced-exorcism","beast.spirit-flame"],"role":"物理宠"},"combat.wild.species.mingshe":{"name":"鸣蛇","icon":"/assets/icons/beast-mingshe.webp","core":[],"role":"法宠"},"combat.wild.species.shen-clam":{"name":"蜃蚌","icon":"/assets/icons/beast-shen-clam.webp","core":["beast.water-attack"],"role":"肉宠"},"combat.wild.species.qingluan":{"name":"青鸾","icon":"/assets/icons/beast-qingluan.webp","core":[],"role":"速宠"},"combat.wild.species.xiezhi":{"name":"獬豸","icon":"/assets/icons/beast-xiezhi.webp","core":[],"role":"肉宠"},"combat.wild.species.nine-tailed-fox":{"name":"九尾狐","icon":"/assets/icons/beast-nine-tailed-fox.webp","core":["beast.water-attack"],"role":"法宠"},"combat.wild.species.huodou":{"name":"祸斗","icon":"/assets/icons/beast-huodou.webp","core":["beast.wildfire"],"role":"法宠"},"combat.wild.species.xuangui":{"name":"旋龟","icon":"/assets/icons/beast-xuangui.webp","core":[],"role":"肉宠"},"combat.wild.species.zhuyan":{"name":"朱厌","icon":"/assets/icons/beast-zhuyan.webp","core":[],"role":"物理宠"},"combat.wild.species.bifang":{"name":"毕方","icon":"/assets/icons/beast-bifang.webp","core":["beast.wildfire"],"role":"法宠"},"combat.wild.species.baize":{"name":"白泽","icon":"/assets/icons/beast-baize.webp","core":[],"role":"法宠"},"combat.wild.species.qiongqi":{"name":"穷奇","icon":"/assets/icons/beast-qiongqi.webp","core":[],"role":"物理宠"},"combat.wild.species.taotie":{"name":"饕餮","icon":"/assets/icons/beast-taotie.webp","core":[],"role":"物理宠"},"combat.wild.species.yinglong":{"name":"应龙","icon":"/assets/icons/beast-yinglong.webp","core":["beast.flood"],"role":"法宠"},"combat.wild.species.golden-crow":{"name":"金乌","icon":"/assets/icons/beast-golden-crow.webp","core":["beast.wildfire"],"role":"法宠"},"combat.wild.species.qilin":{"name":"麒麟","icon":"/assets/icons/beast-qilin.webp","core":[],"role":"肉宠"},"combat.wild.species.diting":{"name":"谛听","icon":"/assets/icons/beast-diting.webp","core":["beast.advanced-perception"],"role":"法宠"}},"skills":{"beast.spirit-flame":{"name":"灵火"},"beast.combo":{"name":"连击","icon":"/assets/icons/beast-skill-combo-totem-v2.webp"},"beast.advanced-combo":{"name":"高级连击","icon":"/assets/icons/beast-skill-combo-totem-v2.webp"},"beast.counter":{"name":"反击","icon":"/assets/icons/beast-skill-counter-totem-v2.webp"},"beast.advanced-counter":{"name":"高级反击","icon":"/assets/icons/beast-skill-counter-totem-v2.webp"},"beast.critical":{"name":"必杀","icon":"/assets/icons/beast-skill-critical-totem-v2.webp"},"beast.advanced-critical":{"name":"高级必杀","icon":"/assets/icons/beast-skill-critical-totem-v2.webp"},"beast.spell-critical":{"name":"灵法会心","icon":"/assets/icons/beast-skill-spell-critical-totem-v2.webp"},"beast.advanced-spell-critical":{"name":"高级灵法会心","icon":"/assets/icons/beast-skill-spell-critical-totem-v2.webp"},"beast.regeneration":{"name":"自愈","icon":"/assets/icons/beast-skill-regeneration-totem-v2.webp"},"beast.advanced-regeneration":{"name":"高级自愈","icon":"/assets/icons/beast-skill-regeneration-totem-v2.webp"},"beast.meditation":{"name":"回灵","icon":"/assets/icons/beast-skill-meditation-totem-v2.webp"},"beast.advanced-meditation":{"name":"高级回灵","icon":"/assets/icons/beast-skill-meditation-totem-v2.webp"},"beast.agility":{"name":"迅捷","icon":"/assets/icons/beast-skill-agility-totem-v2.webp"},"beast.advanced-agility":{"name":"高级迅捷","icon":"/assets/icons/beast-skill-agility-totem-v2.webp"},"beast.spell-mastery":{"name":"灵法精通","icon":"/assets/icons/beast-skill-spell-mastery-totem-v2.webp"},"beast.advanced-spell-mastery":{"name":"高级灵法精通","icon":"/assets/icons/beast-skill-spell-mastery-totem-v2.webp"},"beast.sluggish":{"name":"迟钝","icon":"/assets/icons/beast-skill-sluggish-totem-v2.webp"},"beast.thunder":{"name":"雷击"},"beast.falling-rock":{"name":"落岩"},"beast.water-attack":{"name":"水击","icon":"/assets/icons/beast-skill-water-attack-totem-v2.webp"},"beast.lifesteal":{"name":"噬血","icon":"/assets/icons/beast-skill-lifesteal-totem-v2.webp"},"beast.advanced-lifesteal":{"name":"高级噬血","icon":"/assets/icons/beast-skill-lifesteal-totem-v2.webp"},"beast.reflection":{"name":"反震","icon":"/assets/icons/beast-skill-reflection-totem-v2.webp"},"beast.advanced-reflection":{"name":"高级反震","icon":"/assets/icons/beast-skill-reflection-totem-v2.webp"},"beast.divine-revival":{"name":"涅槃重生"},"beast.advanced-divine-revival":{"name":"高级涅槃重生"},"beast.spell-reflection":{"name":"灵法反震","icon":"/assets/icons/beast-skill-spell-reflection-totem-v2.webp"},"beast.advanced-spell-reflection":{"name":"高级灵法反震","icon":"/assets/icons/beast-skill-spell-reflection-totem-v2.webp"},"beast.wisdom":{"name":"慧根","icon":"/assets/icons/beast-skill-wisdom-totem-v2.webp"},"beast.advanced-wisdom":{"name":"高级慧根","icon":"/assets/icons/beast-skill-wisdom-totem-v2.webp"},"beast.sneak-attack":{"name":"偷袭","icon":"/assets/icons/beast-skill-sneak-attack-totem-v2.webp"},"beast.advanced-sneak-attack":{"name":"高级偷袭","icon":"/assets/icons/beast-skill-sneak-attack-totem-v2.webp"},"beast.spell-resistance":{"name":"御法","icon":"/assets/icons/beast-skill-spell-resistance-totem-v2.webp"},"beast.advanced-spell-resistance":{"name":"高级御法","icon":"/assets/icons/beast-skill-spell-resistance-totem-v2.webp"},"beast.parry":{"name":"招架","icon":"/assets/icons/beast-skill-parry-totem-v2.webp"},"beast.advanced-parry":{"name":"高级招架","icon":"/assets/icons/beast-skill-parry-totem-v2.webp"},"beast.defense":{"name":"铁骨","icon":"/assets/icons/beast-skill-defense-totem-v2.webp"},"beast.advanced-defense":{"name":"高级铁骨","icon":"/assets/icons/beast-skill-defense-totem-v2.webp"},"beast.strength":{"name":"蛮力"},"beast.advanced-strength":{"name":"高级蛮力"},"beast.thunderstorm":{"name":"九霄神雷"},"beast.mountain-crush":{"name":"山崩地裂"},"beast.flood":{"name":"翻江倒海"},"beast.wildfire":{"name":"红莲业火","icon":"/assets/icons/beast-skill-wildfire-totem-v2.webp"},"beast.spell-combo":{"name":"灵法连击","icon":"/assets/icons/beast-skill-spell-combo-totem-v2.webp"},"beast.advanced-spell-combo":{"name":"高级灵法连击","icon":"/assets/icons/beast-skill-spell-combo-totem-v2.webp"},"beast.spell-fluctuation":{"name":"法威无常","icon":"/assets/icons/beast-skill-spell-fluctuation-totem-v2.webp"},"beast.advanced-spell-fluctuation":{"name":"高级法威无常","icon":"/assets/icons/beast-skill-spell-fluctuation-totem-v2.webp"},"beast.stealth":{"name":"隐身"},"beast.advanced-stealth":{"name":"高级隐身"},"beast.perception":{"name":"灵觉"},"beast.advanced-perception":{"name":"高级灵觉"},"beast.poison":{"name":"毒性"},"beast.advanced-poison":{"name":"高级毒性"},"beast.miracle":{"name":"解厄","icon":"/assets/icons/beast-skill-miracle-totem-v2.webp"},"beast.advanced-miracle":{"name":"高级避厄","icon":"/assets/icons/beast-skill-miracle-totem-v2.webp"},"beast.concentration":{"name":"定神","icon":"/assets/icons/beast-skill-concentration-totem-v2.webp"},"beast.advanced-concentration":{"name":"高级定神","icon":"/assets/icons/beast-skill-concentration-totem-v2.webp"},"beast.eternity":{"name":"灵效绵长","icon":"/assets/icons/beast-skill-eternity-totem-v2.webp"},"beast.advanced-eternity":{"name":"高级灵效绵长","icon":"/assets/icons/beast-skill-eternity-totem-v2.webp"},"beast.ghost":{"name":"灵魂体","icon":"/assets/icons/beast-skill-ghost-totem-v2.webp"},"beast.advanced-ghost":{"name":"高级灵魂体","icon":"/assets/icons/beast-skill-ghost-totem-v2.webp"},"beast.exorcism":{"name":"镇魂","icon":"/assets/icons/beast-skill-exorcism-totem-v2.webp"},"beast.advanced-exorcism":{"name":"高级镇魂","icon":"/assets/icons/beast-skill-exorcism-totem-v2.webp"},"beast.denial":{"name":"绝灵","icon":"/assets/icons/beast-skill-denial-totem-v2.webp"},"beast.advanced-denial":{"name":"高级绝灵","icon":"/assets/icons/beast-skill-denial-totem-v2.webp"},"beast.all-seeing":{"name":"观照万象","icon":"/assets/icons/beast-skill-all-seeing-totem-v2.webp"},"beast.mountain-breaker":{"name":"摧山","icon":"/assets/icons/beast-skill-mountain-breaker-totem-v2.webp"},"beast.karmic-retribution":{"name":"善恶有报","icon":"/assets/icons/beast-skill-karmic-retribution-totem-v2.webp"},"beast.radiant-barrier":{"name":"凝光炼彩","icon":"/assets/icons/beast-skill-radiant-barrier-totem-v2.webp"},"beast.auspicious-vitality":{"name":"瑞气盈身","icon":"/assets/icons/beast-skill-auspicious-vitality-totem-v2.webp"},"beast.bloodthirsty-pursuit":{"name":"嗜血追击","icon":"/assets/icons/beast-skill-bloodthirsty-pursuit-totem-v2.webp"},"beast.surprise-spell":{"name":"出奇制胜","icon":"/assets/icons/beast-skill-surprise-spell-totem-v2.webp"},"beast.innate-wisdom":{"name":"灵慧天成","icon":"/assets/icons/beast-skill-innate-wisdom-totem-v2.webp"},"beast.overwhelming-might":{"name":"凶威滔天","icon":"/assets/icons/beast-skill-overwhelming-might-totem-v2.webp"},"beast.spirit-guard":{"name":"灵罡护体","icon":"/assets/icons/beast-skill-spirit-guard-totem-v2.webp"},"beast.wind-strike":{"name":"凌风掠影","icon":"/assets/icons/beast-skill-wind-strike-totem-v2.webp"},"beast.barrier-breaker":{"name":"壁垒击破","icon":"/assets/icons/beast-skill-barrier-breaker-totem-v2.webp"},"beast.mind-shatter":{"name":"摧心裂魄","icon":"/assets/icons/beast-skill-mind-shatter-totem-v2.webp"},"beast.unanticipated":{"name":"出其不意","icon":"/assets/icons/beast-skill-unanticipated-totem-v2.webp"},"beast.flight":{"name":"飞行"},"beast.advanced-flight":{"name":"高级飞行"},"beast.fortune":{"name":"幸运"},"beast.advanced-fortune":{"name":"高级幸运"},"beast.coordination":{"name":"号令"},"beast.advanced-coordination":{"name":"高级号令"},"beast.sweeping-strike":{"name":"横扫四方","icon":"/assets/icons/beast-skill-sweeping-strike-totem-v1.webp"},"beast.spirit-surge":{"name":"灵息激发","icon":"/assets/icons/beast-skill-spirit-surge-totem-v1.webp"},"beast.spirit-conversion":{"name":"宝相庄严","icon":"/assets/icons/beast-skill-spirit-conversion-totem-v1.webp"},"beast.wind-pursuit":{"name":"风起龙游","icon":"/assets/icons/beast-skill-wind-pursuit-totem-v1.webp"},"beast.golden-strike":{"name":"招财进宝","icon":"/assets/icons/beast-skill-golden-strike-totem-v1.webp"},"beast.eightfold-flame":{"name":"十日横空","icon":"/assets/icons/beast-skill-eightfold-flame-totem-v1.webp"}},"background":"data:image/webp;base64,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"};
  const types = {
    肉宠: '瑞气盈身 凝光炼彩 高级涅槃重生 高级避厄 高级幸运',
    法宠: '高级灵法连击 高级灵法会心 高级灵法精通 灵慧天成 出奇制胜',
    物理宠: '高级连击 高级必杀 高级偷袭 凶威滔天 嗜血追击',
    速宠: '高级迅捷 高级隐身 高级避厄 高级涅槃重生 凌风掠影',
  };
  const title = (id) => skills[id]?.name || id;
  function plan(parents, child, manual = false) {
    const breed = species[child.speciesId];
    if (!breed || !Array.isArray(child.skills)) return;
    const got = new Set(child.skills),
      core = breed.core.filter((id) => got.has(id));
    const candidates = [...new Set(parents.flatMap((p) => p.skills))]
      .sort()
      .filter((id) => !core.includes(id));
    if (
      child.skills.some((id) => !core.includes(id) && !candidates.includes(id))
    )
      return;
    const role = breed.role,
      top = new Set(types[role].split(' '));
    if (breed.name === '谛听') top.add('观照万象');
    if (breed.name === '金乌') top.add('十日横空');
    const count = [...got].filter((id) => top.has(title(id))).length;

    let time = 2560;
    const cards = candidates.map((id, index) => {
      const win = got.has(id),
        rare = win && top.has(title(id)),
        duration = rare ? 1320 : 330;
      if (index && index % 14 === 0) time += 1080;
      const start = manual ? Infinity : time;
      time += duration + (rare ? 252 : 40);
      return { id, win, rare, duration, start };
    });
    return {
      parents,
      child,
      breed,
      role,
      manual,
      count,
      cards,
      core,
      finish: manual && cards.length ? Infinity : time,
      end: manual && cards.length ? Infinity : time + 2100,
    };
  }
  const clamp = (x) => Math.max(0, Math.min(x, 1)),
    ease = (x) => 1 - (1 - clamp(x)) ** 3,
    TAU = 2 * Math.PI;
  function renderer(canvas, model) {
    const { parents, child, breed, role, manual, count, cards, core } = model;
    const g = canvas.getContext('2d'),
      images = new Map();
    function load(src) {
      if (!src || images.has(src)) return;
      const img = new Image();
      img.src = src;
      images.set(src, img);
    }
    load(background);
    for (const p of [...parents, child]) load(species[p.speciesId]?.icon);
    for (const c of cards) load(skills[c.id]?.icon);
    function icon(src, x, y, size, fallback) {
      const img = images.get(src);
      if (img?.naturalWidth)
        g.drawImage(img, x - size / 2, y - size / 2, size, size);
      else text(fallback, x, y, Math.min(52, size * 0.55), '#91602a');
    }
    function text(s, x, y, size, color = '#243e3b', max = 940) {
      g.fillStyle = color;
      g.font = 'bold ' + size + 'px STKaiti,KaiTi,"Songti SC",serif';
      g.fillText(s, x, y, max);
    }
    function box(x, y, w, h, r, fill, edge) {
      g.beginPath();
      g.roundRect(x, y, w, h, r);
      if (fill) {
        g.fillStyle = fill;
        g.fill();
      }
      if (edge) {
        g.lineWidth = 2;
        g.strokeStyle = edge;
        g.stroke();
      }
    }
    function shine(x, y, r, color) {
      let v = g.createRadialGradient(x, y, 0, x, y, r);
      v.addColorStop(0, '#fffee2');
      v.addColorStop(0.36, color);
      v.addColorStop(1, color + '00');
      g.fillStyle = v;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    function orbit(x, y, r, angle, color) {
      g.save();
      g.translate(x, y);
      g.rotate(angle);
      g.strokeStyle = color;
      g.lineWidth = 2;
      for (let i = 0; i < 8; i++) {
        g.rotate(TAU / 8);
        g.beginPath();
        g.arc(0, 0, r, 0, 0.72);
        g.stroke();
        g.fillStyle = color;
        g.fillRect(r - 3, -3, 6, 6);
      }
      g.restore();
    }
    function tile(card, i, x, y, t, deal) {
      const u = ease((t - deal - i * 25) / 405);
      if (!u) return;
      const age = t - card.start,
        flip = manual ? clamp(age / 360) : 1,
        front = flip >= 0.5;
      const shown = age >= (manual ? 180 : 0),
        hot = shown && card.rare,
        miss = shown && !card.win;
      const phase = clamp(
        (age - (manual ? 180 : 0)) / (card.duration - (manual ? 180 : 0)),
      );
      const flash = hot ? Math.sin(Math.PI * phase) ** 2 : 0;
      g.save();
      g.translate(
        500 + (x - 500) * u,
        163 + (y - 163) * u - 48 * Math.sin(u * Math.PI),
      );
      g.rotate((1 - u) * (i % 2 ? 1 : -1) * TAU);
      const bounce = hot
        ? 0.42 * Math.sin(Math.PI * phase) ** 2 +
          0.08 * Math.sin(phase * 4 * Math.PI) * Math.sin(Math.PI * phase)
        : 0.13 * Math.sin(phase * Math.PI);
      const scale = u * (1 + bounce);
      if (flash) {
        g.save();
        g.globalAlpha = 0.95 * flash;
        shine(0, 0, 172, '#ffbb25');
        orbit(0, 0, 98 + phase * 22, phase * 4, '#ffc032');
        g.rotate(phase * 1.8);
        for (let j = 0; j < 16; j++) {
          g.rotate(TAU / 16);
          g.fillStyle = j % 2 ? '#ffeb91' : '#fffcdf';
          g.fillRect(83, -2, 26 + 38 * flash, 4);
        }
        g.restore();
      }
      g.scale(
        Math.max(0.015, Math.abs(Math.cos(Math.PI * flip))) * scale,
        scale,
      );
      box(
        -60,
        -65,
        120,
        130,
        9,
        !front
          ? '#193d40'
          : hot
            ? '#ffedb9'
            : miss
              ? '#a4a39e'
              : shown
                ? '#b7efd7'
                : '#f8f4e5',
        hot ? '#c57711' : miss ? '#777773' : shown ? '#15815c' : '#aa8951',
      );
      box(
        -55,
        -60,
        110,
        120,
        6,
        null,
        !front
          ? '#ae925f'
          : hot
            ? '#e8ad3b'
            : miss
              ? '#868786'
              : shown
                ? '#339772'
                : '#d8c9a9',
      );
      if (!front) {
        orbit(0, 0, 35, 0.4, '#ad9565');
        text('灵', 0, 0, 32, '#fce4ac');
        text('◆', 0, -47, 11, '#c7a869');
        text('◆', 0, 47, 11, '#c7a869');
      } else {
        const label = title(card.id);
        g.globalAlpha = miss ? 0.42 : 1;
        if (miss) g.filter = 'grayscale(1)';
        icon(skills[card.id]?.icon, 0, -27, 55, label[0]);
        g.filter = 'none';
        g.globalAlpha = 1;
        text(label, 0, 13, 19, miss ? '#484947' : '#302719', 103);
        text(
          !shown ? '◇' : hot ? 'SSS · 继承' : card.win ? '✓ 继承' : '未继承',
          0,
          42,
          18,
          !shown
            ? '#ab9162'
            : hot
              ? '#ae460f'
              : card.win
                ? '#187565'
                : '#70695f',
        );
      }
      if (flash) {
        g.globalAlpha = flash;
        g.strokeStyle = '#ffffe7';
        g.lineWidth = 4;
        g.strokeRect(-56, -61, 112, 122);
        g.fillStyle = '#fffbe3';
        for (let j = 0; j < 6; j++) {
          let a = (TAU * j) / 6 + phase * 2,
            x = 51 * Math.cos(a),
            y = 55 * Math.sin(a);
          g.fillRect(x - 9, y - 1, 18, 2);
          g.fillRect(x - 1, y - 9, 2, 18);
        }
      }
      g.restore();
    }
    return function draw(t) {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#f6f2e6';
      g.fillRect(0, 0, 1000, 660);
      if (images.get(background).naturalWidth)
        g.drawImage(images.get(background), 0, 0, 1000, 660);
      box(9, 9, 982, 642, 5, null, '#b8a271');
      if (t < 1420) {
        const u = clamp((t - 345) / 1075),
          angle = u * u * TAU * 1.52,
          rad = 263 * (1 - u ** 2);
        text('灵  兽  合  契', 500, 70, 32);
        for (let j = 0; j < 2; j++) {
          const b = parents[j],
            theta = angle + j * Math.PI,
            x = 500 - rad * Math.cos(theta),
            y = 310 + rad * 0.47 * Math.sin(theta);
          const color = j ? '#b86c29' : '#307c77';
          for (let h = 1; h < 25; h++) {
            g.globalAlpha = (1 - h / 25) * u;
            g.fillStyle = color;
            g.beginPath();
            g.arc(
              500 - rad * Math.cos(theta - h * 0.038),
              310 + rad * 0.47 * Math.sin(theta - h * 0.038),
              7 - h / 4,
              0,
              TAU,
            );
            g.fill();
          }
          g.globalAlpha = 1;
          orbit(x, y, 131 * (1 - u * 0.58), theta, color);
          icon(species[b.speciesId]?.icon, x, y, 236 * (1 - u * 0.65), b.name);
          if (u < 0.4)
            text(
              b.name + ' · ' + b.skills.length + ' 技能',
              x,
              y + 165,
              27,
              color,
            );
        }
        shine(500, 310, 15 + u ** 4 * 315, '#ffd263');
        return;
      }
      const birth = ease((t - 1420) / 525),
        cy = 310 - 169 * birth;
      shine(500, cy, 295 - 173 * birth, '#f6c66a');
      orbit(500, cy, 105 * birth, t / 1900, '#ae8544');
      icon(
        breed.icon,
        500,
        cy,
        (206 + 58 * Math.sin(birth * Math.PI)) * birth,
        child.name,
      );
      if (t < 1800) return;
      text(child.name + ' · ' + role, 500, 269, 28);
      if (core.length)
        text(
          '先天  ' + core.map(title).join(' · '),
          500,
          305,
          21,
          '#8f4f20',
          680,
        );
      const page = currentPage(model, t),
        visible = cards.slice(page, page + 14),
        deal = page
          ? manual
            ? model.deals[page]
            : cards[page].start - 820
          : 1770;
      const seen = cards
          .filter((c) => t >= c.start + (manual ? 180 : 0))
          .sort((a, b) => a.start - b.start),
        hits = seen.filter((c) => c.win).length;
      text('已揭  ' + seen.length + ' / ' + cards.length, 170, 276, 21);
      text('继承  ' + hits + ' 项', 835, 276, 21);
      const active = seen.at(-1);
      for (const top of [false, true])
        visible.forEach((c, i) => {
          if ((c.rare && t >= c.start && t < c.start + c.duration) !== top)
            return;
          const [x, y] = position(visible.length, i);
          tile(c, i, x, y, t, deal);
        });
      if (t >= model.finish) {
        text(
          '合契已成　共 ' + child.skills.length + ' 技能　·　SSS × ' + count,
          500,
          630,
          22,
          '#974222',
        );
      } else if (manual) {
        text('点击卡牌揭晓', 500, 630, 21);
      } else if (active) {
        text(
          title(active.id) +
            '  ·  ' +
            (active.rare ? 'SSS 继承' : active.win ? '继承' : '未继承'),
          500,
          631,
          22,
          active.rare ? '#b64811' : '#294842',
        );
      }
    };
  }
  function position(n, i) {
    const cols = Math.min(7, n - Math.floor(i / 7) * 7);
    return [
      500 + ((i % 7) - (cols - 1) / 2) * 135,
      (n > 7 ? 403 : 476) + Math.floor(i / 7) * 146,
    ];
  }
  function currentPage(model, t) {
    let page = 0;
    for (let j = 14; j < model.cards.length; j += 14)
      if (t >= (model.manual ? model.deals?.[j] : model.cards[j].start - 820))
        page = j;
    return page;
  }
  function openCards(model, t, canvas, event) {
    if (!model.manual || t < 2560 || Number.isFinite(model.finish))
      return false;
    const page = currentPage(model, t),
      slice = model.cards.slice(page, page + 14);
    if (page && t < model.deals[page] + 760) return false;
    let selected = slice;
    if (event) {
      const rect = canvas.getBoundingClientRect();
      const x = ((event.clientX - rect.left) * 1000) / rect.width,
        y = ((event.clientY - rect.top) * 660) / rect.height;
      selected = slice.filter((c, i) => {
        const [cx, cy] = position(slice.length, i);
        return Math.abs(cx - x) <= 60 && Math.abs(cy - y) <= 65;
      });
    }
    const fresh = selected.filter((c) => !Number.isFinite(c.start));
    if (!fresh.length) return false;
    for (const c of fresh) c.start = t;
    if (slice.every((c) => Number.isFinite(c.start))) {
      let end = Math.max(...slice.map((c) => c.start + c.duration)) + 180;
      for (let j = page + 14; j < model.cards.length; j += 14) {
        model.deals ??= {};
        model.deals[j] = end;
        if (event) return true;
        const next = model.cards.slice(j, j + 14);
        for (const c of next) c.start = end + 820;
        end += 1000 + Math.max(...next.map((c) => c.duration));
      }
      model.finish = end;
      model.end = end + 2100;
    }
    return true;
  }
  const key = Symbol.for('daoyou.fusion.ceremony');
if (window[key]) return;
const original = window.fetch;
const setting = 'dy.fusion.manual';
function manualEnabled() {
  try {
    return localStorage.getItem(setting) === '1';
  } catch {
    return false;
  }
}
function controls() {
  const panel = document.querySelector(
    'section[aria-label="左侧灵兽"]',
  )?.nextElementSibling;
  const menu = document.querySelector('#dy-body');
  for (const root of [panel, menu]) {
    if (!root || root.querySelector('[data-fusion-settings]')) continue;
    const options = document.createElement('details');
    options.dataset.fusionSettings = '';
    options.style.cssText =
      'font-size:13px;margin:6px 0;text-align:center;cursor:pointer';
    options.innerHTML =
      '<summary>斗法光影</summary><label><input type="checkbox" role="switch"> 合宠手动翻牌</label>';
    const input = options.querySelector('input');
    input.checked = manualEnabled();
    input.onchange = () => {
      try {
        localStorage.setItem(setting, input.checked ? '1' : '0');
      } catch {}
      for (const other of document.querySelectorAll(
        '[data-fusion-settings] input',
      ))
        other.checked = input.checked;
    };
    root.append(options);
  }
}
controls();
let pending = false;
new MutationObserver((changes) => {
  if (
    pending ||
    !changes.some((row) =>
      [...row.addedNodes].some(
        (n) =>
          n.nodeType === 1 &&
          (n.matches('#dy-body,section[aria-label="左侧灵兽"]') ||
            n.querySelector('#dy-body,section[aria-label="左侧灵兽"]')),
      ),
    )
  )
    return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    controls();
  });
}).observe(document.body, { childList: true, subtree: true });
function readParent(side, id) {
  const panel = document.querySelector(
    'section[aria-label="' + side + '侧灵兽"]',
  );
  if (!panel) return;
  const key = Object.keys(panel).find((k) => k.startsWith('__reactFiber$'));
  for (let fiber = panel[key]; fiber; fiber = fiber.return) {
    for (const node of [fiber, fiber.alternate]) {
      const pet = node?.memoizedProps?.beast;
      if (pet?.id === id && Array.isArray(pet.skills)) return pet;
    }
  }
}
function show(model) {
  const host = document.createElement('dialog'),
    canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 660;
  canvas.style.cssText = 'display:block;width:100%;height:auto';
  host.style.cssText =
    'position:fixed;inset:0;margin:auto;padding:0;width:min(97vw,920px,131vh);max-width:none;max-height:none;border:1px solid #a98647;border-radius:6px;box-shadow:0 0 0 100vmax #141e1dc9;cursor:pointer';
  host.setAttribute('aria-label', '灵兽融合，点击跳过');
  host.append(canvas);
  const draw = renderer(canvas, model),
    url = location.href;
  return new Promise((resolve) => {
    let enable,
      raf,
      last = -100,
      done = false;
    function stop() {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', stop);
      window.removeEventListener('pagehide', stop);
      host.remove();
      resolve();
    }
    const start = performance.now(),
      timer = setTimeout(stop, model.manual ? 300000 : model.end + 450);
    function tick(now) {
      raf = 0;
      const time = now - start;
      if (time >= 2560 && enable) {
        enable();
        enable = null;
      }
      if (time >= model.end || url !== location.href || !host.isConnected)
        return stop();
      try {
        if (time - last >= 31) {
          draw(time);
          last = time;
        }
        if (
          model.manual &&
          !Number.isFinite(model.finish) &&
          time >= 2600 &&
          !model.cards.some(
            (c) =>
              Number.isFinite(c.start) && time < c.start + c.duration + 100,
          ) &&
          !Object.values(model.deals || {}).some((at) => time < at + 850)
        )
          return;
        raf = requestAnimationFrame(tick);
      } catch {
        stop();
      }
    }
    try {
      host.oncancel = stop;
      if (model.manual) {
        host.setAttribute('aria-label', '灵兽融合，手动翻牌');
        const row = document.createElement('div');
        row.style.cssText =
          'display:flex;justify-content:center;gap:14px;background:#f4efe4;padding:6px';
        const button = (label, handler) => {
          const el = document.createElement('button');
          el.type = 'button';
          el.textContent = label;
          el.onclick = handler;
          el.style.cssText =
            'border-radius:4px;background:#245650;color:#fff4d6;padding:5px 17px;font-size:15px;cursor:pointer';
          row.append(el);
          return el;
        };
        function turn(event) {
          const time = performance.now() - start;
          if (!openCards(model, time, canvas, event)) return;
          if (Number.isFinite(model.finish)) all.hidden = true;
          if (!raf) raf = requestAnimationFrame(tick);
        }
        canvas.onclick = turn;
        const all = button('全部翻开', () => turn());
        all.disabled = true;
        all.style.opacity = '.5';
        button('直接看结果', stop);
        host.append(row);
        enable = () => {
          all.disabled = false;
          all.style.opacity = '1';
        };
      } else host.onclick = stop;
      document.addEventListener('visibilitychange', stop);
      window.addEventListener('pagehide', stop);
      document.body.append(host);
      host.showModal();
      raf = requestAnimationFrame(tick);
    } catch {
      stop();
    }
  });
}
window.fetch = function (input, init) {
  const request = original.apply(this, arguments);
  if (init?.method !== 'POST' || typeof init.body !== 'string') return request;
  try {
    if (
      new URL(input?.url ?? input, location.href).pathname !==
        '/api/combat-v6/beasts/fuse' ||
      document.hidden ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return request;
    const { parents } = JSON.parse(init.body);
    const pair = parents.map(({ beastId }, i) =>
      readParent(i ? '右' : '左', beastId),
    );
    if (pair.length !== 2 || !pair.every(Boolean)) return request;
    const url = location.href;
    return request.then(async (response) => {
      if (!response.ok) return response;
      try {
        const body = await response.clone().json();
        const model =
          body.success &&
          body.data?.result &&
          plan(pair, body.data.result, manualEnabled());
        if (model && location.href === url && !document.hidden)
          await show(model);
      } catch (error) {
        console.warn('[斗法光影] 跳过融合动画', error);
      }
      return response;
    });
  } catch {
    return request;
  }
};
window[key] = true;
;
})();
