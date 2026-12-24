(() => {
  "use strict";

  // Logical reference resolution (16:9 single-screen playfield)
  const LOGICAL_WIDTH = 1280;
  const LOGICAL_HEIGHT = 720;
  const MAX_DT = 0.05; // Clamp frame delta to keep simulation stable

  const GameState = Object.freeze({
    TITLE: "TITLE",
    PLAYING: "PLAYING",
    PAUSED: "PAUSED",
    WIN: "WIN",
    GAME_OVER: "GAME_OVER",
  });

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const state = {
    mode: GameState.TITLE,
    elapsed: 0,
    runTime: 0,
    lastTimestamp: 0,
    rafId: null,
    dpr: 1,
    displayWidth: LOGICAL_WIDTH,
    displayHeight: LOGICAL_HEIGHT,
    pointer: { x: LOGICAL_WIDTH * 0.5, y: LOGICAL_HEIGHT * 0.5, inside: false },
    level: 1,
    movesMax: 24,
    movesLeft: 24,
    failReason: "",
    motes: [],
    tubes: [],
  };

  // --- Lightweight Web Audio Feedback ---
  let audioCtx = null;
  function playSound(type) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === "valve") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (type === "trayDone") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.1);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now);
        osc.stop(now + 0.36);
      } else if (type === "refund") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(784, now);
        osc.frequency.setValueAtTime(1046.5, now + 0.09);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.3);
      } else if (type === "win") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.setValueAtTime(554.37, now + 0.12);
        osc.frequency.setValueAtTime(659.25, now + 0.24);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
        osc.start(now);
        osc.stop(now + 0.62);
      } else if (type === "lose") {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(180, now);
        osc.frequency.exponentialRampToValueAtTime(62, now + 0.45);
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        osc.start(now);
        osc.stop(now + 0.5);
      }
    } catch {
      // Ignore audio errors if blocked by browser autoplay policy
    }
  }

  // --- Initialization ---

  function initLabProps() {
    // Background vacuum tubes flanking the central autoclave chamber
    state.tubes = [
      { x: 170, y: 245, w: 54, h: 165, phase: 0.2, hue: "amber" },
      { x: 265, y: 275, w: 46, h: 135, phase: 1.7, hue: "amber" },
      { x: 969, y: 275, w: 46, h: 135, phase: 2.9, hue: "amber" },
      { x: 1056, y: 245, w: 54, h: 165, phase: 4.1, hue: "amber" },
    ];

    // Floating warm thermal dust motes inside the laboratory air
    state.motes = Array.from({ length: 42 }, (_, i) => ({
      x: Math.random() * LOGICAL_WIDTH,
      y: Math.random() * LOGICAL_HEIGHT,
      r: 0.8 + (i % 4) * 0.55,
      speedY: 8 + Math.random() * 18,
      driftX: (Math.random() - 0.5) * 14,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.14 + Math.random() * 0.34,
    }));

    // Sealed sterilization trays placed inside each autoclave chamber
    state.trays = [
      {
        id: "tray-left",
        nodeId: "left",
        label: "T-01",
        targetMin: 0.3,
        targetMax: 0.65,
        targetExact: 0.48,
        refundMoves: 2,
        refunded: false,
        requiredTime: 10,
        progress: 0,
        completed: false,
      },
      {
        id: "tray-center",
        nodeId: "center",
        label: "T-CORE",
        targetMin: 0.45,
        targetMax: 0.78,
        targetExact: 0.62,
        refundMoves: 3,
        refunded: false,
        requiredTime: 14,
        progress: 0,
        completed: false,
      },
      {
        id: "tray-right",
        nodeId: "right",
        label: "T-02",
        targetMin: 0.25,
        targetMax: 0.6,
        targetExact: 0.42,
        refundMoves: 2,
        refunded: false,
        requiredTime: 10,
        progress: 0,
        completed: false,
      },
    ];
    state.refundNotices = [];
    state.completionBursts = [];

    // Overheating glass anodes linked to each autoclave node
    state.anodes = [
      { id: "left", x: 356, y: 318, temp: 0.22, rate: 0.018, phase: 0.4, status: "normal" },
      { id: "center", x: 640, y: 172, temp: 0.28, rate: 0.022, phase: 1.9, status: "normal" },
      { id: "right", x: 924, y: 318, temp: 0.2, rate: 0.017, phase: 3.4, status: "normal" },
    ];
  }

  function loadLevel(levelNum) {
    state.level = levelNum;
    state.runTime = 0;
    state.failReason = "";
    state.ventBursts = [];
    state.completionBursts = [];
    state.refundNotices = [];

    if (levelNum === 2) {
      // Level 2: Advanced 4-node interconnected array with tighter move budget
      state.movesMax = 16;
      state.movesLeft = 16;
      state.nodes = [
        { id: "n1", label: "B-01", x: 290, y: 535, w: 112, h: 210, heat: 0.46, pressure: 0.48, safeMin: 0.34, safeMax: 0.62, heatRate: 0.038, valveOpen: 0.2, valveAngle: 0.3 * Math.PI, valveSpin: 0, valveOffsetY: -62 },
        { id: "n2", label: "CORE-A", x: 520, y: 535, w: 148, h: 280, heat: 0.58, pressure: 0.62, safeMin: 0.48, safeMax: 0.72, heatRate: 0.048, valveOpen: 0.15, valveAngle: 0.22 * Math.PI, valveSpin: 0, valveOffsetY: -68 },
        { id: "n3", label: "CORE-B", x: 760, y: 535, w: 148, h: 280, heat: 0.54, pressure: 0.56, safeMin: 0.42, safeMax: 0.68, heatRate: 0.046, valveOpen: 0.2, valveAngle: 0.3 * Math.PI, valveSpin: 0, valveOffsetY: -68 },
        { id: "n4", label: "B-02", x: 990, y: 535, w: 112, h: 210, heat: 0.44, pressure: 0.44, safeMin: 0.30, safeMax: 0.58, heatRate: 0.036, valveOpen: 0.25, valveAngle: 0.38 * Math.PI, valveSpin: 0, valveOffsetY: -62 },
      ];
      state.trays = [
        { id: "t1", nodeId: "n1", label: "T-01", targetMin: 0.34, targetMax: 0.62, targetExact: 0.48, refundMoves: 2, refunded: false, requiredTime: 10, progress: 0, completed: false },
        { id: "t2", nodeId: "n2", label: "T-A", targetMin: 0.48, targetMax: 0.72, targetExact: 0.60, refundMoves: 2, refunded: false, requiredTime: 12, progress: 0, completed: false },
        { id: "t3", nodeId: "n3", label: "T-B", targetMin: 0.42, targetMax: 0.68, targetExact: 0.55, refundMoves: 2, refunded: false, requiredTime: 12, progress: 0, completed: false },
        { id: "t4", nodeId: "n4", label: "T-02", targetMin: 0.30, targetMax: 0.58, targetExact: 0.44, refundMoves: 2, refunded: false, requiredTime: 10, progress: 0, completed: false },
      ];
      state.anodes = [
        { id: "n1", x: 290, y: 268, temp: 0.32, rate: 0.024, phase: 0.2, status: "normal" },
        { id: "n2", x: 520, y: 196, temp: 0.38, rate: 0.028, phase: 1.5, status: "normal" },
        { id: "n3", x: 760, y: 196, temp: 0.36, rate: 0.027, phase: 2.8, status: "normal" },
        { id: "n4", x: 990, y: 268, temp: 0.30, rate: 0.023, phase: 4.1, status: "normal" },
      ];
    } else {
      state.movesMax = 24;
      state.movesLeft = 24;
      initLabProps();
    }
  }

  // --- Responsive High-DPI Canvas Scaling ---

  function resizeCanvas() {
    const padding = 36;
    const availW = Math.max(320, window.innerWidth - padding);
    const availH = Math.max(180, window.innerHeight - padding);
    const scale = Math.min(availW / LOGICAL_WIDTH, availH / LOGICAL_HEIGHT);

    state.displayWidth = Math.floor(LOGICAL_WIDTH * scale);
    state.displayHeight = Math.floor(LOGICAL_HEIGHT * scale);
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.style.width = `${state.displayWidth}px`;
    canvas.style.height = `${state.displayHeight}px`;
    canvas.width = Math.round(state.displayWidth * state.dpr);
    canvas.height = Math.round(state.displayHeight * state.dpr);
  }

  function screenToLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
    const y = ((clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
    return {
      x: Math.max(0, Math.min(LOGICAL_WIDTH, x)),
      y: Math.max(0, Math.min(LOGICAL_HEIGHT, y)),
    };
  }

  // --- State Management ---

  function setGameState(nextMode) {
    if (state.mode === nextMode) return;
    state.mode = nextMode;

    if (nextMode === GameState.WIN) {
      playSound("win");
    } else if (nextMode === GameState.GAME_OVER) {
      playSound("lose");
    }
  }

  function startNewRun(levelNum = state.level) {
    loadLevel(levelNum);
    setGameState(GameState.PLAYING);
  }

  function togglePause() {
    if (state.mode === GameState.PLAYING) {
      setGameState(GameState.PAUSED);
    } else if (state.mode === GameState.PAUSED) {
      setGameState(GameState.PLAYING);
    }
  }

  // --- Input Handling ---

  function onKeyDown(e) {
    const key = e.key.toLowerCase();

    if (key === "enter" || key === " ") {
      if (state.mode === GameState.TITLE) {
        e.preventDefault();
        startNewRun(1);
      } else if (state.mode === GameState.GAME_OVER) {
        e.preventDefault();
        startNewRun(state.level);
      } else if (state.mode === GameState.WIN) {
        e.preventDefault();
        const nextLevel = state.level === 1 ? 2 : 1;
        startNewRun(nextLevel);
      } else if (state.mode === GameState.PAUSED) {
        e.preventDefault();
        setGameState(GameState.PLAYING);
      }
      return;
    }

    if (key === "p" || key === "escape") {
      if (state.mode === GameState.PLAYING || state.mode === GameState.PAUSED) {
        e.preventDefault();
        togglePause();
      }
      return;
    }

    if (key === "r" && state.mode !== GameState.TITLE) {
      e.preventDefault();
      startNewRun(state.level);
      return;
    }

    if (
      key === "m" &&
      (state.mode === GameState.PAUSED ||
        state.mode === GameState.WIN ||
        state.mode === GameState.GAME_OVER)
    ) {
      e.preventDefault();
      setGameState(GameState.TITLE);
    }
  }

  function onPointerMove(e) {
    const pos = screenToLogical(e.clientX, e.clientY);
    state.pointer.x = pos.x;
    state.pointer.y = pos.y;
    state.pointer.inside = true;
  }

  function onPointerLeave() {
    state.pointer.inside = false;
  }

  // --- Update Step ---

  function update(dt) {
    state.elapsed += dt;

    // Keep atmospheric motes gently drifting even on title/pause screens
    const moteSpeedScale = state.mode === GameState.PAUSED ? 0.25 : 1.0;
    for (const m of state.motes) {
      m.y -= m.speedY * dt * moteSpeedScale;
      m.x += Math.sin(state.elapsed * 0.6 + m.phase) * m.driftX * dt * moteSpeedScale;

      if (m.y < -12) {
        m.y = LOGICAL_HEIGHT + 12;
        m.x = Math.random() * LOGICAL_WIDTH;
      }
      if (m.x < -12) m.x = LOGICAL_WIDTH + 12;
      if (m.x > LOGICAL_WIDTH + 12) m.x = -12;
    }

    if (state.mode === GameState.PLAYING) {
      state.runTime += dt;

      // Advance sealed sterilization trays when their chamber pressure is in range
      if (state.trays && state.nodes) {
        for (const tray of state.trays) {
          if (tray.completed) continue;
          const node = state.nodes.find((n) => n.id === tray.nodeId);
          if (!node) continue;
          const inRange = node.pressure >= tray.targetMin && node.pressure <= tray.targetMax;
          if (inRange) {
            tray.progress = Math.min(1, tray.progress + dt / tray.requiredTime);
            if (tray.progress >= 1) {
              tray.completed = true;
              state.completionBursts.push({
                x: node.x,
                y: node.y - 68,
                r: 14,
                life: 0.9,
                maxLife: 0.9,
              });

              // Exact-match move refund (only once per tray)
              const exactPsi = Math.round(tray.targetExact * 100);
              const currentPsi = Math.round(node.pressure * 100);
              if (!tray.refunded && currentPsi === exactPsi) {
                tray.refunded = true;
                state.movesLeft = Math.min(state.movesMax, state.movesLeft + tray.refundMoves);
                state.refundNotices.push({
                  x: node.x,
                  y: node.y - 110,
                  text: `+${tray.refundMoves} MOVES (EXACT ${exactPsi} PSI)`,
                  life: 1.6,
                  maxLife: 1.6,
                });
              }
            }
          }
        }
      }
      // Update overheating glass anodes
      if (state.anodes) {
        for (const anode of state.anodes) {
          const node = state.nodes ? state.nodes.find((n) => n.id === anode.id) : null;
          const pressureFactor = node ? 0.55 + node.pressure * 0.95 : 1;
          const coolFactor = node ? node.valveOpen * 0.032 : 0;
          anode.temp = Math.max(0.1, Math.min(1, anode.temp + (anode.rate * pressureFactor - coolFactor) * dt));
          if (anode.temp >= 1) {
            anode.status = "overheated";
            state.failReason = "ANODE OVERHEATED";
            setGameState(GameState.GAME_OVER);
          } else if (anode.temp >= 0.8) {
            anode.status = "critical";
          } else if (anode.temp >= 0.6) {
            anode.status = "warning";
          } else {
            anode.status = "normal";
          }
        }
      }
    }

    if (state.refundNotices) {
      for (let i = state.refundNotices.length - 1; i >= 0; i--) {
        const n = state.refundNotices[i];
        n.y -= 28 * dt;
        n.life -= dt;
        if (n.life <= 0) {
          state.refundNotices.splice(i, 1);
        }
      }
    }

    if (state.completionBursts) {
      for (let i = state.completionBursts.length - 1; i >= 0; i--) {
        const b = state.completionBursts[i];
        b.r += 72 * dt;
        b.life -= dt;
        if (b.life <= 0) {
          state.completionBursts.splice(i, 1);
        }
      }
    }
  }

  // --- Rendering ---

  function drawBackground() {
    // Deep laboratory wall gradient
    const bgGrad = ctx.createRadialGradient(
      LOGICAL_WIDTH * 0.5,
      LOGICAL_HEIGHT * 0.44,
      60,
      LOGICAL_WIDTH * 0.5,
      LOGICAL_HEIGHT * 0.5,
      780
    );
    bgGrad.addColorStop(0, "#1d1712");
    bgGrad.addColorStop(0.45, "#0f1116");
    bgGrad.addColorStop(1, "#060709");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Subtle oscilloscope / blueprint wall grid
    ctx.save();
    ctx.strokeStyle = "rgba(180, 145, 92, 0.045)";
    ctx.lineWidth = 1;
    const step = 48;
    for (let x = step; x < LOGICAL_WIDTH; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, LOGICAL_HEIGHT);
      ctx.stroke();
    }
    for (let y = step; y < LOGICAL_HEIGHT; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(LOGICAL_WIDTH, y);
      ctx.stroke();
    }
    ctx.restore();

    // Workbench surface
    const benchY = 535;
    const benchGrad = ctx.createLinearGradient(0, benchY, 0, LOGICAL_HEIGHT);
    benchGrad.addColorStop(0, "#1b1d22");
    benchGrad.addColorStop(0.18, "#121418");
    benchGrad.addColorStop(1, "#07080a");
    ctx.fillStyle = benchGrad;
    ctx.fillRect(0, benchY, LOGICAL_WIDTH, LOGICAL_HEIGHT - benchY);

    ctx.strokeStyle = "rgba(218, 165, 92, 0.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, benchY);
    ctx.lineTo(LOGICAL_WIDTH, benchY);
    ctx.stroke();
  }

  function drawVacuumTube(tube) {
    const flicker =
      0.86 +
      0.09 * Math.sin(state.elapsed * 3.1 + tube.phase) +
      0.05 * Math.sin(state.elapsed * 11.7 + tube.phase * 2.3);

    const cx = tube.x + tube.w * 0.5;
    const cy = tube.y + tube.h * 0.48;

    // Warm tungsten radial aura
    const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, tube.h * 0.92);
    glow.addColorStop(0, `rgba(255, 168, 68, ${0.26 * flicker})`);
    glow.addColorStop(0.45, `rgba(220, 108, 28, ${0.1 * flicker})`);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, tube.h * 0.92, 0, Math.PI * 2);
    ctx.fill();

    // Brass socket base
    ctx.fillStyle = "#2b2318";
    ctx.strokeStyle = "#6e542e";
    ctx.lineWidth = 1.5;
    ctx.fillRect(tube.x - 4, tube.y + tube.h - 28, tube.w + 8, 32);
    ctx.strokeRect(tube.x - 4, tube.y + tube.h - 28, tube.w + 8, 32);

    // Glass envelope
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(tube.x, tube.y, tube.w, tube.h - 22, [tube.w * 0.5, tube.w * 0.5, 8, 8]);
    const glassGrad = ctx.createLinearGradient(tube.x, 0, tube.x + tube.w, 0);
    glassGrad.addColorStop(0, "rgba(255, 232, 196, 0.14)");
    glassGrad.addColorStop(0.35, "rgba(20, 22, 26, 0.55)");
    glassGrad.addColorStop(0.75, "rgba(18, 20, 24, 0.65)");
    glassGrad.addColorStop(1, "rgba(255, 214, 150, 0.12)");
    ctx.fillStyle = glassGrad;
    ctx.fill();
    ctx.strokeStyle = "rgba(218, 178, 122, 0.28)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Glowing internal filament coil
    ctx.strokeStyle = `rgba(255, 196, 102, ${0.9 * flicker})`;
    ctx.lineWidth = 2.4;
    ctx.shadowColor = "rgba(255, 148, 42, 0.9)";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(cx - 8, tube.y + tube.h - 28);
    ctx.lineTo(cx - 8, tube.y + tube.h * 0.34);
    ctx.quadraticCurveTo(cx, tube.y + tube.h * 0.22, cx + 8, tube.y + tube.h * 0.34);
    ctx.lineTo(cx + 8, tube.y + tube.h - 28);
    ctx.stroke();
    ctx.restore();
  }

  function drawAutoclaveChamber() {
    const cx = LOGICAL_WIDTH * 0.5;
    const baseY = 535;
    const w = 340;
    const h = 330;
    const left = cx - w * 0.5;
    const top = baseY - h;

    // Ambient heat glow from chamber core
    const pulse = 0.85 + 0.15 * Math.sin(state.elapsed * 2.2);
    const coreGlow = ctx.createRadialGradient(cx, top + h * 0.52, 20, cx, top + h * 0.52, 310);
    coreGlow.addColorStop(0, `rgba(255, 144, 42, ${0.22 * pulse})`);
    coreGlow.addColorStop(0.55, `rgba(180, 74, 18, ${0.07 * pulse})`);
    coreGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = coreGlow;
    ctx.beginPath();
    ctx.arc(cx, top + h * 0.52, 310, 0, Math.PI * 2);
    ctx.fill();

    // Heavy copper side conduits
    ctx.strokeStyle = "#4d3822";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(left, baseY - 120);
    ctx.lineTo(left - 130, baseY - 120);
    ctx.moveTo(left + w, baseY - 120);
    ctx.lineTo(left + w + 130, baseY - 120);
    ctx.stroke();

    // Steel autoclave base pedestal
    ctx.fillStyle = "#191c22";
    ctx.strokeStyle = "#524433";
    ctx.lineWidth = 2;
    ctx.fillRect(left - 18, baseY - 38, w + 36, 38);
    ctx.strokeRect(left - 18, baseY - 38, w + 36, 38);

    // Recessed glass bell jar silhouette
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, top, w, h - 38, [w * 0.48, w * 0.48, 12, 12]);
    const jarGrad = ctx.createLinearGradient(left, top, left + w, top);
    jarGrad.addColorStop(0, "rgba(255, 224, 178, 0.08)");
    jarGrad.addColorStop(0.22, "rgba(15, 18, 24, 0.62)");
    jarGrad.addColorStop(0.5, "rgba(26, 20, 16, 0.48)");
    jarGrad.addColorStop(0.82, "rgba(12, 14, 19, 0.68)");
    jarGrad.addColorStop(1, "rgba(255, 200, 132, 0.09)");
    ctx.fillStyle = jarGrad;
    ctx.fill();
    ctx.strokeStyle = "rgba(196, 152, 92, 0.38)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Central unlit/warming filament ring placeholder inside chamber
    ctx.strokeStyle = `rgba(255, 178, 76, ${0.42 + 0.28 * pulse})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, top + h * 0.5, 58, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255, 220, 155, ${0.18 + 0.14 * pulse})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, top + h * 0.5, 42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawMotes() {
    ctx.save();
    for (const m of state.motes) {
      ctx.fillStyle = `rgba(255, 198, 118, ${m.alpha})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawLabFrame() {
    ctx.save();
    ctx.strokeStyle = "rgba(166, 128, 72, 0.24)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(18, 18, LOGICAL_WIDTH - 36, LOGICAL_HEIGHT - 36);

    // Subtle corner rivets
    const corners = [
      [30, 30],
      [LOGICAL_WIDTH - 30, 30],
      [30, LOGICAL_HEIGHT - 30],
      [LOGICAL_WIDTH - 30, LOGICAL_HEIGHT - 30],
    ];
    ctx.fillStyle = "#5c4a32";
    for (const [rx, ry] of corners) {
      ctx.beginPath();
      ctx.arc(rx, ry, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawHudOverlay() {
    ctx.save();
    ctx.font = '14px "Consolas", "Courier New", monospace';
    ctx.fillStyle = "rgba(230, 212, 182, 0.72)";
    ctx.textAlign = "left";
    ctx.fillText(`STATE: ${state.mode}`, 42, 50);

    if (state.mode === GameState.PLAYING || state.mode === GameState.PAUSED) {
      ctx.textAlign = "right";
      ctx.fillText(`UPTIME: ${state.runTime.toFixed(1)}s`, LOGICAL_WIDTH - 42, 50);

      if (state.trays && state.trays.length > 0) {
        const doneCount = state.trays.filter((t) => t.completed).length;
        ctx.textAlign = "left";
        ctx.fillStyle = doneCount === state.trays.length ? "#8ccf7a" : "rgba(230, 212, 182, 0.72)";
        ctx.fillText(`TRAYS: ${doneCount} / ${state.trays.length}`, 42, 72);
      }
    }

    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(196, 172, 136, 0.5)";
    ctx.font = '12px "Consolas", "Courier New", monospace';
    if (state.mode === GameState.PLAYING) {
      ctx.fillText("A/D OR ←/→ MOVE  •  W/↑ JUMP  •  P/ESC PAUSE", LOGICAL_WIDTH * 0.5, LOGICAL_HEIGHT - 36);
    }
    ctx.restore();
  }

  function drawTitleOverlay() {
    ctx.save();
    ctx.textAlign = "center";

    // Title
    ctx.fillStyle = "#f2dec0";
    ctx.shadowColor = "rgba(245, 166, 66, 0.55)";
    ctx.shadowBlur = 22;
    ctx.font = 'bold 54px "Consolas", "Courier New", monospace';
    ctx.fillText("FILAMENT AUTOCLAVE", LOGICAL_WIDTH * 0.5, 326);

    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(222, 188, 132, 0.72)";
    ctx.font = '15px "Consolas", "Courier New", monospace';
    ctx.fillText("VACUUM TUBE LABORATORY  //  CHAMBER STANDBY", LOGICAL_WIDTH * 0.5, 362);

    const blink = 0.55 + 0.45 * Math.sin(state.elapsed * 3.4);
    ctx.fillStyle = `rgba(255, 192, 96, ${blink})`;
    ctx.font = '18px "Consolas", "Courier New", monospace';
    ctx.fillText("[ PRESS ENTER OR SPACE TO IGNITE ]", LOGICAL_WIDTH * 0.5, 424);
    ctx.restore();
  }

  function drawPausedOverlay() {
    ctx.save();
    ctx.fillStyle = "rgba(6, 7, 10, 0.55)";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f5a642";
    ctx.font = 'bold 42px "Consolas", "Courier New", monospace';
    ctx.fillText("CHAMBER PAUSED", LOGICAL_WIDTH * 0.5, LOGICAL_HEIGHT * 0.48);

    ctx.fillStyle = "rgba(230, 212, 182, 0.8)";
    ctx.font = '16px "Consolas", "Courier New", monospace';
    ctx.fillText("PRESS P, ESC, OR ENTER TO RESUME", LOGICAL_WIDTH * 0.5, LOGICAL_HEIGHT * 0.55);
    ctx.restore();
  }

  function drawGameOverOverlay() {
    ctx.save();
    ctx.fillStyle = "rgba(10, 6, 6, 0.68)";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#e8784d";
    ctx.font = 'bold 44px "Consolas", "Courier New", monospace';
    ctx.fillText("VACUUM LOST", LOGICAL_WIDTH * 0.5, LOGICAL_HEIGHT * 0.46);

    ctx.fillStyle = "rgba(230, 212, 182, 0.8)";
    ctx.font = '16px "Consolas", "Courier New", monospace';
    ctx.fillText("PRESS ENTER, SPACE, OR R TO RE-IGNITE", LOGICAL_WIDTH * 0.5, LOGICAL_HEIGHT * 0.54);
    ctx.restore();
  }

  function drawPlayer() {
    const p = state.player;
    const isMoving = Math.abs(p.vx) > 2;
    const idleBob = Math.sin(state.elapsed * 3.2) * 1.8;
    const walkBob = isMoving && p.grounded ? Math.abs(Math.sin(p.walkPhase)) * 3.5 : 0;
    const bob = isMoving ? -walkBob : idleBob;
    const legSwing = isMoving && p.grounded ? Math.sin(p.walkPhase) * 6 : 0;

    ctx.save();
    ctx.translate(p.x, p.y);

    // Subtle ground contact shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.ellipse(0, 2, 18, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Flip sprite to match facing direction
    ctx.scale(p.facing, 1);

    // Articulated metallic legs
    ctx.strokeStyle = "#4b525e";
    ctx.lineWidth = 4.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-6, -16 + bob);
    ctx.lineTo(-6 - legSwing, -2);
    ctx.moveTo(6, -16 + bob);
    ctx.lineTo(6 + legSwing, -2);
    ctx.stroke();

    // Brass boots
    ctx.fillStyle = "#7a5c32";
    ctx.fillRect(-10 - legSwing, -5, 9, 5);
    ctx.fillRect(2 + legSwing, -5, 9, 5);

    // Backpack vacuum canister
    ctx.fillStyle = "#2b2318";
    ctx.strokeStyle = "#785a32";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-18, -36 + bob, 9, 20, 4);
    ctx.fill();
    ctx.stroke();

    // Torso chassis
    const bodyGrad = ctx.createLinearGradient(-11, -38 + bob, 11, -16 + bob);
    bodyGrad.addColorStop(0, "#3a404a");
    bodyGrad.addColorStop(1, "#1c2026");
    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = "#8a683a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-11, -38 + bob, 22, 23, 6);
    ctx.fill();
    ctx.stroke();

    // Small chest filament indicator
    ctx.fillStyle = `rgba(255, 190, 92, ${0.72 + 0.25 * Math.sin(state.elapsed * 5)})`;
    ctx.beginPath();
    ctx.arc(3, -27 + bob, 3, 0, Math.PI * 2);
    ctx.fill();

    // Domed glass visor head
    ctx.fillStyle = "#262b33";
    ctx.strokeStyle = "#a37b46";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-12, -56 + bob, 24, 19, [10, 10, 5, 5]);
    ctx.fill();
    ctx.stroke();

    // Glowing amber visor eye
    ctx.fillStyle = "#ffbf66";
    ctx.shadowColor = "rgba(255, 152, 42, 0.9)";
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.roundRect(-1, -50 + bob, 10, 6, 3);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Antenna with blinking LED
    ctx.strokeStyle = "#6e5a3e";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-4, -56 + bob);
    ctx.lineTo(-4, -65 + bob);
    ctx.stroke();

    const blinkOn = Math.sin(state.elapsed * 4.5) > 0.1;
    ctx.fillStyle = blinkOn ? "#f5a642" : "#5c3b14";
    ctx.beginPath();
    ctx.arc(-4, -66 + bob, 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawPointerReticle() {
    if (!state.pointer.inside || state.mode !== GameState.PLAYING) return;
    const { x, y } = state.pointer;
    ctx.save();
    ctx.strokeStyle = "rgba(245, 166, 66, 0.48)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawPressureFlowHud() {
    if (!state.nodes || state.nodes.length === 0) return;
    if (state.mode !== GameState.PLAYING && state.mode !== GameState.PAUSED) return;

    const bands = {
      left: { min: 0.3, max: 0.65 },
      center: { min: 0.45, max: 0.78 },
      right: { min: 0.25, max: 0.6 },
    };

    ctx.save();
    const boxW = 540;
    const boxH = 56;
    const boxX = LOGICAL_WIDTH * 0.5 - boxW * 0.5;
    const boxY = 24;

    ctx.fillStyle = "rgba(10, 12, 16, 0.78)";
    ctx.strokeStyle = "rgba(180, 145, 92, 0.34)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 5);
    ctx.fill();
    ctx.stroke();

    const colW = boxW / state.nodes.length;
    ctx.textAlign = "center";

    for (let i = 0; i < state.nodes.length; i++) {
      const n = state.nodes[i];
      const band = bands[n.id] || { min: n.safeMin ?? 0.3, max: n.safeMax ?? 0.7 };
      const minPsi = Math.round(band.min * 100);
      const maxPsi = Math.round(band.max * 100);
      const psi = Math.round(n.pressure * 100);
      const inSafe = n.pressure >= band.min && n.pressure <= band.max;
      const status = inSafe ? "SAFE" : n.pressure < band.min ? "LOW" : "HIGH";
      const color = inSafe ? "#8ccf7a" : n.pressure < band.min ? "#6ca8d8" : "#e8643c";

      const cx = boxX + colW * (i + 0.5);

      ctx.font = 'bold 12px "Consolas", "Courier New", monospace';
      ctx.fillStyle = "#f2dec0";
      ctx.fillText(`${n.label}: ${psi} PSI`, cx, boxY + 18);

      ctx.font = '10px "Consolas", "Courier New", monospace';
      ctx.fillStyle = color;
      ctx.fillText(`${status}  [${minPsi}–${maxPsi}]`, cx, boxY + 32);

      // Safe pressure band bar
      const barW = colW - 36;
      const barX = cx - barW * 0.5;
      const barY = boxY + 40;
      ctx.fillStyle = "#181b22";
      ctx.fillRect(barX, barY, barW, 6);

      // Highlighted safe zone segment
      ctx.fillStyle = "rgba(140, 207, 122, 0.32)";
      ctx.fillRect(barX + barW * band.min, barY, barW * (band.max - band.min), 6);

      // Current pressure marker needle
      const markerX = barX + barW * Math.max(0, Math.min(1, n.pressure));
      ctx.fillStyle = color;
      ctx.fillRect(markerX - 1.5, barY - 2, 3, 10);
    }

    ctx.restore();
  }

  function drawSterilizationTrays() {
    if (!state.trays || !state.nodes || state.nodes.length === 0) return;

    ctx.save();
    for (const tray of state.trays) {
      const node = state.nodes.find((n) => n.id === tray.nodeId);
      if (!node) continue;

      const inRange = node.pressure >= tray.targetMin && node.pressure <= tray.targetMax;
      const trayW = node.w * 0.62;
      const trayH = 22;
      const tx = node.x - trayW * 0.5;
      const ty = node.y - 40 - trayH - 18;

      // Sealed metallic tray body
      ctx.fillStyle = tray.completed ? "#1b2a1e" : "#22252b";
      ctx.strokeStyle = tray.completed ? "#8ccf7a" : inRange ? "#f5a642" : "#6e5a3e";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(tx, ty, trayW, trayH, 4);
      ctx.fill();
      ctx.stroke();

      // Latch handle
      ctx.strokeStyle = "rgba(230, 212, 182, 0.45)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(node.x - 10, ty - 2);
      ctx.lineTo(node.x + 10, ty - 2);
      ctx.stroke();

      // Progress bar inside tray
      const barW = trayW - 10;
      const barX = tx + 5;
      const barY = ty + trayH - 8;
      ctx.fillStyle = "#0b0d11";
      ctx.fillRect(barX, barY, barW, 4);
      ctx.fillStyle = tray.completed ? "#8ccf7a" : inRange ? "#f5a642" : "#6ca8d8";
      ctx.fillRect(barX, barY, barW * tray.progress, 4);

      // Tiny tray label
      ctx.fillStyle = tray.completed ? "#8ccf7a" : "rgba(230, 212, 182, 0.8)";
      ctx.font = '9px "Consolas", "Courier New", monospace';
      ctx.textAlign = "center";
      ctx.fillText(
        tray.completed ? "DONE" : `${tray.label} ${Math.round(tray.progress * 100)}%`,
        node.x,
        ty + 10
      );
    }

    // Expanding completion pulse rings
    if (state.completionBursts) {
      for (const b of state.completionBursts) {
        const alpha = Math.max(0, b.life / b.maxLife);
        ctx.strokeStyle = `rgba(140, 224, 128, ${alpha * 0.85})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 224, 138, ${alpha * 0.55})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r * 0.65, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Floating exact-match move refund notices
    if (state.refundNotices) {
      ctx.font = 'bold 12px "Consolas", "Courier New", monospace';
      ctx.textAlign = "center";
      for (const n of state.refundNotices) {
        const alpha = Math.max(0, n.life / n.maxLife);
        ctx.fillStyle = `rgba(255, 218, 128, ${alpha})`;
        ctx.fillText(n.text, n.x, n.y);
      }
    }
    ctx.restore();
  }

  function drawGlassAnodes() {
    if (!state.anodes) return;

    let anyCritical = false;
    ctx.save();
    for (const a of state.anodes) {
      const t = a.temp;
      const status = a.status || (t >= 1 ? "overheated" : t >= 0.8 ? "critical" : t >= 0.6 ? "warning" : "normal");
      const warning = status === "warning";
      const critical = status === "critical" || status === "overheated";
      if (critical) anyCritical = true;

      const pulse = 0.85 + 0.15 * Math.sin(state.elapsed * (critical ? 14 : warning ? 7 : 4) + a.phase);

      // Heat glow aura shifting amber -> orange -> crimson-white
      const glowR = 34 + t * 30;
      const r = 255;
      const g = Math.round(186 - t * 124);
      const b = Math.round(88 - t * 48);
      const aura = ctx.createRadialGradient(a.x, a.y, 4, a.x, a.y, glowR);
      aura.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.22 + t * 0.44) * pulse})`);
      aura.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(a.x, a.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Expanding danger ring when critical
      if (critical) {
        const ringCycle = (state.elapsed * 1.4 + a.phase) % 1;
        ctx.strokeStyle = `rgba(255, 84, 52, ${(1 - ringCycle) * 0.65})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(a.x, a.y, 24 + ringCycle * 34, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Glass anode bulb
      ctx.fillStyle = "rgba(18, 20, 26, 0.72)";
      ctx.strokeStyle = critical
        ? `rgba(255, 88, 56, ${0.9 * pulse})`
        : warning
          ? `rgba(255, 168, 68, ${0.75 * pulse})`
          : "rgba(218, 178, 122, 0.4)";
      ctx.lineWidth = critical ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.roundRect(a.x - 14, a.y - 26, 28, 52, 12);
      ctx.fill();
      ctx.stroke();

      // Glowing internal anode filament
      ctx.strokeStyle = `rgba(${r}, ${Math.min(255, g + 30)}, ${b}, ${0.65 + 0.35 * pulse})`;
      ctx.lineWidth = critical ? 3.6 : 3;
      ctx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.9)`;
      ctx.shadowBlur = 10 + t * 12;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y + 18);
      ctx.lineTo(a.x, a.y - 16);
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Brass cap
      ctx.fillStyle = "#3a2e1f";
      ctx.fillRect(a.x - 15, a.y + 20, 30, 8);

      // Status label
      ctx.font = critical || warning
        ? 'bold 10px "Consolas", "Courier New", monospace'
        : '9px "Consolas", "Courier New", monospace';
      ctx.textAlign = "center";
      ctx.fillStyle = critical ? "#ff6b4a" : warning ? "#f5a642" : "rgba(230, 212, 182, 0.72)";
      const pct = Math.round(t * 100);
      const label =
        status === "overheated"
          ? "OVERHEAT"
          : status === "critical"
            ? `CRIT ${pct}%`
            : status === "warning"
              ? `WARN ${pct}%`
              : `${pct}%`;
      ctx.fillText(label, a.x, a.y - 34);
    }

    // Subtle pulsing crimson edge vignette during critical heat
    if (anyCritical && state.mode === GameState.PLAYING) {
      const dangerAlpha = 0.08 + 0.08 * Math.sin(state.elapsed * 10);
      const vig = ctx.createRadialGradient(
        LOGICAL_WIDTH * 0.5,
        LOGICAL_HEIGHT * 0.5,
        280,
        LOGICAL_WIDTH * 0.5,
        LOGICAL_HEIGHT * 0.5,
        740
      );
      vig.addColorStop(0, "rgba(255, 60, 36, 0)");
      vig.addColorStop(1, `rgba(255, 60, 36, ${dangerAlpha})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }
    ctx.restore();
  }

  function drawLevelTutorialBanner() {
    if (state.level !== 1 || state.mode !== GameState.PLAYING) return;
    const doneCount = state.trays ? state.trays.filter((t) => t.completed).length : 0;
    if (state.trays && doneCount >= state.trays.length) return;

    let tip = "LEVEL 1 TUTORIAL — Move with A/D (←/→), press [E] or click a valve to open, [Q] to close.";
    if (state.movesLeft < state.movesMax) {
      tip = "Keep each chamber inside its green SAFE band until trays reach 100%.";
    }
    if (doneCount >= 1) {
      tip = "Tip: Finishing a tray at its exact target PSI refunds bonus moves!";
    }

    ctx.save();
    const bw = 680;
    const bx = LOGICAL_WIDTH * 0.5 - bw * 0.5;
    const by = 92;
    ctx.fillStyle = "rgba(10, 12, 16, 0.72)";
    ctx.strokeStyle = "rgba(180, 145, 92, 0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 26, 4);
    ctx.fill();
    ctx.stroke();

    ctx.font = '12px "Consolas", "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(242, 222, 192, 0.9)";
    ctx.fillText(tip, LOGICAL_WIDTH * 0.5, by + 17);
    ctx.restore();
  }

  function drawWinOverlay() {
    ctx.save();
    ctx.fillStyle = "rgba(8, 12, 10, 0.72)";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#8ccf7a";
    ctx.shadowColor = "rgba(140, 207, 122, 0.5)";
    ctx.shadowBlur = 18;
    ctx.font = 'bold 46px "Consolas", "Courier New", monospace';
    ctx.fillText(`LEVEL ${state.level} COMPLETE`, LOGICAL_WIDTH * 0.5, LOGICAL_HEIGHT * 0.42);
    ctx.shadowBlur = 0;

    ctx.fillStyle = "rgba(242, 222, 192, 0.9)";
    ctx.font = '16px "Consolas", "Courier New", monospace';
    ctx.fillText(
      `ALL TRAYS STERILIZED  •  UPTIME: ${state.runTime.toFixed(1)}s  •  MOVES LEFT: ${state.movesLeft}`,
      LOGICAL_WIDTH * 0.5,
      LOGICAL_HEIGHT * 0.5
    );

    ctx.fillStyle = "rgba(255, 206, 128, 0.9)";
    ctx.font = '16px "Consolas", "Courier New", monospace';
    ctx.fillText(
      state.level === 1 ? "PRESS ENTER OR SPACE FOR LEVEL 2" : "PRESS ENTER OR SPACE TO REPLAY",
      LOGICAL_WIDTH * 0.5,
      LOGICAL_HEIGHT * 0.58
    );
    ctx.restore();
  }

  function render() {
    // Map logical 1280x720 coordinate space to scaled HiDPI backing buffer
    const scaleX = canvas.width / LOGICAL_WIDTH;
    const scaleY = canvas.height / LOGICAL_HEIGHT;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    drawBackground();
    drawPressurePipes();
    drawMetallicPlatforms();
    drawWiring();
    for (const tube of state.tubes) {
      drawVacuumTube(tube);
    }
    drawAutoclaveChamber();
    drawSterilizationTrays();
    drawGlassAnodes();
    drawPlayer();
    drawSteamWisps();
    drawMotes();
    drawLabFrame();
    drawPointerReticle();
    drawPressureFlowHud();
    drawLevelTutorialBanner();
    drawHudOverlay();

    if (state.mode === GameState.TITLE) {
      drawTitleOverlay();
    } else if (state.mode === GameState.PAUSED) {
      drawPausedOverlay();
    } else if (state.mode === GameState.WIN) {
      drawWinOverlay();
    } else if (state.mode === GameState.GAME_OVER) {
      drawGameOverOverlay();
    }

    ctx.restore();
  }

  // --- Main Loop ---

  function frame(timestamp) {
    if (!state.lastTimestamp) {
      state.lastTimestamp = timestamp;
    }
    const rawDt = (timestamp - state.lastTimestamp) / 1000;
    state.lastTimestamp = timestamp;
    const dt = Math.min(Math.max(rawDt, 0), MAX_DT);

    update(dt);
    render();

    state.rafId = window.requestAnimationFrame(frame);
  }

  function boot() {
    initLabProps();
    resizeCanvas();

    window.addEventListener("resize", resizeCanvas);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("pointerleave", onPointerLeave);

    state.rafId = window.requestAnimationFrame(frame);
  }

  boot();
})();
