(function () {
  "use strict";

  const GRID_SIZE = 40;
  const TICK_MS = 110;
  const HALAY_DURATION_MS = 1800;
  const WALL_INTERVAL_NORMAL_MS = 9000;
  const WALL_INTERVAL_FAST_MS = 3500;
  const WALL_LIFETIME_MS = 4000;
  const MAX_DYNAMIC_WALL_CELLS = 42;
  const HIGH_SCORE_KEY = "yilan_oyunu_en_yuksek_puan";

  const canvas = document.getElementById("game-canvas");
  const confettiCanvas = document.getElementById("confetti-canvas");
  const confettiCtx = confettiCanvas.getContext("2d");

  const scoreEl = document.getElementById("score");
  const highScoreEl = document.getElementById("high-score");
  const musicToggleBtn = document.getElementById("music-toggle");
  const overlayEl = document.getElementById("overlay");
  const overlayTitleEl = document.getElementById("overlay-title");
  const overlayScoreEl = document.getElementById("overlay-score");
  const overlayHintEl = document.getElementById("overlay-hint");
  const recordToastEl = document.getElementById("record-toast");
  const halayStageEl = document.getElementById("halay-stage");

  // Sakin arka plan müziği ve kaybetme sesi sentezleyicisi (Web Audio API)
  const calmMusic = (function () {
    let audioCtx = null;
    let masterGain = null;
    let stepTimer = null;
    let isPlaying = false;
    let isMuted = false;
    let stepIndex = 0;

    const melody = [
      261.63, // C4
      329.63, // E4
      392.00, // G4
      440.00, // A4
      392.00, // G4
      329.63, // E4
      293.66, // D4
      349.23, // F4
      392.00, // G4
      329.63, // E4
      293.66, // D4
      261.63  // C4
    ];

    function ensureContext() {
      if (audioCtx) {
        return true;
      }
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        return false;
      }
      audioCtx = new AudioContextClass();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = isMuted ? 0 : 0.065;
      masterGain.connect(audioCtx.destination);
      return true;
    }

    function playNote(freq) {
      if (!audioCtx || !masterGain || isMuted) {
        return;
      }
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const noteGain = audioCtx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);

      noteGain.gain.setValueAtTime(0.0001, now);
      noteGain.gain.linearRampToValueAtTime(0.9, now + 0.08);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);

      osc.connect(noteGain);
      noteGain.connect(masterGain);

      osc.start(now);
      osc.stop(now + 1.0);
    }

    function start() {
      if (isPlaying) {
        return;
      }
      if (!ensureContext()) {
        return;
      }
      if (audioCtx.state === "suspended") {
        audioCtx.resume();
      }
      isPlaying = true;
      playNote(melody[stepIndex % melody.length]);
      stepIndex += 1;

      stepTimer = window.setInterval(function () {
        if (!isPlaying) {
          return;
        }
        playNote(melody[stepIndex % melody.length]);
        stepIndex += 1;
      }, 650);
    }

    function stop() {
      isPlaying = false;
      if (stepTimer !== null) {
        window.clearInterval(stepTimer);
        stepTimer = null;
      }
    }

    function toggleMute() {
      isMuted = !isMuted;
      if (masterGain && audioCtx) {
        masterGain.gain.setValueAtTime(isMuted ? 0 : 0.065, audioCtx.currentTime);
      }
      return isMuted;
    }

    function playLoseSound() {
      if (!ensureContext() || isMuted) {
        return;
      }
      if (audioCtx.state === "suspended") {
        audioCtx.resume();
      }

      const now = audioCtx.currentTime;
      const loseNotes = [311.13, 261.63, 196.0];

      loseNotes.forEach(function (freq, idx) {
        const startTime = now + idx * 0.14;
        const osc = audioCtx.createOscillator();
        const noteGain = audioCtx.createGain();

        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, startTime);

        noteGain.gain.setValueAtTime(0.0001, startTime);
        noteGain.gain.linearRampToValueAtTime(0.14, startTime + 0.02);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.28);

        osc.connect(noteGain);
        noteGain.connect(audioCtx.destination);

        osc.start(startTime);
        osc.stop(startTime + 0.3);
      });
    }

    return {
      start: start,
      stop: stop,
      toggleMute: toggleMute,
      playLoseSound: playLoseSound
    };
  })();

  // --- Modern 3D WebGL Motoru (Dış kütüphanesiz) ---
  const renderer3D = (function () {
    const gl =
      canvas.getContext("webgl", { antialias: true, alpha: true }) ||
      canvas.getContext("experimental-webgl", { antialias: true, alpha: true });

    if (!gl) {
      return null;
    }

    const vsSource = [
      "attribute vec3 aPosition;",
      "attribute vec3 aNormal;",
      "uniform mat4 uProjection;",
      "uniform mat4 uView;",
      "uniform mat4 uModel;",
      "varying vec3 vNormal;",
      "varying vec3 vWorldPos;",
      "void main() {",
      "  vec4 worldPos = uModel * vec4(aPosition, 1.0);",
      "  vWorldPos = worldPos.xyz;",
      "  vNormal = mat3(uModel) * aNormal;",
      "  gl_Position = uProjection * uView * worldPos;",
      "}"
    ].join("\n");

    const fsSource = [
      "precision mediump float;",
      "varying vec3 vNormal;",
      "varying vec3 vWorldPos;",
      "uniform vec3 uColor;",
      "uniform vec3 uEmissive;",
      "uniform vec3 uCameraPos;",
      "uniform float uShininess;",
      "uniform float uAlpha;",
      "uniform float uIsSand;",
      "uniform sampler2D uTrailTex;",
      "float hash21(vec2 p) {",
      "  p = fract(p * vec2(123.34, 456.21));",
      "  p += dot(p, p + 45.32);",
      "  return fract(p.x * p.y);",
      "}",
      "void main() {",
      "  vec3 N = normalize(vNormal);",
      "  vec3 baseColor = uColor;",
      "  vec3 extraEmissive = uEmissive;",
      "  float shine = uShininess;",
      "  if (uIsSand > 0.5) {",
      "    float ripple = sin(vWorldPos.x * 2.5 + vWorldPos.z * 1.9 + sin(vWorldPos.z * 0.35) * 1.6) * 0.5 + 0.5;",
      "    float grain = hash21(floor(vWorldPos.xz * 22.0));",
      "    float fineGrain = hash21(floor(vWorldPos.xz * 48.0));",
      "    float sparkle = step(0.988, fineGrain) * 0.22;",
      "    vec3 sandLight = vec3(0.89, 0.74, 0.46);",
      "    vec3 sandMid = vec3(0.79, 0.62, 0.36);",
      "    vec3 sandDark = vec3(0.67, 0.50, 0.28);",
      "    baseColor = mix(sandMid, sandLight, ripple * 0.65 + grain * 0.25);",
      "    baseColor = mix(baseColor, sandDark, (1.0 - ripple) * 0.22 + (1.0 - fineGrain) * 0.1);",
      "    baseColor += vec3(sparkle);",
      "    N = normalize(N + vec3((grain - 0.5) * 0.08, 0.0, (fineGrain - 0.5) * 0.08));",
      "    if (abs(vWorldPos.x) <= 20.0 && abs(vWorldPos.z) <= 20.0) {",
      "      vec2 uv = (vWorldPos.xz + 20.0) / 40.0;",
      "      float eps = 1.0 / 256.0;",
      "      float tC = texture2D(uTrailTex, uv).r;",
      "      float tL = texture2D(uTrailTex, clamp(uv - vec2(eps, 0.0), 0.0, 1.0)).r;",
      "      float tR = texture2D(uTrailTex, clamp(uv + vec2(eps, 0.0), 0.0, 1.0)).r;",
      "      float tU = texture2D(uTrailTex, clamp(uv - vec2(0.0, eps), 0.0, 1.0)).r;",
      "      float tD = texture2D(uTrailTex, clamp(uv + vec2(0.0, eps), 0.0, 1.0)).r;",
      "      float gx = (tR - tL) * 3.4;",
      "      float gz = (tD - tU) * 3.4;",
      "      N = normalize(N + vec3(-gx, 0.0, -gz));",
      "      float ridge = smoothstep(0.03, 0.28, tC) * (1.0 - smoothstep(0.32, 0.72, tC));",
      "      float groove = smoothstep(0.22, 0.85, tC);",
      "      baseColor = mix(baseColor, sandLight * 1.06, ridge * 0.5);",
      "      baseColor = mix(baseColor, vec3(0.49, 0.35, 0.18), groove * 0.62);",
      "      vec2 cellFract = abs(fract(vWorldPos.xz) - 0.5);",
      "      float cellMark = smoothstep(0.46, 0.5, max(cellFract.x, cellFract.y));",
      "      baseColor = mix(baseColor, sandDark * 0.92, cellMark * 0.12);",
      "    } else {",
      "      baseColor = mix(baseColor, vec3(0.64, 0.47, 0.27), 0.28);",
      "    }",
      "  }",
      "  vec3 L1 = normalize(vec3(0.55, 0.85, 0.45));",
      "  vec3 L2 = normalize(vec3(-0.6, 0.4, -0.5));",
      "  vec3 V = normalize(uCameraPos - vWorldPos);",
      "  float diff1 = max(dot(N, L1), 0.0);",
      "  float diff2 = max(dot(N, L2), 0.0) * 0.32;",
      "  vec3 H = normalize(L1 + V);",
      "  float spec = pow(max(dot(N, H), 0.0), shine) * (uIsSand > 0.5 ? 0.12 : 0.38);",
      "  vec3 ambient = baseColor * 0.42;",
      "  vec3 lit = ambient + baseColor * (diff1 * 0.72 + diff2) + vec3(spec) + extraEmissive;",
      "  gl_FragColor = vec4(lit, uAlpha);",
      "}"
    ].join("\n");

    function compileShader(type, src) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      return shader;
    }

    const program = gl.createProgram();
    gl.attachShader(program, compileShader(gl.VERTEX_SHADER, vsSource));
    gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, fsSource));
    gl.linkProgram(program);
    gl.useProgram(program);

    const loc = {
      aPosition: gl.getAttribLocation(program, "aPosition"),
      aNormal: gl.getAttribLocation(program, "aNormal"),
      uProjection: gl.getUniformLocation(program, "uProjection"),
      uView: gl.getUniformLocation(program, "uView"),
      uModel: gl.getUniformLocation(program, "uModel"),
      uColor: gl.getUniformLocation(program, "uColor"),
      uEmissive: gl.getUniformLocation(program, "uEmissive"),
      uCameraPos: gl.getUniformLocation(program, "uCameraPos"),
      uShininess: gl.getUniformLocation(program, "uShininess"),
      uAlpha: gl.getUniformLocation(program, "uAlpha"),
      uIsSand: gl.getUniformLocation(program, "uIsSand"),
      uTrailTex: gl.getUniformLocation(program, "uTrailTex")
    };

    function createCubeMesh() {
      const positions = new Float32Array([
        // Ön (+Z)
        -0.5, -0.5,  0.5,  0.5, -0.5,  0.5,  0.5,  0.5,  0.5, -0.5,  0.5,  0.5,
        // Arka (-Z)
         0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5,  0.5, -0.5,  0.5,  0.5, -0.5,
        // Üst (+Y)
        -0.5,  0.5,  0.5,  0.5,  0.5,  0.5,  0.5,  0.5, -0.5, -0.5,  0.5, -0.5,
        // Alt (-Y)
        -0.5, -0.5, -0.5,  0.5, -0.5, -0.5,  0.5, -0.5,  0.5, -0.5, -0.5,  0.5,
        // Sağ (+X)
         0.5, -0.5,  0.5,  0.5, -0.5, -0.5,  0.5,  0.5, -0.5,  0.5,  0.5,  0.5,
        // Sol (-X)
        -0.5, -0.5, -0.5, -0.5, -0.5,  0.5, -0.5,  0.5,  0.5, -0.5,  0.5, -0.5
      ]);

      const normals = new Float32Array([
         0,  0,  1,  0,  0,  1,  0,  0,  1,  0,  0,  1,
         0,  0, -1,  0,  0, -1,  0,  0, -1,  0,  0, -1,
         0,  1,  0,  0,  1,  0,  0,  1,  0,  0,  1,  0,
         0, -1,  0,  0, -1,  0,  0, -1,  0,  0, -1,  0,
         1,  0,  0,  1,  0,  0,  1,  0,  0,  1,  0,  0,
        -1,  0,  0, -1,  0,  0, -1,  0,  0, -1,  0,  0
      ]);

      const indices = new Uint16Array([
         0,  1,  2,  0,  2,  3,
         4,  5,  6,  4,  6,  7,
         8,  9, 10,  8, 10, 11,
        12, 13, 14, 12, 14, 15,
        16, 17, 18, 16, 18, 19,
        20, 21, 22, 20, 22, 23
      ]);

      return uploadMesh(positions, normals, indices);
    }

    function createOctahedronMesh() {
      const t = [0, 0.72, 0];
      const b = [0, -0.72, 0];
      const p1 = [0.55, 0, 0];
      const p2 = [0, 0, 0.55];
      const p3 = [-0.55, 0, 0];
      const p4 = [0, 0, -0.55];

      const faces = [
        [t, p2, p1], [t, p3, p2], [t, p4, p3], [t, p1, p4],
        [b, p1, p2], [b, p2, p3], [b, p3, p4], [b, p4, p1]
      ];

      const pos = [];
      const norm = [];
      const idx = [];

      faces.forEach(function (tri, fIndex) {
        const a = tri[0];
        const c = tri[1];
        const d = tri[2];
        const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2];
        const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;

        [a, c, d].forEach(function (v) {
          pos.push(v[0], v[1], v[2]);
          norm.push(nx, ny, nz);
        });
        const base = fIndex * 3;
        idx.push(base, base + 1, base + 2);
      });

      return uploadMesh(new Float32Array(pos), new Float32Array(norm), new Uint16Array(idx));
    }

    function uploadMesh(positions, normals, indices) {
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW);

      const idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

      return { posBuf: posBuf, normBuf: normBuf, idxBuf: idxBuf, count: indices.length };
    }

    function mat4Perspective(fovRad, aspect, near, far) {
      const f = 1.0 / Math.tan(fovRad / 2);
      const nf = 1 / (near - far);
      return new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) * nf, -1,
        0, 0, 2 * far * near * nf, 0
      ]);
    }

    function mat4LookAt(eye, center, up) {
      let zx = eye[0] - center[0];
      let zy = eye[1] - center[1];
      let zz = eye[2] - center[2];
      let len = Math.hypot(zx, zy, zz) || 1;
      zx /= len; zy /= len; zz /= len;

      let xx = up[1] * zz - up[2] * zy;
      let xy = up[2] * zx - up[0] * zz;
      let xz = up[0] * zy - up[1] * zx;
      len = Math.hypot(xx, xy, xz) || 1;
      xx /= len; xy /= len; xz /= len;

      const yx = zy * xz - zz * xy;
      const yy = zz * xx - zx * xz;
      const yz = zx * xy - zy * xx;

      return new Float32Array([
        xx, yx, zx, 0,
        xy, yy, zy, 0,
        xz, yz, zz, 0,
        -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
        -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
        -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
        1
      ]);
    }

    function mat4Model(tx, ty, tz, sx, sy, sz, rotY) {
      const c = rotY ? Math.cos(rotY) : 1;
      const s = rotY ? Math.sin(rotY) : 0;
      return new Float32Array([
        sx * c, 0, -sx * s, 0,
        0, sy, 0, 0,
        sz * s, 0, sz * c, 0,
        tx, ty, tz, 1
      ]);
    }

    function sandElevation(x, z) {
      const ax = Math.max(0, Math.abs(x) - 20.0);
      const az = Math.max(0, Math.abs(z) - 20.0);
      const edgeDist = Math.hypot(ax, az);
      const outerDune = edgeDist > 0 ? Math.min(2.2, Math.pow(edgeDist, 1.15) * 0.24) : 0;
      const ripples =
        Math.sin(x * 0.24 + z * 0.18) * 0.08 +
        Math.cos(z * 0.31 - x * 0.14) * 0.05;
      return ripples * (edgeDist > 0 ? 1.8 : 0.75) + outerDune;
    }

    function createDesertSandMesh(extent, subdiv) {
      const pos = [];
      const norm = [];
      const idx = [];
      const step = (extent * 2) / subdiv;
      const eps = 0.25;

      for (let iz = 0; iz <= subdiv; iz += 1) {
        const z = -extent + iz * step;
        for (let ix = 0; ix <= subdiv; ix += 1) {
          const x = -extent + ix * step;
          const y = sandElevation(x, z);
          const dx = (sandElevation(x + eps, z) - sandElevation(x - eps, z)) / (2 * eps);
          const dz = (sandElevation(x, z + eps) - sandElevation(x, z - eps)) / (2 * eps);
          let nx = -dx;
          let ny = 1.0;
          let nz = -dz;
          const nLen = Math.hypot(nx, ny, nz) || 1;
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;

          pos.push(x, y, z);
          norm.push(nx, ny, nz);
        }
      }

      const row = subdiv + 1;
      for (let iz = 0; iz < subdiv; iz += 1) {
        for (let ix = 0; ix < subdiv; ix += 1) {
          const a = iz * row + ix;
          const b = a + 1;
          const c = a + row;
          const d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }

      return uploadMesh(new Float32Array(pos), new Float32Array(norm), new Uint16Array(idx));
    }

    const TRAIL_RES = 256;
    const trailBytes = new Uint8Array(TRAIL_RES * TRAIL_RES * 4);
    const trailTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, trailTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TRAIL_RES, TRAIL_RES, 0, gl.RGBA, gl.UNSIGNED_BYTE, trailBytes);

    let trailDirty = false;
    let lastTrailFadeAt = Date.now();

    function clearSandTrail() {
      trailBytes.fill(0);
      trailDirty = true;
    }

    function stampSandPoint(gx, gz) {
      const cx = ((gx + 0.5) / GRID_SIZE) * TRAIL_RES;
      const cz = ((gz + 0.5) / GRID_SIZE) * TRAIL_RES;
      const radius = 4.3;
      const rInt = Math.ceil(radius);

      for (let dz = -rInt; dz <= rInt; dz += 1) {
        const py = Math.floor(cz + dz);
        if (py < 0 || py >= TRAIL_RES) {
          continue;
        }
        for (let dx = -rInt; dx <= rInt; dx += 1) {
          const px = Math.floor(cx + dx);
          if (px < 0 || px >= TRAIL_RES) {
            continue;
          }
          const dist = Math.hypot(px + 0.5 - cx, py + 0.5 - cz);
          if (dist <= radius) {
            const falloff = Math.cos((dist / radius) * (Math.PI * 0.5));
            const val = Math.min(255, Math.round(falloff * falloff * 255));
            const idx = (py * TRAIL_RES + px) * 4;
            if (val > trailBytes[idx]) {
              trailBytes[idx] = val;
              trailBytes[idx + 1] = val;
              trailBytes[idx + 2] = val;
              trailBytes[idx + 3] = 255;
            }
          }
        }
      }
      trailDirty = true;
    }

    function stampSandTrail(fromX, fromZ, toX, toZ) {
      const steps = 6;
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        stampSandPoint(fromX + (toX - fromX) * t, fromZ + (toZ - fromZ) * t);
      }
    }

    function fadeSandTrail(now) {
      if (now - lastTrailFadeAt < 220) {
        return;
      }
      lastTrailFadeAt = now;
      let changed = false;
      for (let i = 0; i < trailBytes.length; i += 4) {
        if (trailBytes[i] > 0) {
          const next = Math.max(0, trailBytes[i] - 1);
          trailBytes[i] = next;
          trailBytes[i + 1] = next;
          trailBytes[i + 2] = next;
          changed = true;
        }
      }
      if (changed) {
        trailDirty = true;
      }
    }

    const cubeMesh = createCubeMesh();
    const gemMesh = createOctahedronMesh();
    const desertSandMesh = createDesertSandMesh(34, 112);

    const desertProps = [
      { type: "rock", x: -23.0, z: -16.5, s: [1.6, 0.9, 1.3], r: 0.4 },
      { type: "rock", x: 23.2, z: -13.0, s: [1.9, 1.1, 1.4], r: 1.1 },
      { type: "rock", x: -22.8, z: 12.0, s: [1.5, 0.8, 1.7], r: 0.7 },
      { type: "rock", x: 22.9, z: 14.5, s: [1.7, 1.0, 1.2], r: 2.0 },
      { type: "cactus", x: -22.4, z: -5.5, h: 2.2 },
      { type: "cactus", x: 22.5, z: 3.5, h: 2.5 },
      { type: "cactus", x: -12.0, z: -22.5, h: 2.0 },
      { type: "cactus", x: 14.5, z: -22.6, h: 2.4 }
    ];

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayW = canvas.width;
    const displayH = canvas.height;
    canvas.width = displayW * dpr;
    canvas.height = displayH * dpr;

    const cameraPos = [0, 38.5, 31.5];
    const targetPos = [0, 0, 1.4];
    const projection = mat4Perspective((43 * Math.PI) / 180, displayW / displayH, 0.5, 160);
    const view = mat4LookAt(cameraPos, targetPos, [0, 1, 0]);

    let sparks3D = [];
    let shakePower = 0;

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    function bindMeshBuffers(mesh) {
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuf);
      gl.vertexAttribPointer(loc.aPosition, 3, gl.FLOAT, false, 0, 0);
      gl.enableVertexAttribArray(loc.aPosition);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normBuf);
      gl.vertexAttribPointer(loc.aNormal, 3, gl.FLOAT, false, 0, 0);
      gl.enableVertexAttribArray(loc.aNormal);
    }

    function drawMesh(mesh, model, color, emissive, shininess, alpha, isSand) {
      bindMeshBuffers(mesh);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idxBuf);

      gl.uniformMatrix4fv(loc.uModel, false, model);
      gl.uniform3fv(loc.uColor, color);
      gl.uniform3fv(loc.uEmissive, emissive);
      gl.uniform1f(loc.uShininess, shininess);
      gl.uniform1f(loc.uAlpha, alpha);
      gl.uniform1f(loc.uIsSand, isSand ? 1.0 : 0.0);

      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    }

    function gridToWorld(gx, gz) {
      const half = GRID_SIZE / 2;
      return {
        x: gx - half + 0.5,
        z: gz - half + 0.5
      };
    }

    function spawnSandStepParticles(gx, gz) {
      const pos = gridToWorld(gx, gz);
      for (let i = 0; i < 2; i += 1) {
        sparks3D.push({
          x: pos.x + (Math.random() - 0.5) * 0.45,
          y: 0.1,
          z: pos.z + (Math.random() - 0.5) * 0.45,
          vx: (Math.random() - 0.5) * 0.045,
          vy: 0.04 + Math.random() * 0.045,
          vz: (Math.random() - 0.5) * 0.045,
          life: 0,
          maxLife: 14 + Math.floor(Math.random() * 8),
          size: 0.14,
          color: [0.88, 0.75, 0.5]
        });
      }
    }

    function spawnEatSparks(gx, gz) {
      const pos = gridToWorld(gx, gz);
      for (let i = 0; i < 14; i += 1) {
        const angle = (Math.PI * 2 * i) / 14 + Math.random() * 0.3;
        const speed = 0.08 + Math.random() * 0.14;
        sparks3D.push({
          x: pos.x,
          y: 0.65,
          z: pos.z,
          vx: Math.cos(angle) * speed,
          vy: 0.12 + Math.random() * 0.12,
          vz: Math.sin(angle) * speed,
          life: 0,
          maxLife: 24 + Math.floor(Math.random() * 10),
          size: 0.22,
          color: i % 2 === 0 ? [1.0, 0.65, 0.15] : [0.3, 0.95, 0.7]
        });
      }
    }

    function triggerShake() {
      shakePower = 0.55;
    }

    function render(timeMs) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.02, 0.05, 0.07, 0.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      let activeView = view;
      if (shakePower > 0.01) {
        const sx = (Math.random() - 0.5) * shakePower;
        const sz = (Math.random() - 0.5) * shakePower;
        activeView = mat4LookAt([cameraPos[0] + sx, cameraPos[1], cameraPos[2] + sz], targetPos, [0, 1, 0]);
        shakePower *= 0.86;
      }

      gl.uniformMatrix4fv(loc.uProjection, false, projection);
      gl.uniformMatrix4fv(loc.uView, false, activeView);
      gl.uniform3fv(loc.uCameraPos, cameraPos);

      const now = Date.now();
      fadeSandTrail(now);
      if (trailDirty) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, trailTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TRAIL_RES, TRAIL_RES, gl.RGBA, gl.UNSIGNED_BYTE, trailBytes);
        trailDirty = false;
      }
      gl.uniform1i(loc.uTrailTex, 0);

      // Sürekli Çöl Kumu Zemini ve Kum Tepeleri (İz Dokusu Shader ile)
      drawMesh(
        desertSandMesh,
        mat4Model(0, 0, 0, 1, 1, 1, 0),
        [0.8, 0.64, 0.38],
        [0.02, 0.015, 0.005],
        6,
        1.0,
        true
      );

      // Çöl Sınır İşaretleri (Düşük kumtaşı sınır çıkıntıları)
      const rimColor = [0.56, 0.39, 0.22];
      const rimEmissive = [0.03, 0.015, 0.005];
      const wallOffset = GRID_SIZE / 2 + 0.3;
      drawMesh(cubeMesh, mat4Model(0, 0.22, -wallOffset, GRID_SIZE + 0.8, 0.46, 0.48, 0), rimColor, rimEmissive, 12, 1.0);
      drawMesh(cubeMesh, mat4Model(0, 0.22, wallOffset, GRID_SIZE + 0.8, 0.46, 0.48, 0), rimColor, rimEmissive, 12, 1.0);
      drawMesh(cubeMesh, mat4Model(-wallOffset, 0.22, 0, 0.48, 0.46, GRID_SIZE, 0), rimColor, rimEmissive, 12, 1.0);
      drawMesh(cubeMesh, mat4Model(wallOffset, 0.22, 0, 0.48, 0.46, GRID_SIZE, 0), rimColor, rimEmissive, 12, 1.0);

      // Çöl Kayaları ve Kaktüsler (Oyun alanı dışındaki kum tepelerinde)
      for (let p = 0; p < desertProps.length; p += 1) {
        const prop = desertProps[p];
        const baseY = sandElevation(prop.x, prop.z);
        if (prop.type === "rock") {
          drawMesh(
            cubeMesh,
            mat4Model(prop.x, baseY + prop.s[1] * 0.35, prop.z, prop.s[0], prop.s[1], prop.s[2], prop.r),
            [0.54, 0.38, 0.24],
            [0.02, 0.01, 0.005],
            10,
            1.0
          );
        } else {
          drawMesh(
            cubeMesh,
            mat4Model(prop.x, baseY + prop.h * 0.45, prop.z, 0.46, prop.h, 0.46, 0.2),
            [0.16, 0.48, 0.24],
            [0.01, 0.04, 0.01],
            16,
            1.0
          );
          drawMesh(
            cubeMesh,
            mat4Model(prop.x + 0.42, baseY + prop.h * 0.58, prop.z, 0.42, 0.26, 0.26, 0.2),
            [0.16, 0.48, 0.24],
            [0.01, 0.04, 0.01],
            16,
            1.0
          );
          drawMesh(
            cubeMesh,
            mat4Model(prop.x + 0.58, baseY + prop.h * 0.72, prop.z, 0.26, 0.55, 0.26, 0.2),
            [0.16, 0.48, 0.24],
            [0.01, 0.04, 0.01],
            16,
            1.0
          );
        }
      }

      // Oyun İçi Dinamik Satır/Sütun Kayalık Duvarları (4 sn sonra kumun içine batar)
      for (let w = 0; w < dynamicWalls.length; w += 1) {
        const wall = dynamicWalls[w];
        const elapsed = now - wall.createdAt;
        if (elapsed >= WALL_LIFETIME_MS) {
          continue;
        }
        const wPos = gridToWorld(wall.x, wall.z);
        const groundY = sandElevation(wPos.x, wPos.z);
        const rise = Math.min(1, elapsed / 260);
        const remaining = WALL_LIFETIME_MS - elapsed;
        const sink = remaining < 400 ? Math.max(0.05, remaining / 400) : 1;
        const h = 0.98 * (0.2 + 0.8 * rise) * sink;

        drawMesh(
          cubeMesh,
          mat4Model(wPos.x + 0.06, groundY + 0.015, wPos.z + 0.06, 0.92, 0.01, 0.92, 0),
          [0.24, 0.16, 0.08],
          [0, 0, 0],
          4,
          0.42 * sink
        );
        drawMesh(
          cubeMesh,
          mat4Model(wPos.x, groundY + h / 2 - 0.04, wPos.z, 0.88, h, 0.88, 0),
          [0.64, 0.27, 0.18],
          [0.12, 0.04, 0.02],
          24,
          1.0
        );
        drawMesh(
          cubeMesh,
          mat4Model(wPos.x, groundY + h, wPos.z, 0.62, 0.08, 0.62, 0),
          [0.96, 0.48, 0.22],
          [0.22, 0.08, 0.02],
          48,
          1.0
        );
      }

      // Yem (Dönen 3B Kristal, Işıltılı Hücre İşareti ve Gölge)
      const foodPos = gridToWorld(food.x, food.y);
      const foodGroundY = sandElevation(foodPos.x, foodPos.z);
      const pulse = 0.85 + Math.sin(timeMs * 0.006) * 0.12;
      const bob = Math.sin(timeMs * 0.005) * 0.16;
      const rot = timeMs * 0.0028;

      drawMesh(
        cubeMesh,
        mat4Model(foodPos.x, foodGroundY + 0.025, foodPos.z, pulse, 0.03, pulse, 0),
        [0.98, 0.42, 0.15],
        [0.35, 0.12, 0.02],
        12,
        0.55
      );
      drawMesh(
        gemMesh,
        mat4Model(foodPos.x, foodGroundY + 0.68 + bob, foodPos.z, 0.68, 0.68, 0.68, rot),
        [0.98, 0.35, 0.14],
        [0.28, 0.08, 0.02],
        72,
        1.0
      );

      // Yılan Segmentleri (Kumun Üzerinden Süzülen Renk Geçişli 3B Bloklar + Gölge + Gözler)
      const len = snake.length;
      for (let i = len - 1; i >= 0; i -= 1) {
        const seg = snake[i];
        const pos = gridToWorld(seg.x, seg.y);
        const groundY = sandElevation(pos.x, pos.z);
        const isHead = i === 0;
        const t = len > 1 ? i / (len - 1) : 0;
        const taper = isHead ? 1 : Math.max(0.74, 1 - t * 0.2);
        const size = (isHead ? 0.9 : 0.82) * taper;
        const height = (isHead ? 0.78 : 0.62) * (isHead ? 1 : Math.max(0.78, 1 - t * 0.15));

        const r = isHead ? 0.14 : 0.08 + t * 0.12;
        const g = isHead ? 0.76 : 0.58 - t * 0.18;
        const b = isHead ? 0.46 : 0.32 + t * 0.08;

        drawMesh(
          cubeMesh,
          mat4Model(pos.x + 0.06, groundY + 0.015, pos.z + 0.06, size * 0.98, 0.01, size * 0.98, 0),
          [0.22, 0.14, 0.06],
          [0, 0, 0],
          4,
          0.42
        );

        drawMesh(
          cubeMesh,
          mat4Model(pos.x, groundY + height / 2 - 0.06, pos.z, size, height, size, 0),
          [r, g, b],
          isHead ? [0.03, 0.12, 0.07] : [0.01, 0.04, 0.02],
          52,
          1.0
        );

        if (isHead) {
          const forward = 0.24;
          const side = 0.22;
          const e1x = pos.x + direction.x * forward - direction.y * side;
          const e1z = pos.z + direction.y * forward + direction.x * side;
          const e2x = pos.x + direction.x * forward + direction.y * side;
          const e2z = pos.z + direction.y * forward - direction.x * side;

          drawMesh(cubeMesh, mat4Model(e1x, groundY + height, e1z, 0.18, 0.16, 0.18, 0), [0.04, 0.1, 0.06], [0, 0, 0], 16, 1.0);
          drawMesh(cubeMesh, mat4Model(e2x, groundY + height, e2z, 0.18, 0.16, 0.18, 0), [0.04, 0.1, 0.06], [0, 0, 0], 16, 1.0);
        }
      }

      // 3B Yem ve Kum Parçacıkları
      sparks3D = sparks3D.filter(function (sp) {
        sp.life += 1;
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.z += sp.vz;
        sp.vy -= 0.01;
        const alpha = Math.max(0, 1 - sp.life / sp.maxLife);
        const pSize = sp.size || 0.22;
        drawMesh(
          cubeMesh,
          mat4Model(sp.x, Math.max(0.08, sp.y), sp.z, pSize, pSize, pSize, sp.life * 0.2),
          sp.color,
          [sp.color[0] * 0.3, sp.color[1] * 0.3, sp.color[2] * 0.3],
          24,
          alpha
        );
        return sp.life < sp.maxLife;
      });
    }

    return {
      render: render,
      spawnEatSparks: spawnEatSparks,
      spawnSandStepParticles: spawnSandStepParticles,
      stampSandTrail: stampSandTrail,
      clearSandTrail: clearSandTrail,
      triggerShake: triggerShake
    };
  })();

  let snake = [];
  let dynamicWalls = [];
  let currentWallIntervalMs = WALL_INTERVAL_NORMAL_MS;
  let direction = { x: 1, y: 0 };
  let directionQueue = [];
  let food = { x: 30, y: 20 };
  let score = 0;
  let highScore = loadHighScore();
  let recordToBeat = highScore;
  let recordCelebrated = false;
  let status = "ready"; // "ready" | "playing" | "gameover"
  let tickTimer = null;
  let wallTimer = null;
  let halayTimer = null;
  let recordToastTimer = null;
  let confettiParticles = [];
  let confettiFrameId = null;

  function loadHighScore() {
    try {
      const saved = window.localStorage.getItem(HIGH_SCORE_KEY);
      const parsed = saved ? parseInt(saved, 10) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch (_err) {
      return 0;
    }
  }

  function saveHighScore(value) {
    try {
      window.localStorage.setItem(HIGH_SCORE_KEY, String(value));
    } catch (_err) {
      // file:// veya gizli modda localStorage kapalıysa sessizce yoksay
    }
  }

  function resetGameState() {
    snake = [
      { x: 20, y: 20 },
      { x: 19, y: 20 },
      { x: 18, y: 20 }
    ];
    dynamicWalls = [];
    currentWallIntervalMs = WALL_INTERVAL_NORMAL_MS;
    direction = { x: 1, y: 0 };
    directionQueue = [];
    score = 0;
    recordToBeat = highScore;
    recordCelebrated = false;
    hideRecordToast();
    updateScoreUI();
    placeFood();
    hideHalay();
    if (renderer3D) {
      renderer3D.clearSandTrail();
      renderer3D.stampSandTrail(18, 20, 20, 20);
    }
  }

  function pruneExpiredState(now) {
    dynamicWalls = dynamicWalls.filter(function (w) {
      return now - w.createdAt < WALL_LIFETIME_MS;
    });
  }

  function isWallAt(x, z) {
    return dynamicWalls.some(function (w) {
      return w.x === x && w.z === z;
    });
  }

  function spawnDynamicWall() {
    if (status !== "playing") {
      return;
    }

    const head = snake[0];
    const isRow = Math.random() < 0.5;
    const length = 4 + Math.floor(Math.random() * 4); // 4-7 blokluk duvar
    const now = Date.now();
    pruneExpiredState(now);

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const fixedCoord = 2 + Math.floor(Math.random() * (GRID_SIZE - 4));
      const startCoord = 2 + Math.floor(Math.random() * (GRID_SIZE - length - 4));
      const candidate = [];
      let valid = true;

      for (let i = 0; i < length; i += 1) {
        const cx = isRow ? startCoord + i : fixedCoord;
        const cz = isRow ? fixedCoord : startCoord + i;

        const onSnake = snake.some(function (seg) {
          return seg.x === cx && seg.y === cz;
        });
        const nearHead = Math.abs(cx - head.x) <= 4 && Math.abs(cz - head.y) <= 4;
        const onFood = food.x === cx && food.y === cz;

        if (onSnake || nearHead || onFood || isWallAt(cx, cz)) {
          valid = false;
          break;
        }
        candidate.push({ x: cx, z: cz, createdAt: now });
      }

      if (valid) {
        dynamicWalls = dynamicWalls.concat(candidate);
        if (dynamicWalls.length > MAX_DYNAMIC_WALL_CELLS) {
          dynamicWalls = dynamicWalls.slice(dynamicWalls.length - MAX_DYNAMIC_WALL_CELLS);
        }
        break;
      }
    }
  }

  function updateScoreUI() {
    scoreEl.textContent = String(score);
    highScoreEl.textContent = String(highScore);
  }

  function placeFood() {
    const emptyCells = [];
    for (let y = 0; y < GRID_SIZE; y += 1) {
      for (let x = 0; x < GRID_SIZE; x += 1) {
        const occupied = snake.some(function (seg) {
          return seg.x === x && seg.y === y;
        });
        if (!occupied && !isWallAt(x, y)) {
          emptyCells.push({ x: x, y: y });
        }
      }
    }
    if (emptyCells.length === 0) {
      return;
    }
    const randomIndex = Math.floor(Math.random() * emptyCells.length);
    food = emptyCells[randomIndex];
  }

  function triggerHalay() {
    halayStageEl.classList.add("active");
    if (halayTimer !== null) {
      window.clearTimeout(halayTimer);
    }
    halayTimer = window.setTimeout(function () {
      halayStageEl.classList.remove("active");
      halayTimer = null;
    }, HALAY_DURATION_MS);
  }

  function hideHalay() {
    if (halayTimer !== null) {
      window.clearTimeout(halayTimer);
      halayTimer = null;
    }
    halayStageEl.classList.remove("active");
  }

  function hideRecordToast() {
    if (recordToastTimer !== null) {
      window.clearTimeout(recordToastTimer);
      recordToastTimer = null;
    }
    recordToastEl.classList.add("hidden");
  }

  function triggerRecordCelebration() {
    recordToastEl.classList.remove("hidden");
    if (recordToastTimer !== null) {
      window.clearTimeout(recordToastTimer);
    }
    recordToastTimer = window.setTimeout(function () {
      recordToastEl.classList.add("hidden");
      recordToastTimer = null;
    }, 2400);

    launchConfetti();
  }

  function launchConfetti() {
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;

    const colors = ["#fbbf24", "#34d399", "#fb7185", "#38bdf8", "#a78bfa", "#f97316"];
    const originX = confettiCanvas.width / 2;
    const originY = confettiCanvas.height * 0.35;

    for (let i = 0; i < 95; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 8;
      confettiParticles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4,
        size: 6 + Math.random() * 6,
        color: colors[i % colors.length],
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.25,
        life: 0,
        maxLife: 110 + Math.random() * 40
      });
    }

    if (confettiFrameId === null) {
      confettiFrameId = window.requestAnimationFrame(animateConfetti);
    }
  }

  function animateConfetti() {
    confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);

    confettiParticles = confettiParticles.filter(function (p) {
      p.life += 1;
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22;
      p.vx *= 0.985;
      p.rotation += p.rotationSpeed;

      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      confettiCtx.save();
      confettiCtx.globalAlpha = alpha;
      confettiCtx.translate(p.x, p.y);
      confettiCtx.rotate(p.rotation);
      confettiCtx.fillStyle = p.color;
      confettiCtx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      confettiCtx.restore();

      return p.life < p.maxLife && p.y < confettiCanvas.height + 20;
    });

    if (confettiParticles.length > 0) {
      confettiFrameId = window.requestAnimationFrame(animateConfetti);
    } else {
      confettiFrameId = null;
      confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    }
  }

  function startPlaying(initialDir) {
    if (initialDir) {
      direction = initialDir;
      directionQueue = [];
    }
    status = "playing";
    overlayEl.classList.add("hidden");
    calmMusic.start();

    if (tickTimer !== null) {
      window.clearInterval(tickTimer);
    }
    tickTimer = window.setInterval(step, TICK_MS);

    if (wallTimer !== null) {
      window.clearInterval(wallTimer);
    }
    currentWallIntervalMs = score > 50 ? WALL_INTERVAL_FAST_MS : WALL_INTERVAL_NORMAL_MS;
    wallTimer = window.setInterval(spawnDynamicWall, currentWallIntervalMs);
  }

  function endGame() {
    status = "gameover";
    if (tickTimer !== null) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
    if (wallTimer !== null) {
      window.clearInterval(wallTimer);
      wallTimer = null;
    }
    if (renderer3D) {
      renderer3D.triggerShake();
    }
    calmMusic.stop();
    calmMusic.playLoseSound();

    overlayTitleEl.textContent = "Ah ulan be canın sağ olsun";
    overlayScoreEl.textContent = "Toplam Puan: " + score;
    overlayScoreEl.classList.remove("hidden");
    overlayHintEl.textContent = "Yeniden başlamak için Boşluk tuşuna basın.";
    overlayEl.classList.remove("hidden");
  }

  function restartGame() {
    resetGameState();
    startPlaying({ x: 1, y: 0 });
  }

  function step() {
    if (status !== "playing") {
      return;
    }

    const now = Date.now();
    pruneExpiredState(now);

    if (directionQueue.length > 0) {
      direction = directionQueue.shift();
    }

    const head = snake[0];
    const nextHead = {
      x: head.x + direction.x,
      y: head.y + direction.y
    };

    if (
      nextHead.x < 0 ||
      nextHead.x >= GRID_SIZE ||
      nextHead.y < 0 ||
      nextHead.y >= GRID_SIZE ||
      isWallAt(nextHead.x, nextHead.y)
    ) {
      endGame();
      return;
    }

    const ateFood = nextHead.x === food.x && nextHead.y === food.y;
    const bodyToCheck = ateFood ? snake : snake.slice(0, snake.length - 1);
    const hitSelf = bodyToCheck.some(function (seg) {
      return seg.x === nextHead.x && seg.y === nextHead.y;
    });

    if (hitSelf) {
      endGame();
      return;
    }

    snake.unshift(nextHead);

    if (renderer3D) {
      renderer3D.stampSandTrail(head.x, head.y, nextHead.x, nextHead.y);
      renderer3D.spawnSandStepParticles(nextHead.x, nextHead.y);
    }

    if (ateFood) {
      if (renderer3D) {
        renderer3D.spawnEatSparks(nextHead.x, nextHead.y);
      }
      score += 10;
      if (score > highScore) {
        highScore = score;
        saveHighScore(highScore);
      }
      if (!recordCelebrated && recordToBeat > 0 && score >= recordToBeat) {
        recordCelebrated = true;
        triggerRecordCelebration();
      }
      if (score > 50 && currentWallIntervalMs !== WALL_INTERVAL_FAST_MS) {
        currentWallIntervalMs = WALL_INTERVAL_FAST_MS;
        if (wallTimer !== null) {
          window.clearInterval(wallTimer);
        }
        wallTimer = window.setInterval(spawnDynamicWall, WALL_INTERVAL_FAST_MS);
      }
      updateScoreUI();
      placeFood();
      triggerHalay();
    } else {
      snake.pop();
    }
  }

  function renderLoop(timeMs) {
    if (renderer3D) {
      renderer3D.render(timeMs);
    }
    window.requestAnimationFrame(renderLoop);
  }

  function isOpposite(dirA, dirB) {
    return dirA.x === -dirB.x && dirA.y === -dirB.y;
  }

  function handleDirectionInput(newDir) {
    if (status === "ready") {
      const startDir = isOpposite(newDir, direction) ? direction : newDir;
      startPlaying(startDir);
      return;
    }

    if (status !== "playing") {
      return;
    }

    const lastScheduledDir =
      directionQueue.length > 0
        ? directionQueue[directionQueue.length - 1]
        : direction;

    if (
      isOpposite(newDir, lastScheduledDir) ||
      (newDir.x === lastScheduledDir.x && newDir.y === lastScheduledDir.y)
    ) {
      return;
    }

    if (directionQueue.length < 2) {
      directionQueue.push(newDir);
    }
  }

  document.addEventListener("keydown", function (event) {
    if (
      event.key === "ArrowUp" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.code === "Space" ||
      event.key === " "
    ) {
      event.preventDefault();
    }

    switch (event.key) {
      case "ArrowUp":
        handleDirectionInput({ x: 0, y: -1 });
        break;
      case "ArrowDown":
        handleDirectionInput({ x: 0, y: 1 });
        break;
      case "ArrowLeft":
        handleDirectionInput({ x: -1, y: 0 });
        break;
      case "ArrowRight":
        handleDirectionInput({ x: 1, y: 0 });
        break;
      default:
        if (event.code === "Space" || event.key === " ") {
          if (status === "ready" || status === "gameover") {
            restartGame();
          }
        }
        break;
    }
  });

  musicToggleBtn.addEventListener("click", function () {
    const muted = calmMusic.toggleMute();
    musicToggleBtn.textContent = muted ? "Müzik: Kapalı" : "Müzik: Açık";
    musicToggleBtn.classList.toggle("muted", muted);
    musicToggleBtn.setAttribute("aria-pressed", String(muted));
    musicToggleBtn.blur();
  });

  resetGameState();
  window.requestAnimationFrame(renderLoop);
})();
