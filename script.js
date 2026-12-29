/**
 * Chameleon Hypsometer (Game ID: G1059)
 * Phase 1 Starter: Responsive single-screen canvas, animation loop,
 * keyboard/mouse input, state machine, and reusable core data structures.
 */

(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // Constants & Configuration
  // ---------------------------------------------------------------------------

  const GAME_META = {
    title: "Chameleon Hypsometer",
    id: "G1059",
    phase: "Phase 1 Starter",
    virtualWidth: 1280,
    virtualHeight: 720,
    maxDeltaSeconds: 0.05,
  };

  const GAME_STATES = Object.freeze({
    MENU: "menu",
    TUTORIAL: "tutorial",
    PLAYING: "playing",
    PAUSED: "paused",
    VICTORY: "victory",
    GAME_OVER: "game_over",
  });

  const PIGMENT_STATES = Object.freeze({
    VERDANT: {
      id: "VERDANT",
      label: "Verdant",
      keyHint: "1",
      primary: "#34d399",
      glow: "rgba(52, 211, 153, 0.35)",
      bgTint: "rgba(16, 185, 129, 0.14)",
    },
    AMBER: {
      id: "AMBER",
      label: "Amber",
      keyHint: "2",
      primary: "#fbbf24",
      glow: "rgba(251, 191, 36, 0.35)",
      bgTint: "rgba(245, 158, 11, 0.14)",
    },
    COBALT: {
      id: "COBALT",
      label: "Cobalt",
      keyHint: "3",
      primary: "#38bdf8",
      glow: "rgba(56, 189, 248, 0.35)",
      bgTint: "rgba(14, 165, 233, 0.14)",
    },
    CRIMSON: {
      id: "CRIMSON",
      label: "Crimson",
      keyHint: "4",
      primary: "#fb7185",
      glow: "rgba(251, 113, 133, 0.35)",
      bgTint: "rgba(244, 63, 94, 0.14)",
    },
  });

  const PIGMENT_ORDER = ["VERDANT", "AMBER", "COBALT", "CRIMSON"];

  // ---------------------------------------------------------------------------
  // Reusable Data Structure Factories
  // ---------------------------------------------------------------------------

  function createResources(overrides = {}) {
    return {
      pressure: 100,       // Boiler / hypsometer steam pressure (0..100)
      pigment: 40,         // Stored pigment reserve (0..100)
      reading: 0,          // Hypsometer altitude calibration progress (0..100)
      integrity: 100,      // Rig hull / stealth integrity (0..100)
      targetReading: 100,  // Threshold for victory
      ...overrides,
    };
  }

  function createShaft({ id, label, x, width, topY, bottomY, altitudeMeters }) {
    return {
      id,
      label,
      x,
      width,
      topY,
      bottomY,
      altitudeMeters,
      highlighted: false,
    };
  }

  function createRail({ id, shaftId, fromX, fromY, toX, toY, orientation = "horizontal" }) {
    return {
      id,
      shaftId,
      fromX,
      fromY,
      toX,
      toY,
      orientation,
      active: false,
    };
  }

  function createNode({ id, shaftId, label, x, y, radius = 22, pigmentId = "VERDANT", type = "collector" }) {
    return {
      id,
      shaftId,
      label,
      x,
      y,
      radius,
      pigmentId,
      type,          // "collector" | "relay" | "hypsometer"
      charge: 0.5,   // Normalized 0..1 placeholder charge for starter visual
      hovered: false,
      selected: false,
    };
  }

  function createPredatorAlert({ id, shaftId, level = "low", message = "", duration = 6 }) {
    return {
      id,
      shaftId,
      level,         // "low" | "elevated" | "critical"
      message,
      duration,
      remaining: duration,
      active: true,
    };
  }

  function createButton({ id, label, x, y, width, height, action, variant = "primary" }) {
    return {
      id,
      label,
      x,
      y,
      width,
      height,
      action,
      variant,       // "primary" | "secondary" | "subtle"
      hovered: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Game State Object
  // ---------------------------------------------------------------------------

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const input = {
    keys: new Set(),
    mouseX: GAME_META.virtualWidth / 2,
    mouseY: GAME_META.virtualHeight / 2,
    mouseInside: false,
    lastClick: null,
  };

  const uiButtons = {
    menu: [
      createButton({ id: "start", label: "Start Run", x: 510, y: 405, width: 260, height: 52, action: () => setGameState(GAME_STATES.PLAYING), variant: "primary" }),
      createButton({ id: "tutorial", label: "Tutorial", x: 510, y: 472, width: 260, height: 46, action: () => setGameState(GAME_STATES.TUTORIAL), variant: "secondary" }),
    ],
    tutorial: [
      createButton({ id: "tut_play", label: "Enter Hypsometer", x: 500, y: 540, width: 280, height: 50, action: () => setGameState(GAME_STATES.PLAYING), variant: "primary" }),
      createButton({ id: "tut_back", label: "Back to Menu", x: 500, y: 604, width: 280, height: 42, action: () => setGameState(GAME_STATES.MENU), variant: "subtle" }),
    ],
    playing: [
      createButton({ id: "hud_pause", label: "Pause (P)", x: 1126, y: 18, width: 126, height: 36, action: () => setGameState(GAME_STATES.PAUSED), variant: "subtle" }),
    ],
    paused: [
      createButton({ id: "resume", label: "Resume (P)", x: 510, y: 340, width: 260, height: 50, action: () => setGameState(GAME_STATES.PLAYING), variant: "primary" }),
      createButton({ id: "restart_pause", label: "Reset Run", x: 510, y: 404, width: 260, height: 46, action: () => restartGame(), variant: "secondary" }),
      createButton({ id: "menu_pause", label: "Main Menu", x: 510, y: 464, width: 260, height: 42, action: () => setGameState(GAME_STATES.MENU), variant: "subtle" }),
    ],
    victory: [
      createButton({ id: "play_again_win", label: "Play Again (R)", x: 510, y: 410, width: 260, height: 50, action: () => restartGame(), variant: "primary" }),
      createButton({ id: "menu_win", label: "Main Menu", x: 510, y: 474, width: 260, height: 42, action: () => setGameState(GAME_STATES.MENU), variant: "subtle" }),
    ],
    game_over: [
      createButton({ id: "retry_loss", label: "Retry (R)", x: 510, y: 410, width: 260, height: 50, action: () => restartGame(), variant: "primary" }),
      createButton({ id: "menu_loss", label: "Main Menu", x: 510, y: 474, width: 260, height: 42, action: () => setGameState(GAME_STATES.MENU), variant: "subtle" }),
    ],
  };

  const game = {
    state: GAME_STATES.MENU,
    time: 0,
    lastTimestamp: 0,
    rafId: null,
    activePigmentId: "VERDANT",
    selectedNodeIndex: 0,
    statusMessage: "Ready. Select a shaft node or press 1–4 to shift pigment.",
    resources: createResources(),
    shafts: [],
    rails: [],
    nodes: [],
    predatorAlerts: [],
    viewport: {
      scale: 1,
      dpr: 1,
    },
  };

  // ---------------------------------------------------------------------------
  // World Initialization
  // ---------------------------------------------------------------------------

  function buildWorldLayout() {
    const shaftTop = 128;
    const shaftBottom = 602;
    const shaftWidth = 178;
    const shaftSpecs = [
      { id: "shaft_a", label: "SHAFT A", x: 140, altitudeMeters: 1200 },
      { id: "shaft_b", label: "SHAFT B", x: 400, altitudeMeters: 1850 },
      { id: "shaft_c", label: "SHAFT C", x: 660, altitudeMeters: 2400 },
      { id: "shaft_d", label: "SHAFT D", x: 920, altitudeMeters: 3100 },
    ];

    game.shafts = shaftSpecs.map((spec) =>
      createShaft({
        id: spec.id,
        label: spec.label,
        x: spec.x,
        width: shaftWidth,
        topY: shaftTop,
        bottomY: shaftBottom,
        altitudeMeters: spec.altitudeMeters,
      })
    );

    const midYs = [235, 365, 495];
    const nodes = [];
    const rails = [];
    const pigments = ["VERDANT", "AMBER", "COBALT", "CRIMSON"];

    game.shafts.forEach((shaft, sIdx) => {
      const cx = shaft.x + shaft.width / 2;

      // Vertical spine rail inside each shaft
      rails.push(
        createRail({
          id: `rail_v_${shaft.id}`,
          shaftId: shaft.id,
          fromX: cx,
          fromY: shaft.topY + 34,
          toX: cx,
          toY: shaft.bottomY - 34,
          orientation: "vertical",
        })
      );

      // Horizontal bridge rails connecting adjacent shafts
      if (sIdx < game.shafts.length - 1) {
        const nextShaft = game.shafts[sIdx + 1];
        const nextCx = nextShaft.x + nextShaft.width / 2;
        const bridgeY = midYs[sIdx % midYs.length];
        rails.push(
          createRail({
            id: `rail_h_${sIdx}`,
            shaftId: shaft.id,
            fromX: cx,
            fromY: bridgeY,
            toX: nextCx,
            toY: bridgeY,
            orientation: "horizontal",
          })
        );
      }

      // Nodes inside each shaft
      midYs.forEach((ny, nIdx) => {
        const isHypsometer = sIdx === 3 && nIdx === 0;
        const type = isHypsometer ? "hypsometer" : nIdx === 1 ? "relay" : "collector";
        nodes.push(
          createNode({
            id: `node_${sIdx}_${nIdx}`,
            shaftId: shaft.id,
            label: isHypsometer ? "HYP" : `${String.fromCharCode(65 + sIdx)}${nIdx + 1}`,
            x: cx,
            y: ny,
            radius: isHypsometer ? 27 : 22,
            pigmentId: pigments[(sIdx + nIdx) % pigments.length],
            type,
          })
        );
      });
    });

    game.rails = rails;
    game.nodes = nodes;
    game.selectedNodeIndex = 0;
    syncSelectedNode();

    game.predatorAlerts = [
      createPredatorAlert({
        id: "alert_init",
        shaftId: "shaft_c",
        level: "elevated",
        message: "Thermal shadow sweep detected in Shaft C",
        duration: 9,
      }),
    ];
  }

  function resetRunState() {
    game.resources = createResources();
    game.activePigmentId = "VERDANT";
    game.statusMessage = "Run active. Click nodes or use Arrows + 1–4 to interact.";
    buildWorldLayout();
  }

  function restartGame() {
    resetRunState();
    setGameState(GAME_STATES.PLAYING);
  }

  function setGameState(nextState) {
    if (!Object.values(GAME_STATES).includes(nextState)) return;
    game.state = nextState;

    if (nextState === GAME_STATES.PLAYING) {
      game.statusMessage = `Pigment: ${PIGMENT_STATES[game.activePigmentId].label} • Press P to pause`;
    } else if (nextState === GAME_STATES.PAUSED) {
      game.statusMessage = "Simulation paused.";
    } else if (nextState === GAME_STATES.VICTORY) {
      game.statusMessage = "Altitude reading locked! Victory.";
    } else if (nextState === GAME_STATES.GAME_OVER) {
      game.statusMessage = "Integrity lost. Run terminated.";
    }
  }

  function setPigmentState(pigmentId) {
    if (!PIGMENT_STATES[pigmentId]) return;
    game.activePigmentId = pigmentId;
    const pigment = PIGMENT_STATES[pigmentId];
    game.statusMessage = `Shifted pigment to ${pigment.label} (${pigment.keyHint}).`;
  }

  function syncSelectedNode() {
    game.nodes.forEach((node, idx) => {
      node.selected = idx === game.selectedNodeIndex;
    });
  }

  function selectNode(index) {
    if (game.nodes.length === 0) return;
    const wrapped = (index + game.nodes.length) % game.nodes.length;
    game.selectedNodeIndex = wrapped;
    syncSelectedNode();
    const node = game.nodes[wrapped];
    game.statusMessage = `Focused node ${node.label} (${PIGMENT_STATES[node.pigmentId].label}).`;
  }

  // ---------------------------------------------------------------------------
  // Responsive Canvas Sizing & Coordinate Mapping
  // ---------------------------------------------------------------------------

  function resizeCanvas() {
    const parent = canvas.parentElement;
    const availW = parent ? parent.clientWidth - 24 : window.innerWidth - 24;
    const availH = parent ? parent.clientHeight - 24 : window.innerHeight - 24;

    const scale = Math.max(
      0.25,
      Math.min(availW / GAME_META.virtualWidth, availH / GAME_META.virtualHeight)
    );
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const cssWidth = Math.floor(GAME_META.virtualWidth * scale);
    const cssHeight = Math.floor(GAME_META.virtualHeight * scale);

    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    canvas.width = Math.floor(GAME_META.virtualWidth * dpr);
    canvas.height = Math.floor(GAME_META.virtualHeight * dpr);

    game.viewport.scale = scale;
    game.viewport.dpr = dpr;
  }

  function clientToVirtual(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * GAME_META.virtualWidth;
    const y = ((clientY - rect.top) / rect.height) * GAME_META.virtualHeight;
    return { x, y };
  }

  function pointInRect(px, py, rect) {
    return px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
  }

  function pointInCircle(px, py, cx, cy, r) {
    const dx = px - cx;
    const dy = py - cy;
    return dx * dx + dy * dy <= r * r;
  }

  // ---------------------------------------------------------------------------
  // Input Handlers (Keyboard & Mouse)
  // ---------------------------------------------------------------------------

  function handleKeyDown(event) {
    const key = event.key.toLowerCase();
    input.keys.add(key);

    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
      event.preventDefault();
    }

    // Global state shortcuts
    if (key === "enter" || key === " ") {
      if (game.state === GAME_STATES.MENU || game.state === GAME_STATES.TUTORIAL) {
        setGameState(GAME_STATES.PLAYING);
        return;
      }
      if (game.state === GAME_STATES.VICTORY || game.state === GAME_STATES.GAME_OVER) {
        restartGame();
        return;
      }
    }

    if (key === "t" && game.state === GAME_STATES.MENU) {
      setGameState(GAME_STATES.TUTORIAL);
      return;
    }

    if (key === "p" || key === "escape") {
      if (game.state === GAME_STATES.PLAYING) {
        setGameState(GAME_STATES.PAUSED);
      } else if (game.state === GAME_STATES.PAUSED) {
        setGameState(GAME_STATES.PLAYING);
      } else if (game.state === GAME_STATES.TUTORIAL) {
        setGameState(GAME_STATES.MENU);
      }
      return;
    }

    if (key === "r" && (game.state === GAME_STATES.PAUSED || game.state === GAME_STATES.VICTORY || game.state === GAME_STATES.GAME_OVER)) {
      restartGame();
      return;
    }

    // Active play controls
    if (game.state === GAME_STATES.PLAYING) {
      if (key === "1") setPigmentState("VERDANT");
      if (key === "2") setPigmentState("AMBER");
      if (key === "3") setPigmentState("COBALT");
      if (key === "4") setPigmentState("CRIMSON");

      if (key === "arrowright" || key === "d") selectNode(game.selectedNodeIndex + 3);
      if (key === "arrowleft" || key === "a") selectNode(game.selectedNodeIndex - 3);
      if (key === "arrowdown" || key === "s") selectNode(game.selectedNodeIndex + 1);
      if (key === "arrowup" || key === "w") selectNode(game.selectedNodeIndex - 1);

      // Starter verification shortcuts (kept subtle and clearly labeled in tutorial)
      if (key === "v") setGameState(GAME_STATES.VICTORY);
      if (key === "g") setGameState(GAME_STATES.GAME_OVER);
    }
  }

  function handleKeyUp(event) {
    input.keys.delete(event.key.toLowerCase());
  }

  function handleMouseMove(event) {
    const pos = clientToVirtual(event.clientX, event.clientY);
    input.mouseX = pos.x;
    input.mouseY = pos.y;
    input.mouseInside = true;

    const buttons = uiButtons[game.state] || [];
    buttons.forEach((btn) => {
      btn.hovered = pointInRect(pos.x, pos.y, btn);
    });

    if (game.state === GAME_STATES.PLAYING) {
      game.nodes.forEach((node) => {
        node.hovered = pointInCircle(pos.x, pos.y, node.x, node.y, node.radius + 6);
      });
      game.shafts.forEach((shaft) => {
        shaft.highlighted =
          pos.x >= shaft.x &&
          pos.x <= shaft.x + shaft.width &&
          pos.y >= shaft.topY &&
          pos.y <= shaft.bottomY;
      });
    }
  }

  function handleMouseLeave() {
    input.mouseInside = false;
    (uiButtons[game.state] || []).forEach((btn) => {
      btn.hovered = false;
    });
    game.nodes.forEach((node) => {
      node.hovered = false;
    });
    game.shafts.forEach((shaft) => {
      shaft.highlighted = false;
    });
  }

  function handleMouseDown(event) {
    const pos = clientToVirtual(event.clientX, event.clientY);
    input.lastClick = { x: pos.x, y: pos.y, time: game.time };

    const buttons = uiButtons[game.state] || [];
    for (const btn of buttons) {
      if (pointInRect(pos.x, pos.y, btn)) {
        btn.action();
        return;
      }
    }

    if (game.state === GAME_STATES.PLAYING) {
      // Pigment selector pills in the bottom HUD
      const pillStartX = 438;
      const pillY = 640;
      const pillW = 94;
      const pillH = 38;
      const pillGap = 12;

      for (let i = 0; i < PIGMENT_ORDER.length; i++) {
        const px = pillStartX + i * (pillW + pillGap);
        if (pointInRect(pos.x, pos.y, { x: px, y: pillY, width: pillW, height: pillH })) {
          setPigmentState(PIGMENT_ORDER[i]);
          return;
        }
      }

      // Clickable shaft nodes
      for (let i = 0; i < game.nodes.length; i++) {
        const node = game.nodes[i];
        if (pointInCircle(pos.x, pos.y, node.x, node.y, node.radius + 6)) {
          selectNode(i);
          if (node.pigmentId === game.activePigmentId) {
            node.charge = Math.min(1, node.charge + 0.15);
            game.resources.reading = Math.min(
              game.resources.targetReading,
              game.resources.reading + 4
            );
            game.statusMessage = `Synced ${node.label}! Reading +4% (${Math.round(game.resources.reading)}%).`;
          } else {
            game.statusMessage = `Selected ${node.label}. Match pigment ${PIGMENT_STATES[node.pigmentId].label} to charge.`;
          }
          return;
        }
      }
    }
  }

  function bindEvents() {
    window.addEventListener("resize", resizeCanvas);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    canvas.addEventListener("mousemove", handleMouseMove);
    canvas.addEventListener("mouseleave", handleMouseLeave);
    canvas.addEventListener("mousedown", handleMouseDown);
  }

  // ---------------------------------------------------------------------------
  // Simulation Update
  // ---------------------------------------------------------------------------

  function update(dt) {
    game.time += dt;

    if (game.state !== GAME_STATES.PLAYING) {
      return;
    }

    // Gentle placeholder pulsing on node charges & predator alert timer
    for (const node of game.nodes) {
      const target = node.selected ? 0.85 : 0.45 + 0.15 * Math.sin(game.time * 1.8 + node.x * 0.02);
      node.charge += (target - node.charge) * Math.min(1, dt * 1.5);
    }

    // Cycle predator alert timer cleanly
    for (const alert of game.predatorAlerts) {
      if (!alert.active) continue;
      alert.remaining -= dt;
      if (alert.remaining <= 0) {
        // Rotate alert to next shaft so the starter world stays alive
        const currentIdx = game.shafts.findIndex((s) => s.id === alert.shaftId);
        const nextShaft = game.shafts[(currentIdx + 1) % game.shafts.length];
        alert.shaftId = nextShaft.id;
        alert.remaining = alert.duration;
        alert.message = `Thermal shadow sweep detected in ${nextShaft.label}`;
      }
    }

    // Check victory condition when starter reading reaches target
    if (game.resources.reading >= game.resources.targetReading) {
      setGameState(GAME_STATES.VICTORY);
    }
    if (game.resources.integrity <= 0) {
      setGameState(GAME_STATES.GAME_OVER);
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering Helpers
  // ---------------------------------------------------------------------------

  function drawRoundedRect(x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function drawBackground() {
    const w = GAME_META.virtualWidth;
    const h = GAME_META.virtualHeight;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#0b141a");
    grad.addColorStop(0.5, "#102026");
    grad.addColorStop(1, "#091014");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle atmospheric grid
    ctx.save();
    ctx.strokeStyle = "rgba(148, 197, 192, 0.045)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();

    // Subtle active pigment aura
    const pigment = PIGMENT_STATES[game.activePigmentId];
    const aura = ctx.createRadialGradient(w * 0.5, h * 0.48, 40, w * 0.5, h * 0.48, 560);
    aura.addColorStop(0, pigment.bgTint);
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, w, h);
  }

  function drawWorld() {
    // Shafts
    for (const shaft of game.shafts) {
      const alertOnShaft = game.predatorAlerts.find((a) => a.active && a.shaftId === shaft.id);
      drawRoundedRect(shaft.x, shaft.topY, shaft.width, shaft.bottomY - shaft.topY, 12);
      ctx.fillStyle = shaft.highlighted ? "rgba(22, 42, 49, 0.82)" : "rgba(13, 26, 32, 0.72)";
      ctx.fill();
      ctx.lineWidth = alertOnShaft ? 2 : 1.25;
      ctx.strokeStyle = alertOnShaft
        ? "rgba(251, 113, 133, 0.75)"
        : shaft.highlighted
        ? "rgba(94, 234, 212, 0.55)"
        : "rgba(212, 175, 55, 0.25)";
      ctx.stroke();

      // Predator alert sweep band
      if (alertOnShaft) {
        const sweepT = (Math.sin(game.time * 2.4) + 1) * 0.5;
        const bandY = shaft.topY + 42 + sweepT * (shaft.bottomY - shaft.topY - 120);
        const bandGrad = ctx.createLinearGradient(0, bandY - 24, 0, bandY + 24);
        bandGrad.addColorStop(0, "rgba(251, 113, 133, 0)");
        bandGrad.addColorStop(0.5, "rgba(251, 113, 133, 0.22)");
        bandGrad.addColorStop(1, "rgba(251, 113, 133, 0)");
        ctx.fillStyle = bandGrad;
        ctx.fillRect(shaft.x + 2, bandY - 24, shaft.width - 4, 48);
      }

      // Shaft header label
      ctx.fillStyle = alertOnShaft ? "#fda4af" : "#c7dad5";
      ctx.font = "600 13px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(shaft.label, shaft.x + shaft.width / 2, shaft.topY + 24);

      ctx.fillStyle = "rgba(180, 205, 200, 0.65)";
      ctx.font = "12px 'Segoe UI', sans-serif";
      ctx.fillText(`${shaft.altitudeMeters}m`, shaft.x + shaft.width / 2, shaft.bottomY - 14);
    }

    // Rails
    ctx.save();
    for (const rail of game.rails) {
      ctx.beginPath();
      ctx.moveTo(rail.fromX, rail.fromY);
      ctx.lineTo(rail.toX, rail.toY);
      ctx.lineWidth = rail.orientation === "vertical" ? 6 : 4;
      ctx.strokeStyle = rail.orientation === "vertical"
        ? "rgba(212, 175, 55, 0.26)"
        : "rgba(94, 234, 212, 0.22)";
      ctx.stroke();
    }
    ctx.restore();

    // Nodes
    for (const node of game.nodes) {
      const pigment = PIGMENT_STATES[node.pigmentId];
      const pulse = 1 + 0.06 * Math.sin(game.time * 3 + node.x * 0.01);
      const r = node.radius * (node.hovered ? 1.12 : node.selected ? pulse * 1.08 : 1);

      if (node.selected || node.hovered) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 9, 0, Math.PI * 2);
        ctx.fillStyle = pigment.glow;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
      ctx.fillStyle = "#102127";
      ctx.fill();
      ctx.lineWidth = node.selected ? 3 : 2;
      ctx.strokeStyle = pigment.primary;
      ctx.stroke();

      // Inner charge arc
      ctx.beginPath();
      ctx.arc(
        node.x,
        node.y,
        r - 6,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * node.charge
      );
      ctx.lineWidth = 3;
      ctx.strokeStyle = pigment.primary;
      ctx.stroke();

      ctx.fillStyle = "#e6f0ed";
      ctx.font = "600 12px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(node.label, node.x, node.y + 0.5);
    }
  }

  function drawHud() {
    const w = GAME_META.virtualWidth;

    // Top HUD bar
    ctx.fillStyle = "rgba(8, 15, 20, 0.84)";
    ctx.fillRect(0, 0, w, 72);
    ctx.strokeStyle = "rgba(212, 175, 55, 0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 72);
    ctx.lineTo(w, 72);
    ctx.stroke();

    // Title
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#f2f7f5";
    ctx.font = "700 19px 'Segoe UI', sans-serif";
    ctx.fillText(`${GAME_META.title}`, 28, 28);
    ctx.fillStyle = "rgba(212, 175, 55, 0.85)";
    ctx.font = "600 11px 'Segoe UI', sans-serif";
    ctx.fillText(`ID: ${GAME_META.id}  •  ${GAME_META.phase}`, 28, 50);

    // Resource gauges
    const gauges = [
      { label: "PRESSURE", value: game.resources.pressure, color: "#fbbf24" },
      { label: "PIGMENT", value: game.resources.pigment, color: PIGMENT_STATES[game.activePigmentId].primary },
      { label: "READING", value: game.resources.reading, color: "#38bdf8" },
      { label: "INTEGRITY", value: game.resources.integrity, color: "#34d399" },
    ];

    gauges.forEach((g, idx) => {
      const gx = 320 + idx * 195;
      ctx.fillStyle = "rgba(200, 220, 216, 0.7)";
      ctx.font = "600 10px 'Segoe UI', sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(`${g.label} ${Math.round(g.value)}%`, gx, 24);

      drawRoundedRect(gx, 36, 160, 12, 6);
      ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
      ctx.fill();

      const fillW = Math.max(0, Math.min(1, g.value / 100)) * 160;
      if (fillW > 0) {
        drawRoundedRect(gx, 36, fillW, 12, 6);
        ctx.fillStyle = g.color;
        ctx.fill();
      }
    });

    // Predator alert banner
    const activeAlert = game.predatorAlerts.find((a) => a.active);
    if (activeAlert) {
      drawRoundedRect(140, 86, 1000, 28, 6);
      ctx.fillStyle = "rgba(159, 18, 57, 0.28)";
      ctx.fill();
      ctx.strokeStyle = "rgba(251, 113, 133, 0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = "#fecdd3";
      ctx.font = "600 12px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        `PREDATOR ALERT • ${activeAlert.message} (${Math.ceil(activeAlert.remaining)}s)`,
        w / 2,
        100
      );
    }

    // Bottom HUD bar
    ctx.fillStyle = "rgba(8, 15, 20, 0.86)";
    ctx.fillRect(0, 622, w, 98);
    ctx.strokeStyle = "rgba(212, 175, 55, 0.22)";
    ctx.beginPath();
    ctx.moveTo(0, 622);
    ctx.lineTo(w, 622);
    ctx.stroke();

    // Pigment state pills
    const pillStartX = 438;
    const pillY = 640;
    const pillW = 94;
    const pillH = 38;
    const pillGap = 12;

    PIGMENT_ORDER.forEach((pid, i) => {
      const p = PIGMENT_STATES[pid];
      const px = pillStartX + i * (pillW + pillGap);
      const active = game.activePigmentId === pid;
      drawRoundedRect(px, pillY, pillW, pillH, 8);
      ctx.fillStyle = active ? p.bgTint : "rgba(255,255,255,0.04)";
      ctx.fill();
      ctx.lineWidth = active ? 2 : 1;
      ctx.strokeStyle = active ? p.primary : "rgba(255,255,255,0.16)";
      ctx.stroke();

      ctx.fillStyle = active ? "#ffffff" : "#c7dad5";
      ctx.font = "600 12px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${p.keyHint} · ${p.label}`, px + pillW / 2, pillY + pillH / 2 + 1);
    });

    // Status message
    ctx.fillStyle = "rgba(215, 232, 228, 0.85)";
    ctx.font = "13px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(game.statusMessage, w / 2, 698);

    // Pause button
    drawButtons(uiButtons.playing);
  }

  function drawButtons(buttons) {
    for (const btn of buttons) {
      drawRoundedRect(btn.x, btn.y, btn.width, btn.height, 10);
      if (btn.variant === "primary") {
        ctx.fillStyle = btn.hovered ? "#2dd4bf" : "#14b8a6";
        ctx.fill();
        ctx.strokeStyle = "#99f6e4";
        ctx.lineWidth = btn.hovered ? 2 : 1;
        ctx.stroke();
        ctx.fillStyle = "#06201f";
      } else if (btn.variant === "secondary") {
        ctx.fillStyle = btn.hovered ? "rgba(212, 175, 55, 0.28)" : "rgba(212, 175, 55, 0.14)";
        ctx.fill();
        ctx.strokeStyle = "rgba(212, 175, 55, 0.65)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "#f7e7b4";
      } else {
        ctx.fillStyle = btn.hovered ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.06)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#d9e7e4";
      }

      ctx.font = btn.height <= 38 ? "600 13px 'Segoe UI', sans-serif" : "600 16px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(btn.label, btn.x + btn.width / 2, btn.y + btn.height / 2 + 1);
    }
  }

  function drawOverlayBackdrop(alpha = 0.72) {
    ctx.fillStyle = `rgba(6, 12, 16, ${alpha})`;
    ctx.fillRect(0, 0, GAME_META.virtualWidth, GAME_META.virtualHeight);
  }

  function drawMenu() {
    drawWorld();
    drawOverlayBackdrop(0.68);
    const cx = GAME_META.virtualWidth / 2;

    drawRoundedRect(cx - 320, 145, 640, 415, 18);
    ctx.fillStyle = "rgba(11, 22, 28, 0.92)";
    ctx.fill();
    ctx.strokeStyle = "rgba(212, 175, 55, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(212, 175, 55, 0.9)";
    ctx.font = "600 13px 'Segoe UI', sans-serif";
    ctx.fillText(`GAME ID: ${GAME_META.id}  •  ${GAME_META.phase}`, cx, 200);

    ctx.fillStyle = "#f2f8f6";
    ctx.font = "700 42px 'Segoe UI', sans-serif";
    ctx.fillText(GAME_META.title, cx, 260);

    ctx.fillStyle = "rgba(205, 225, 220, 0.85)";
    ctx.font = "16px 'Segoe UI', sans-serif";
    ctx.fillText("Shift pigment, route shaft rails, and calibrate the hypsometer", cx, 314);
    ctx.fillText("before thermal predators sweep your position.", cx, 342);

    drawButtons(uiButtons.menu);

    ctx.fillStyle = "rgba(170, 198, 192, 0.65)";
    ctx.font = "13px 'Segoe UI', sans-serif";
    ctx.fillText("Shortcuts: Enter/Space to Start  •  T for Tutorial", cx, 536);
  }

  function drawTutorial() {
    drawWorld();
    drawOverlayBackdrop(0.78);
    const cx = GAME_META.virtualWidth / 2;

    drawRoundedRect(cx - 370, 88, 740, 578, 18);
    ctx.fillStyle = "rgba(11, 22, 28, 0.95)";
    ctx.fill();
    ctx.strokeStyle = "rgba(94, 234, 212, 0.4)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#5eead4";
    ctx.font = "700 28px 'Segoe UI', sans-serif";
    ctx.fillText("How to Play — Starter Guide", cx, 146);

    const lines = [
      ["Shafts & Rails", "Four vertical altitude shafts linked by horizontal brass rails."],
      ["Nodes", "Click any node or use Arrow / WASD keys to focus a relay or collector."],
      ["Pigment States", "Press 1–4 or click bottom pills to match a node's pigment color."],
      ["Resources", "Track Pressure, Pigment, Reading (goal), and Integrity in the top bar."],
      ["Predator Alerts", "Red sweep bands flag active threats moving across shafts."],
      ["Pause / States", "Press P or Esc to pause. Starter keys: V (Victory), G (Game Over)."],
    ];

    lines.forEach(([title, body], idx) => {
      const y = 212 + idx * 50;
      ctx.textAlign = "left";
      ctx.fillStyle = "#fbbf24";
      ctx.font = "600 15px 'Segoe UI', sans-serif";
      ctx.fillText(title, cx - 310, y);

      ctx.fillStyle = "#d5e4e0";
      ctx.font = "14px 'Segoe UI', sans-serif";
      ctx.fillText(body, cx - 165, y);
    });

    drawButtons(uiButtons.tutorial);
  }

  function drawCenteredModal({ title, subtitle, accentColor, buttons }) {
    drawWorld();
    drawHud();
    drawOverlayBackdrop(0.7);
    const cx = GAME_META.virtualWidth / 2;

    drawRoundedRect(cx - 280, 210, 560, 325, 16);
    ctx.fillStyle = "rgba(10, 20, 26, 0.94)";
    ctx.fill();
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = accentColor;
    ctx.font = "700 34px 'Segoe UI', sans-serif";
    ctx.fillText(title, cx, 266);

    ctx.fillStyle = "#d6e5e1";
    ctx.font = "16px 'Segoe UI', sans-serif";
    ctx.fillText(subtitle, cx, 308);

    drawButtons(buttons);
  }

  function render() {
    ctx.save();
    ctx.setTransform(game.viewport.dpr, 0, 0, game.viewport.dpr, 0, 0);

    drawBackground();

    switch (game.state) {
      case GAME_STATES.MENU:
        drawMenu();
        break;
      case GAME_STATES.TUTORIAL:
        drawTutorial();
        break;
      case GAME_STATES.PLAYING:
        drawWorld();
        drawHud();
        break;
      case GAME_STATES.PAUSED:
        drawCenteredModal({
          title: "Paused",
          subtitle: "Simulation suspended. Resume when ready.",
          accentColor: "#fbbf24",
          buttons: uiButtons.paused,
        });
        break;
      case GAME_STATES.VICTORY:
        drawCenteredModal({
          title: "Victory",
          subtitle: `Hypsometer calibrated to ${Math.round(game.resources.reading)}% reading!`,
          accentColor: "#34d399",
          buttons: uiButtons.victory,
        });
        break;
      case GAME_STATES.GAME_OVER:
        drawCenteredModal({
          title: "Game Over",
          subtitle: "Rig integrity breached during thermal sweep.",
          accentColor: "#fb7185",
          buttons: uiButtons.game_over,
        });
        break;
      default:
        drawMenu();
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Animation Loop
  // ---------------------------------------------------------------------------

  function frame(timestamp) {
    if (!game.lastTimestamp) {
      game.lastTimestamp = timestamp;
    }
    const rawDt = (timestamp - game.lastTimestamp) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), GAME_META.maxDeltaSeconds);
    game.lastTimestamp = timestamp;

    update(dt);
    render();
    game.rafId = window.requestAnimationFrame(frame);
  }

  function init() {
    buildWorldLayout();
    resizeCanvas();
    bindEvents();
    canvas.focus({ preventScroll: true });
    game.rafId = window.requestAnimationFrame(frame);
  }

  init();
})();
