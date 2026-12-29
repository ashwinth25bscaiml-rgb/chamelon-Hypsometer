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

  const SHIFT_CONFIG = Object.freeze({
    resourceCost: 8,         // Pigment resource consumed per shift
    chargeGain: 0.2,         // Charge added to node on successful shift
    animationDuration: 0.38, // Seconds for shift ripple animation
  });

  const RESOURCE_CONFIG = Object.freeze({
    maxPigment: 100,
    shiftCost: 8,            // Boil energy consumed by pigment shift
    moveCost: 4,             // Boil energy consumed by vertical node transfer
    measureCost: 6,          // Boil energy consumed by manual measurement pulse
    sapCollectGain: 18,      // Energy gained by clicking a glowing sap pool
    sapCooldown: 4.0,        // Seconds before the same sap pool refills
    safeRechargeRate: 3.2,   // Passive boil recharge/sec when on a safe shaft
  });

  const PREDATOR_CONFIG = Object.freeze({
    hiddenDuration: 5.5,
    warningDuration: 2.8,
    activeDuration: 4.2,
    activeCostMultiplier: 1.5, // Resource cost surcharge on watched shafts during active window
  });

  // ---------------------------------------------------------------------------
  // Reusable Data Structure Factories
  // ---------------------------------------------------------------------------

  function createResources(overrides = {}) {
    return {
      pressure: 100,       // Boiler / hypsometer steam pressure (0..100)
      pigment: 60,         // Current boil / pigment energy
      maxPigment: RESOURCE_CONFIG.maxPigment,
      reading: 0,          // Hypsometer altitude calibration progress (0..100)
      integrity: 100,      // Rig hull / stealth integrity (0..100)
      targetReading: 100,  // Threshold for victory
      ...overrides,
    };
  }

  function consumeBoilEnergy(cost, actionLabel) {
    if (game.resources.pigment < cost) {
      game.statusMessage = `Insufficient boil energy for ${actionLabel} (need ${cost}, have ${Math.floor(game.resources.pigment)}/${game.resources.maxPigment}). Click a glowing sap pool!`;
      return false;
    }
    game.resources.pigment = Math.max(0, game.resources.pigment - cost);
    return true;
  }

  function rechargeBoilEnergy(amount, sourceLabel) {
    const before = game.resources.pigment;
    game.resources.pigment = Math.min(game.resources.maxPigment, before + amount);
    const gained = Math.round(game.resources.pigment - before);
    if (gained > 0 && sourceLabel) {
      game.statusMessage = `Recharged +${gained} boil energy from ${sourceLabel} (${Math.round(game.resources.pigment)}/${game.resources.maxPigment}).`;
    }
    return gained;
  }

  function createShaft({ id, label, x, width, topY, bottomY, altitudeMeters, lanes = 1 }) {
    return {
      id,
      label,
      x,
      width,
      topY,
      bottomY,
      altitudeMeters,
      lanes,             // Flexible lane count (1 for Level 1, 2 for Level 2)
      railIds: [],
      highlighted: false,
    };
  }

  function createRail({
    id,
    shaftId,
    lane = 0,
    fromX,
    fromY,
    toX,
    toY,
    orientation = "horizontal",
    allowedPositions = [],
  }) {
    return {
      id,
      shaftId,
      lane,
      fromX,
      fromY,
      toX,
      toY,
      orientation,
      allowedPositions,  // Array of { slot, x, y } valid stops along this rail
      occupiedNodeIds: [], // Tracked via syncRailOccupancy()
      active: false,
    };
  }

  function createNode({
    id,
    shaftId,
    railId = null,
    lane = 0,
    verticalPosition = 0,
    label,
    x,
    y,
    radius = 22,
    pigmentId = "VERDANT",
    type = "collector",
    movementStatus = "idle",
    resourceValue = 10,
  }) {
    return {
      id,
      shaftId,
      railId,
      lane,
      verticalPosition,  // Slot index along the rail (0 = top, 1 = mid, 2 = bottom)
      label,
      x,
      y,
      targetY: y,        // Smooth snap destination along vertical rail
      radius,
      pigmentId,
      type,              // "collector" | "relay" | "hypsometer"
      movementStatus,    // "idle" | "moving" | "locked"
      resourceValue,     // Resource yield when synced/collected
      charge: 0.5,       // Normalized 0..1 charge state
      shiftAnim: {
        active: false,
        elapsed: 0,
        duration: SHIFT_CONFIG.animationDuration,
        fromPigmentId: pigmentId,
        toPigmentId: pigmentId,
      },
      hovered: false,
      selected: false,
    };
  }

  function syncRailOccupancy() {
    for (const rail of game.rails) {
      rail.occupiedNodeIds = [];
    }
    for (const node of game.nodes) {
      const rail = game.rails.find((r) => r.id === node.railId);
      if (rail && !rail.occupiedNodeIds.includes(node.id)) {
        rail.occupiedNodeIds.push(node.id);
      }
    }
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
    draggingNodeId: null,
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
    lastShift: null, // { nodeLabel, fromId, toId, cost }
    statusMessage: "Ready. Select a shaft node or press 1–4 to shift pigment.",
    resources: createResources(),
    shafts: [],
    rails: [],
    nodes: [],
    predatorAlerts: [],
    predatorEyes: [],
    conflictState: {
      active: false,
      railId: null,
      nodeIds: [],
      message: "",
      remaining: 0,
      penaltyCooldown: 0,
    },
    hypsometer: {
      minMeters: 1000,
      maxMeters: 3400,
      targetElevation: 2400,
      currentElevation: 1200,
      displayElevation: 1200,
      selectedShaftLabel: "SHAFT A",
      calibrationState: "OFFSET", // "OFFSET" | "NEAR" | "CALIBRATED"
      measurementStatus: "ALIGNED",
    },
    environment: {
      leaves: [],
      flowers: [],
      branches: [],
      vines: [],
      sapPools: [],
      spores: [],
      fireflies: [],
    },
    viewport: {
      scale: 1,
      dpr: 1,
    },
  };

  // ---------------------------------------------------------------------------
  // Chromatic Jungle Environment Builders
  // ---------------------------------------------------------------------------

  function pseudoRandom(seed) {
    const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function buildJungleEnvironment() {
    const w = GAME_META.virtualWidth;
    const h = GAME_META.virtualHeight;

    // Twisting background branches framing the upper and lower canopy
    const branches = [
      { x0: -20, y0: 118, cx1: 240, cy1: 162, cx2: 430, cy2: 96, x1: 690, y1: 140, width: 16 },
      { x0: w + 20, y0: 132, cx1: 1020, cy1: 175, cx2: 830, cy2: 102, x1: 580, y1: 146, width: 14 },
      { x0: -20, y0: 565, cx1: 210, cy1: 525, cx2: 490, cy2: 610, x1: 760, y1: 575, width: 18 },
      { x0: w + 20, y0: 548, cx1: 1040, cy1: 515, cx2: 820, cy2: 602, x1: 560, y1: 582, width: 16 },
    ];

    // Tall vertical vine strands framing the shafts (kept outside shaft centers)
    const vineXs = [48, 92, 128, 330, 362, 386, 592, 624, 648, 852, 886, 910, 1118, 1168, 1226];
    const vines = vineXs.map((vx, i) => ({
      x: vx,
      topY: 66,
      bottomY: 626,
      phase: pseudoRandom(i + 1) * Math.PI * 2,
      sway: 6 + pseudoRandom(i + 11) * 10,
      width: 2 + pseudoRandom(i + 21) * 3.5,
      hueColor: i % 3 === 0 ? "#1f6f5b" : i % 3 === 1 ? "#2b8a67" : "#1a5649",
    }));

    // Layered leaves along edges and between shafts
    const leafColors = ["#15803d", "#0f766e", "#16a34a", "#0d9488", "#65a30d", "#115e59"];
    const leaves = [];
    const anchorXs = [36, 86, 120, 355, 616, 876, 1132, 1188, 1244];
    anchorXs.forEach((ax, aIdx) => {
      for (let j = 0; j < 6; j++) {
        const seed = aIdx * 31 + j * 7 + 3;
        leaves.push({
          x: ax + (pseudoRandom(seed) - 0.5) * 44,
          y: 105 + j * 82 + (pseudoRandom(seed + 1) - 0.5) * 34,
          size: 18 + pseudoRandom(seed + 2) * 18,
          angle: (pseudoRandom(seed + 3) - 0.5) * 1.4,
          swaySpeed: 0.7 + pseudoRandom(seed + 4) * 0.9,
          swayAmp: 0.08 + pseudoRandom(seed + 5) * 0.09,
          phase: pseudoRandom(seed + 6) * Math.PI * 2,
          color: leafColors[Math.floor(pseudoRandom(seed + 7) * leafColors.length)],
        });
      }
    });

    // Chromatic flowers tucked along canopy edges (never over nodes)
    const flowerPalettes = [
      { petal: "#f472b6", center: "#fde047" },
      { petal: "#fb923c", center: "#fef08a" },
      { petal: "#a78bfa", center: "#f9a8d4" },
      { petal: "#38bdf8", center: "#fde68a" },
      { petal: "#fb7185", center: "#fef9c3" },
    ];
    const flowers = [
      { x: 66, y: 188, r: 9 },
      { x: 112, y: 422, r: 10 },
      { x: 358, y: 264, r: 8 },
      { x: 368, y: 518, r: 9 },
      { x: 618, y: 196, r: 9 },
      { x: 622, y: 468, r: 8 },
      { x: 878, y: 312, r: 10 },
      { x: 882, y: 540, r: 9 },
      { x: 1164, y: 214, r: 10 },
      { x: 1218, y: 454, r: 11 },
      { x: 1142, y: 556, r: 9 },
    ].map((f, i) => ({
      ...f,
      ...flowerPalettes[i % flowerPalettes.length],
      phase: pseudoRandom(i + 50) * Math.PI * 2,
    }));

    // Glowing sap pools beneath each shaft (clickable recharge sources)
    const sapColors = ["#2dd4bf", "#facc15", "#38bdf8", "#f472b6"];
    const sapPools = game.shafts.map((shaft, i) => ({
      id: `sap_${shaft.id}`,
      shaftId: shaft.id,
      x: shaft.x + shaft.width / 2,
      y: shaft.bottomY + 10,
      rx: shaft.width * 0.48,
      ry: 13,
      color: sapColors[i % sapColors.length],
      phase: i * 1.4,
      cooldown: 0,
    }));

    // Drifting spores (soft, small, non-intrusive)
    const spores = Array.from({ length: 28 }, (_, i) => ({
      x: pseudoRandom(i * 5 + 1) * w,
      y: 80 + pseudoRandom(i * 5 + 2) * (h - 170),
      r: 1.5 + pseudoRandom(i * 5 + 3) * 2.2,
      vy: 6 + pseudoRandom(i * 5 + 4) * 10,
      driftAmp: 10 + pseudoRandom(i * 5 + 5) * 14,
      phase: pseudoRandom(i * 5 + 6) * Math.PI * 2,
      alpha: 0.2 + pseudoRandom(i * 5 + 7) * 0.25,
      color: i % 2 === 0 ? "#a7f3d0" : "#fde68a",
    }));

    // Firefly-like particles
    const fireflies = Array.from({ length: 16 }, (_, i) => ({
      x: pseudoRandom(i * 9 + 100) * w,
      y: 100 + pseudoRandom(i * 9 + 101) * (h - 200),
      r: 2 + pseudoRandom(i * 9 + 102) * 2,
      speedX: (pseudoRandom(i * 9 + 103) - 0.5) * 16,
      speedY: (pseudoRandom(i * 9 + 104) - 0.5) * 10,
      phase: pseudoRandom(i * 9 + 105) * Math.PI * 2,
      color: i % 3 === 0 ? "#bef264" : i % 3 === 1 ? "#67e8f9" : "#fcd34d",
    }));

    game.environment = { leaves, flowers, branches, vines, sapPools, spores, fireflies };
  }

  function buildPredatorEyes() {
    const specs = [
      { id: "eye_a", shaftId: "shaft_a", x: 96, y: 248, initialState: "hidden", timer: 4.0 },
      { id: "eye_b", shaftId: "shaft_b", x: 356, y: 382, initialState: "warning", timer: 2.4 },
      { id: "eye_c", shaftId: "shaft_c", x: 616, y: 266, initialState: "hidden", timer: 6.2 },
      { id: "eye_d", shaftId: "shaft_d", x: 876, y: 422, initialState: "hidden", timer: 8.5 },
    ];
    game.predatorEyes = specs.map((s) => ({
      ...s,
      state: s.initialState, // "hidden" | "warning" | "active"
      duration:
        s.initialState === "warning"
          ? PREDATOR_CONFIG.warningDuration
          : PREDATOR_CONFIG.hiddenDuration,
      remaining: s.timer,
    }));
  }

  function isShaftUnderPredatorWatch(shaftId) {
    return game.predatorEyes.some((e) => e.shaftId === shaftId && e.state === "active");
  }

  function updatePredatorEyes(dt) {
    for (const eye of game.predatorEyes) {
      eye.remaining -= dt;
      if (eye.remaining > 0) continue;

      if (eye.state === "hidden") {
        eye.state = "warning";
        eye.duration = PREDATOR_CONFIG.warningDuration;
        eye.remaining = PREDATOR_CONFIG.warningDuration;
      } else if (eye.state === "warning") {
        eye.state = "active";
        eye.duration = PREDATOR_CONFIG.activeDuration;
        eye.remaining = PREDATOR_CONFIG.activeDuration;
      } else {
        eye.state = "hidden";
        eye.duration = PREDATOR_CONFIG.hiddenDuration;
        eye.remaining = PREDATOR_CONFIG.hiddenDuration;
      }
    }
  }

  function updateJungleEnvironment(dt) {
    const env = game.environment;
    const w = GAME_META.virtualWidth;
    const h = GAME_META.virtualHeight;

    for (const s of env.spores) {
      s.y -= s.vy * dt;
      if (s.y < 74) {
        s.y = h - 102;
        s.x = (s.x + 173) % w;
      }
    }

    for (const f of env.fireflies) {
      f.x += f.speedX * dt;
      f.y += f.speedY * dt + Math.sin(game.time * 1.4 + f.phase) * 8 * dt;
      if (f.x < 10) f.x = w - 10;
      if (f.x > w - 10) f.x = 10;
      if (f.y < 82) f.y = h - 108;
      if (f.y > h - 108) f.y = 82;
    }

    for (const pool of env.sapPools) {
      if (pool.cooldown > 0) {
        pool.cooldown = Math.max(0, pool.cooldown - dt);
      }
    }
  }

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
      const vRailId = `rail_v_${shaft.id}_lane0`;
      const allowedPositions = midYs.map((ny, slot) => ({ slot, x: cx, y: ny }));

      // Vertical spine rail inside each shaft (lane 0; Level 2 can add lane 1)
      rails.push(
        createRail({
          id: vRailId,
          shaftId: shaft.id,
          lane: 0,
          fromX: cx,
          fromY: shaft.topY + 34,
          toX: cx,
          toY: shaft.bottomY - 34,
          orientation: "vertical",
          allowedPositions,
        })
      );
      shaft.railIds.push(vRailId);

      // Horizontal bridge rails connecting adjacent shafts
      if (sIdx < game.shafts.length - 1) {
        const nextShaft = game.shafts[sIdx + 1];
        const nextCx = nextShaft.x + nextShaft.width / 2;
        const bridgeY = midYs[sIdx % midYs.length];
        const hRailId = `rail_h_${sIdx}`;
        rails.push(
          createRail({
            id: hRailId,
            shaftId: shaft.id,
            lane: 0,
            fromX: cx,
            fromY: bridgeY,
            toX: nextCx,
            toY: bridgeY,
            orientation: "horizontal",
            allowedPositions: [
              { slot: 0, x: cx, y: bridgeY },
              { slot: 1, x: nextCx, y: bridgeY },
            ],
          })
        );
      }

      // Nodes inside each shaft
      midYs.forEach((ny, nIdx) => {
        const isHypsometer = sIdx === 3 && nIdx === 0;
        const type = isHypsometer ? "hypsometer" : nIdx === 1 ? "relay" : "collector";
        const resourceValue = isHypsometer ? 25 : nIdx === 1 ? 15 : 10;
        nodes.push(
          createNode({
            id: `node_${sIdx}_${nIdx}`,
            shaftId: shaft.id,
            railId: vRailId,
            lane: 0,
            verticalPosition: nIdx,
            label: isHypsometer ? "HYP" : `${String.fromCharCode(65 + sIdx)}${nIdx + 1}`,
            x: cx,
            y: ny,
            radius: isHypsometer ? 27 : 22,
            pigmentId: pigments[(sIdx + nIdx) % pigments.length],
            type,
            movementStatus: isHypsometer ? "locked" : "idle",
            resourceValue,
          })
        );
      });
    });

    game.rails = rails;
    game.nodes = nodes;
    syncRailOccupancy();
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

    buildJungleEnvironment();
    buildPredatorEyes();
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

  function findRailPigmentConflict(railId, candidatePigmentId, excludeNodeId = null) {
    if (!railId || !candidatePigmentId) return null;
    for (const other of game.nodes) {
      if (other.id === excludeNodeId) continue;
      if (other.railId === railId && other.pigmentId === candidatePigmentId) {
        return other;
      }
    }
    return null;
  }

  function triggerConflictHighlight(railId, nodeIds, message, duration = 2.6) {
    game.conflictState = {
      ...game.conflictState,
      active: true,
      railId,
      nodeIds,
      message,
      remaining: duration,
    };
    game.statusMessage = message;
  }

  function validateAllRailSafety() {
    for (const rail of game.rails) {
      const seen = new Map();
      for (const node of game.nodes) {
        if (node.railId !== rail.id) continue;
        if (seen.has(node.pigmentId)) {
          const other = seen.get(node.pigmentId);
          triggerConflictHighlight(
            rail.id,
            [other.id, node.id],
            `SAFETY VIOLATION: ${other.label} & ${node.label} share ${PIGMENT_STATES[node.pigmentId].label} on the same rail!`,
            2.5
          );
          if (game.conflictState.penaltyCooldown <= 0) {
            game.resources.integrity = Math.max(0, game.resources.integrity - 12);
            game.conflictState.penaltyCooldown = 2.0;
          }
          return false;
        }
        seen.set(node.pigmentId, node);
      }
    }
    return true;
  }

  function validatePigmentShift(node, targetPigmentId) {
    if (!node) {
      return { ok: false, reason: "No node selected." };
    }
    if (!PIGMENT_STATES[targetPigmentId]) {
      return { ok: false, reason: "Invalid pigment state." };
    }
    if (node.movementStatus === "locked") {
      return { ok: false, reason: `${node.label} is LOCKED and cannot shift.` };
    }
    if (node.movementStatus === "moving") {
      return { ok: false, reason: `${node.label} is moving. Wait until idle.` };
    }
    if (node.shiftAnim && node.shiftAnim.active) {
      return { ok: false, reason: `${node.label} is mid-shift.` };
    }
    if (node.pigmentId === targetPigmentId) {
      return { ok: false, reason: `${node.label} is already ${PIGMENT_STATES[targetPigmentId].label}.` };
    }
    // Central safety rule: no two nodes with identical pigment on the same rail
    const conflict = findRailPigmentConflict(node.railId, targetPigmentId, node.id);
    if (conflict) {
      triggerConflictHighlight(
        node.railId,
        [node.id, conflict.id],
        `BLOCKED: ${conflict.label} already holds ${PIGMENT_STATES[targetPigmentId].label} on this rail!`
      );
      return { ok: false, reason: `${conflict.label} already holds ${PIGMENT_STATES[targetPigmentId].label} on this rail.` };
    }
    if (game.resources.pigment < SHIFT_CONFIG.resourceCost) {
      return {
        ok: false,
        reason: `Need ${SHIFT_CONFIG.resourceCost}% pigment to shift (have ${Math.round(game.resources.pigment)}%).`,
      };
    }
    return { ok: true, reason: "" };
  }

  function shiftSelectedNodePigment(targetPigmentId) {
    const node = game.nodes[game.selectedNodeIndex];
    const check = validatePigmentShift(node, targetPigmentId);
    if (!check.ok) {
      game.statusMessage = `Shift blocked: ${check.reason}`;
      return false;
    }

    const fromId = node.pigmentId;
    const fromLabel = PIGMENT_STATES[fromId].label;
    const toLabel = PIGMENT_STATES[targetPigmentId].label;

    // Consume configurable resource cost (with predator-watch surcharge if active)
    const watched = isShaftUnderPredatorWatch(node.shaftId);
    const effectiveCost = watched
      ? Math.ceil(SHIFT_CONFIG.resourceCost * PREDATOR_CONFIG.activeCostMultiplier)
      : SHIFT_CONFIG.resourceCost;
    if (!consumeBoilEnergy(effectiveCost, watched ? "watched pigment shift" : "pigment shift")) {
      return false;
    }
    node.pigmentId = targetPigmentId;
    node.charge = Math.min(1, node.charge + SHIFT_CONFIG.chargeGain);
    node.shiftAnim = {
      active: true,
      elapsed: 0,
      duration: SHIFT_CONFIG.animationDuration,
      fromPigmentId: fromId,
      toPigmentId: targetPigmentId,
    };

    game.activePigmentId = targetPigmentId;
    game.lastShift = {
      nodeLabel: node.label,
      fromId,
      toId: targetPigmentId,
      cost: effectiveCost,
    };

    // Update hypsometer immediately for responsive feedback
    updateHypsometerState(0.016);
    game.statusMessage = `Shifted ${node.label}: ${fromLabel} → ${toLabel} (-${effectiveCost}% boil${watched ? " • PREDATOR WATCH!" : ""})`;
    return true;
  }

  function cycleSelectedNodePigment() {
    const node = game.nodes[game.selectedNodeIndex];
    if (!node) return false;
    const currentIdx = PIGMENT_ORDER.indexOf(node.pigmentId);
    const nextPigmentId = PIGMENT_ORDER[(currentIdx + 1) % PIGMENT_ORDER.length];
    return shiftSelectedNodePigment(nextPigmentId);
  }

  function getNodeElevation(node) {
    const shaft = game.shafts.find((s) => s.id === node.shaftId);
    const base = shaft ? shaft.altitudeMeters : 1200;
    // Higher nodes in the shaft sit at higher elevation steps
    const tierOffset = node.y < 300 ? 300 : node.y < 430 ? 150 : 0;
    return base + tierOffset;
  }

  function updateHypsometerState(dt) {
    const h = game.hypsometer;
    const node = game.nodes[game.selectedNodeIndex];
    if (!node) return;

    const shaft = game.shafts.find((s) => s.id === node.shaftId);
    h.selectedShaftLabel = shaft ? shaft.label : "SHAFT A";
    h.currentElevation = getNodeElevation(node);
    h.displayElevation += (h.currentElevation - h.displayElevation) * Math.min(1, dt * 8);

    const delta = Math.abs(h.targetElevation - h.currentElevation);
    const pigmentMatched = node.pigmentId === game.activePigmentId;

    if (delta === 0 && pigmentMatched) {
      h.calibrationState = "CALIBRATED";
      h.measurementStatus = "TARGET LOCKED";
    } else if (delta <= 250) {
      h.calibrationState = "NEAR";
      h.measurementStatus = pigmentMatched ? "CLOSE • SYNC" : "SHIFT PIGMENT";
    } else {
      h.calibrationState = "OFFSET";
      h.measurementStatus = h.currentElevation < h.targetElevation ? "RAISE SHAFT" : "LOWER SHAFT";
    }
  }

  function syncSelectedNode() {
    game.nodes.forEach((node, idx) => {
      node.selected = idx === game.selectedNodeIndex;
    });
    updateHypsometerState(0.016);
  }

  function moveNodeToRailSlot(node, targetSlot) {
    if (!node) return false;
    if (node.movementStatus === "locked") {
      game.statusMessage = `${node.label} is LOCKED and cannot move.`;
      return false;
    }
    const rail = game.rails.find((r) => r.id === node.railId);
    if (!rail || rail.allowedPositions.length === 0) {
      game.statusMessage = `${node.label} has no vertical rail slots.`;
      return false;
    }

    const clampedSlot = Math.max(0, Math.min(rail.allowedPositions.length - 1, targetSlot));
    const slotInfo = rail.allowedPositions[clampedSlot];
    if (!slotInfo) return false;

    if (clampedSlot !== node.verticalPosition) {
      const watched = isShaftUnderPredatorWatch(node.shaftId);
      const effectiveMoveCost = watched
        ? Math.ceil(RESOURCE_CONFIG.moveCost * PREDATOR_CONFIG.activeCostMultiplier)
        : RESOURCE_CONFIG.moveCost;
      if (!consumeBoilEnergy(effectiveMoveCost, watched ? "watched node transfer" : "node transfer")) {
        return false;
      }
    }

    node.verticalPosition = clampedSlot;
    node.targetY = slotInfo.y;
    node.movementStatus = "moving";
    syncRailOccupancy();

    // Calculate measured elevation & delta against target
    const elev = getNodeElevation({ ...node, y: slotInfo.y });
    const delta = game.hypsometer.targetElevation - elev;
    if (delta === 0) {
      game.resources.reading = Math.min(
        game.resources.targetReading,
        game.resources.reading + 8
      );
      game.statusMessage = `${node.label} snapped to ${elev}m — TARGET HEIGHT REACHED! (+8% reading)`;
    } else {
      game.statusMessage = `${node.label} moved to ${elev}m (${delta > 0 ? "+" : ""}${delta}m from target).`;
    }
    updateHypsometerState(0.016);
    return true;
  }

  function performMeasurementAction() {
    if (!consumeBoilEnergy(RESOURCE_CONFIG.measureCost, "hypsometer measurement")) {
      return false;
    }
    const node = game.nodes[game.selectedNodeIndex];
    const elev = node ? getNodeElevation(node) : 0;
    const delta = Math.abs(game.hypsometer.targetElevation - elev);
    const gain = delta === 0 ? 12 : delta <= 250 ? 6 : 3;
    game.resources.reading = Math.min(game.resources.targetReading, game.resources.reading + gain);
    game.statusMessage = `Measured ${node ? node.label : "node"} at ${elev}m (-${RESOURCE_CONFIG.measureCost} boil, +${gain}% reading).`;
    return true;
  }

  function moveSelectedNodeStep(deltaSlot) {
    const node = game.nodes[game.selectedNodeIndex];
    if (!node) return false;
    return moveNodeToRailSlot(node, node.verticalPosition + deltaSlot);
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
      if (key === "1") shiftSelectedNodePigment("VERDANT");
      if (key === "2") shiftSelectedNodePigment("AMBER");
      if (key === "3") shiftSelectedNodePigment("COBALT");
      if (key === "4") shiftSelectedNodePigment("CRIMSON");
      if (key === "e" || key === "c") cycleSelectedNodePigment();
      if (key === "m") performMeasurementAction();

      if (key === "arrowright" || key === "d" || key === "tab") {
        event.preventDefault();
        selectNode(game.selectedNodeIndex + 1);
      }
      if (key === "arrowleft" || key === "a") selectNode(game.selectedNodeIndex - 1);
      if (key === "arrowup" || key === "w") moveSelectedNodeStep(-1);
      if (key === "arrowdown" || key === "s") moveSelectedNodeStep(1);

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
      // Active node drag along its vertical rail
      if (input.draggingNodeId) {
        const dragNode = game.nodes.find((n) => n.id === input.draggingNodeId);
        const rail = dragNode ? game.rails.find((r) => r.id === dragNode.railId) : null;
        if (dragNode && rail && rail.allowedPositions.length > 0) {
          const minY = rail.allowedPositions[0].y;
          const maxY = rail.allowedPositions[rail.allowedPositions.length - 1].y;
          dragNode.y = Math.max(minY, Math.min(maxY, pos.y));
          dragNode.targetY = dragNode.y;
          dragNode.movementStatus = "moving";
          updateHypsometerState(0.016);
        }
        return;
      }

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
          shiftSelectedNodePigment(PIGMENT_ORDER[i]);
          return;
        }
      }

      // Clickable glowing sap pools (boil energy recharge source)
      for (const pool of game.environment.sapPools) {
        const dx = (pos.x - pool.x) / (pool.rx * 0.95);
        const dy = (pos.y - pool.y) / (pool.ry * 1.45);
        if (dx * dx + dy * dy <= 1) {
          if (pool.cooldown > 0) {
            game.statusMessage = `Sap pool refilling (${Math.ceil(pool.cooldown)}s remaining).`;
          } else {
            pool.cooldown = RESOURCE_CONFIG.sapCooldown;
            rechargeBoilEnergy(RESOURCE_CONFIG.sapCollectGain, "glowing sap pool");
          }
          return;
        }
      }

      // Clickable & draggable shaft nodes
      for (let i = 0; i < game.nodes.length; i++) {
        const node = game.nodes[i];
        if (pointInCircle(pos.x, pos.y, node.x, node.y, node.radius + 6)) {
          selectNode(i);
          if (node.movementStatus !== "locked") {
            input.draggingNodeId = node.id;
          }
          if (node.pigmentId === game.activePigmentId) {
            node.charge = Math.min(1, node.charge + 0.15);
            game.resources.reading = Math.min(
              game.resources.targetReading,
              game.resources.reading + 4
            );
            game.statusMessage = `Selected ${node.label} (drag vertically or press W/S to move).`;
          } else {
            game.statusMessage = `Selected ${node.label} — drag or press ↑/↓ to slide, 1–4 to shift pigment.`;
          }
          return;
        }
      }
    }
  }

  function handleMouseUp() {
    if (!input.draggingNodeId) return;
    const node = game.nodes.find((n) => n.id === input.draggingNodeId);
    input.draggingNodeId = null;

    if (!node) return;
    const rail = game.rails.find((r) => r.id === node.railId);
    if (!rail || rail.allowedPositions.length === 0) {
      node.movementStatus = "idle";
      return;
    }

    // Snap to nearest allowed elevation slot on the vertical rail
    let bestSlot = 0;
    let bestDist = Infinity;
    rail.allowedPositions.forEach((p, idx) => {
      const d = Math.abs(node.y - p.y);
      if (d < bestDist) {
        bestDist = d;
        bestSlot = idx;
      }
    });
    moveNodeToRailSlot(node, bestSlot);
  }

  function bindEvents() {
    window.addEventListener("resize", resizeCanvas);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("mouseup", handleMouseUp);
    canvas.addEventListener("mousemove", handleMouseMove);
    canvas.addEventListener("mouseleave", handleMouseLeave);
    canvas.addEventListener("mousedown", handleMouseDown);
  }

  // ---------------------------------------------------------------------------
  // Simulation Update
  // ---------------------------------------------------------------------------

  function update(dt) {
    game.time += dt;
    updateJungleEnvironment(dt);

    if (game.state !== GAME_STATES.PLAYING) {
      return;
    }

    updatePredatorEyes(dt);
    updateHypsometerState(dt);

    // Update safety conflict highlight timers & re-validate rail occupancy
    if (game.conflictState.penaltyCooldown > 0) {
      game.conflictState.penaltyCooldown = Math.max(0, game.conflictState.penaltyCooldown - dt);
    }
    if (game.conflictState.active) {
      game.conflictState.remaining -= dt;
      if (game.conflictState.remaining <= 0) {
        game.conflictState.active = false;
        game.conflictState.railId = null;
        game.conflictState.nodeIds = [];
      }
    }
    validateAllRailSafety();

    // Gentle passive boil recharge when the selected node is on a safe shaft
    const activeNode = game.nodes[game.selectedNodeIndex];
    const onAlertedShaft = activeNode && game.predatorAlerts.some((a) => a.active && a.shaftId === activeNode.shaftId);
    if (!onAlertedShaft && game.resources.pigment < game.resources.maxPigment) {
      game.resources.pigment = Math.min(
        game.resources.maxPigment,
        game.resources.pigment + RESOURCE_CONFIG.safeRechargeRate * dt
      );
    }

    // Gentle placeholder pulsing, vertical rail snapping & shift animations
    for (const node of game.nodes) {
      const target = node.selected ? 0.85 : 0.45 + 0.15 * Math.sin(game.time * 1.8 + node.x * 0.02);
      node.charge += (target - node.charge) * Math.min(1, dt * 1.5);

      if (input.draggingNodeId !== node.id && node.movementStatus === "moving") {
        const dy = node.targetY - node.y;
        if (Math.abs(dy) < 1.2) {
          node.y = node.targetY;
          node.movementStatus = "idle";
        } else {
          node.y += dy * Math.min(1, dt * 14);
        }
      }

      if (node.shiftAnim && node.shiftAnim.active) {
        node.shiftAnim.elapsed += dt;
        if (node.shiftAnim.elapsed >= node.shiftAnim.duration) {
          node.shiftAnim.active = false;
          node.shiftAnim.elapsed = 0;
        }
      }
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

  function drawJungleSkyLayer() {
    const w = GAME_META.virtualWidth;
    const h = GAME_META.virtualHeight;

    // Vivid yet controlled chromatic jungle twilight sky gradient
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#0b2230");
    grad.addColorStop(0.32, "#123b3f");
    grad.addColorStop(0.7, "#11332c");
    grad.addColorStop(1, "#0a1c19");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle warm sunlit shafts filtering through the upper canopy
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const bx = 140 + i * 310 + Math.sin(game.time * 0.25 + i) * 18;
      const beam = ctx.createLinearGradient(bx, 60, bx + 160, h);
      beam.addColorStop(0, "rgba(186, 248, 224, 0.08)");
      beam.addColorStop(0.55, "rgba(253, 224, 71, 0.03)");
      beam.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(bx - 30, 0);
      ctx.lineTo(bx + 110, 0);
      ctx.lineTo(bx + 260, h);
      ctx.lineTo(bx + 40, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawDistantFoliageLayer() {
    const w = GAME_META.virtualWidth;
    const h = GAME_META.virtualHeight;

    ctx.save();
    // Far teal-indigo canopy mounds
    ctx.fillStyle = "rgba(13, 52, 54, 0.55)";
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 160) {
      const cy = 220 + Math.sin(x * 0.008 + 1.1) * 48;
      ctx.quadraticCurveTo(x + 80, cy - 36, x + 160, cy + 12);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Soft distant vertical trunks
    ctx.fillStyle = "rgba(10, 38, 36, 0.48)";
    const trunkXs = [24, 210, 512, 770, 1060, 1210];
    trunkXs.forEach((tx, idx) => {
      const tw = 22 + (idx % 2) * 14;
      ctx.fillRect(tx, 70, tw, h - 140);
    });
    ctx.restore();
  }

  function drawJungleBranchesAndVinesLayer() {
    const env = game.environment;

    ctx.save();
    // Twisting branches
    ctx.lineCap = "round";
    for (const b of env.branches) {
      ctx.beginPath();
      ctx.moveTo(b.x0, b.y0);
      ctx.bezierCurveTo(b.cx1, b.cy1, b.cx2, b.cy2, b.x1, b.y1);
      ctx.lineWidth = b.width;
      ctx.strokeStyle = "#1c3329";
      ctx.stroke();

      ctx.lineWidth = Math.max(2, b.width * 0.25);
      ctx.strokeStyle = "rgba(74, 222, 128, 0.16)";
      ctx.stroke();
    }

    // Tall vertical vine strands with gentle sway
    for (const v of env.vines) {
      const swayOffset = Math.sin(game.time * 0.9 + v.phase) * v.sway;
      ctx.beginPath();
      ctx.moveTo(v.x, v.topY);
      ctx.quadraticCurveTo(
        v.x + swayOffset,
        (v.topY + v.bottomY) * 0.5,
        v.x + swayOffset * 0.35,
        v.bottomY
      );
      ctx.lineWidth = v.width;
      ctx.strokeStyle = v.hueColor;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawJungleLeavesAndFlowersLayer() {
    const env = game.environment;

    // Gently swaying layered leaves
    ctx.save();
    for (const leaf of env.leaves) {
      const sway = Math.sin(game.time * leaf.swaySpeed + leaf.phase) * leaf.swayAmp;
      ctx.save();
      ctx.translate(leaf.x, leaf.y);
      ctx.rotate(leaf.angle + sway);

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(leaf.size * 0.65, -leaf.size * 0.45, leaf.size, 0);
      ctx.quadraticCurveTo(leaf.size * 0.65, leaf.size * 0.45, 0, 0);
      ctx.fillStyle = leaf.color;
      ctx.globalAlpha = 0.78;
      ctx.fill();

      // Leaf midrib highlight
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(leaf.size * 0.85, 0);
      ctx.strokeStyle = "rgba(187, 247, 208, 0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // Chromatic flowers tucked along canopy edges
    for (const f of env.flowers) {
      const pulse = 1 + 0.08 * Math.sin(game.time * 2.1 + f.phase);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(pulse, pulse);

      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2 + f.phase * 0.2;
        ctx.beginPath();
        ctx.ellipse(
          Math.cos(a) * f.r * 0.68,
          Math.sin(a) * f.r * 0.68,
          f.r * 0.52,
          f.r * 0.32,
          a,
          0,
          Math.PI * 2
        );
        ctx.fillStyle = f.petal;
        ctx.globalAlpha = 0.85;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(0, 0, f.r * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = f.center;
      ctx.globalAlpha = 0.95;
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawSapPoolsLayer() {
    ctx.save();
    for (const pool of game.environment.sapPools) {
      const glowPulse = 0.24 + 0.08 * Math.sin(game.time * 2.0 + pool.phase);

      // Soft ambient glow beneath shaft
      const grad = ctx.createRadialGradient(pool.x, pool.y, 4, pool.x, pool.y, pool.rx * 1.15);
      grad.addColorStop(0, pool.color);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = glowPulse;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(pool.x, pool.y, pool.rx * 1.15, pool.ry * 2.1, 0, 0, Math.PI * 2);
      ctx.fill();

      // Pool surface ellipse
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = pool.color;
      ctx.beginPath();
      ctx.ellipse(pool.x, pool.y, pool.rx * 0.85, pool.ry * 0.68, 0, 0, Math.PI * 2);
      ctx.fill();

      // Subtle inner shimmer ring
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(
        pool.x,
        pool.y - 1,
        pool.rx * (0.48 + 0.08 * Math.sin(game.time * 2.5 + pool.phase)),
        pool.ry * 0.32,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPredatorEyesLayer() {
    ctx.save();
    for (const eye of game.predatorEyes) {
      const progress = 1 - Math.max(0, eye.remaining) / Math.max(0.1, eye.duration);

      if (eye.state === "hidden") {
        // Subtle camouflaged glint in the foliage
        const glint = 0.16 + 0.12 * Math.sin(game.time * 2.2 + eye.x);
        ctx.globalAlpha = glint;
        ctx.fillStyle = "#fde68a";
        ctx.beginPath();
        ctx.ellipse(eye.x - 8, eye.y, 4, 1.8, -0.15, 0, Math.PI * 2);
        ctx.ellipse(eye.x + 8, eye.y, 4, 1.8, 0.15, 0, Math.PI * 2);
        ctx.fill();
      } else if (eye.state === "warning") {
        // Learnable amber warning state before becoming active
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(eye.x, eye.y, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
        ctx.stroke();

        ctx.fillStyle = "#fbbf24";
        ctx.beginPath();
        ctx.ellipse(eye.x - 9, eye.y, 5.5, 3.2, -0.18, 0, Math.PI * 2);
        ctx.ellipse(eye.x + 9, eye.y, 5.5, 3.2, 0.18, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#091014";
        ctx.beginPath();
        ctx.ellipse(eye.x - 9, eye.y, 1.5, 2.8, 0, 0, Math.PI * 2);
        ctx.ellipse(eye.x + 9, eye.y, 1.5, 2.8, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Active crimson predator gaze
        const pulse = 1 + 0.12 * Math.sin(game.time * 8);
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = "rgba(251, 113, 133, 0.22)";
        ctx.beginPath();
        ctx.arc(eye.x, eye.y, 20 * pulse, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#fb7185";
        ctx.beginPath();
        ctx.ellipse(eye.x - 9, eye.y, 6.2, 3.8, -0.22, 0, Math.PI * 2);
        ctx.ellipse(eye.x + 9, eye.y, 6.2, 3.8, 0.22, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#180408";
        ctx.beginPath();
        ctx.ellipse(eye.x - 9, eye.y, 1.3, 3.4, 0, 0, Math.PI * 2);
        ctx.ellipse(eye.x + 9, eye.y, 1.3, 3.4, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#fecdd3";
        ctx.font = "700 8px 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("WATCH", eye.x, eye.y + 18);
      }
    }
    ctx.restore();
  }

  function drawAtmosphereParticlesLayer() {
    const env = game.environment;
    ctx.save();

    // Soft drifting spores
    for (const s of env.spores) {
      const sx = s.x + Math.sin(game.time * 0.9 + s.phase) * s.driftAmp;
      ctx.beginPath();
      ctx.arc(sx, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.globalAlpha = s.alpha;
      ctx.fill();
    }

    // Warm firefly-like particles
    for (const f of env.fireflies) {
      const twinkle = 0.3 + 0.45 * (0.5 + 0.5 * Math.sin(game.time * 3.2 + f.phase));
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r * 2.4, 0, Math.PI * 2);
      ctx.fillStyle = f.color;
      ctx.globalAlpha = twinkle * 0.28;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.globalAlpha = twinkle;
      ctx.fill();
    }

    ctx.restore();
  }

  function drawBackground() {
    const w = GAME_META.virtualWidth;
    const h = GAME_META.virtualHeight;

    drawJungleSkyLayer();
    drawDistantFoliageLayer();
    drawJungleBranchesAndVinesLayer();
    drawJungleLeavesAndFlowersLayer();
    drawSapPoolsLayer();

    // Subtle active pigment aura for readable gameplay mood
    const pigment = PIGMENT_STATES[game.activePigmentId];
    const aura = ctx.createRadialGradient(w * 0.5, h * 0.48, 40, w * 0.5, h * 0.48, 560);
    aura.addColorStop(0, pigment.bgTint);
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, w, h);
  }

  function traceNodeShape(x, y, r, type) {
    ctx.beginPath();
    if (type === "hypsometer") {
      // Diamond / rhombus
      ctx.moveTo(x, y - r * 1.12);
      ctx.lineTo(x + r * 1.12, y);
      ctx.lineTo(x, y + r * 1.12);
      ctx.lineTo(x - r * 1.12, y);
      ctx.closePath();
    } else if (type === "relay") {
      // Hexagon
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const px = x + Math.cos(a) * r * 1.06;
        const py = y + Math.sin(a) * r * 1.06;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else {
      // Collector: circle
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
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

    // Rails (highlight any rail flagged by safety conflict)
    ctx.save();
    for (const rail of game.rails) {
      const isConflictRail = game.conflictState.active && game.conflictState.railId === rail.id;
      ctx.beginPath();
      ctx.moveTo(rail.fromX, rail.fromY);
      ctx.lineTo(rail.toX, rail.toY);
      ctx.lineWidth = isConflictRail ? 10 : rail.orientation === "vertical" ? 6 : 4;
      ctx.strokeStyle = isConflictRail
        ? `rgba(251, 113, 133, ${0.55 + 0.35 * Math.sin(game.time * 12)})`
        : rail.orientation === "vertical"
        ? "rgba(212, 175, 55, 0.26)"
        : "rgba(94, 234, 212, 0.22)";
      ctx.stroke();
    }
    ctx.restore();

    // Nodes with distinct shapes, symbols, and obvious selection highlighting
    for (const node of game.nodes) {
      const pigment = PIGMENT_STATES[node.pigmentId];
      const pulse = 1 + 0.06 * Math.sin(game.time * 3 + node.x * 0.01);
      const r = node.radius * (node.hovered ? 1.1 : node.selected ? pulse * 1.06 : 1);
      const isConflictNode = game.conflictState.active && game.conflictState.nodeIds.includes(node.id);

      if (isConflictNode) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 17 + Math.sin(game.time * 14) * 3, 0, Math.PI * 2);
        ctx.strokeStyle = "#fb7185";
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }

      // Obvious selection reticle around active node
      if (node.selected) {
        const reticleR = r + 13 + Math.sin(game.time * 4.5) * 2;
        ctx.save();
        ctx.beginPath();
        ctx.arc(node.x, node.y, reticleR, 0, Math.PI * 2);
        ctx.fillStyle = pigment.glow;
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 5]);
        ctx.stroke();
        ctx.restore();
      } else if (node.hovered) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 9, 0, Math.PI * 2);
        ctx.fillStyle = pigment.glow;
        ctx.fill();
      }

      // Distinct node body shape (circle = collector, hex = relay, diamond = hypsometer)
      traceNodeShape(node.x, node.y, r, node.type);
      ctx.fillStyle = node.selected ? "#153039" : "#102127";
      ctx.fill();
      ctx.lineWidth = node.selected ? 3.2 : 2;
      ctx.strokeStyle = node.selected ? "#ffffff" : pigment.primary;
      ctx.stroke();

      // Inner pigment ring / charge arc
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

      // Label
      ctx.fillStyle = "#f2f8f6";
      ctx.font = "700 11px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(node.label, node.x, node.y - 1);

      // Tiny type symbol under label (● collector, ◆ relay, ✚ hypsometer)
      const symbol = node.type === "hypsometer" ? "✚" : node.type === "relay" ? "◆" : "●";
      ctx.fillStyle = pigment.primary;
      ctx.font = "700 8px 'Segoe UI', sans-serif";
      ctx.fillText(symbol, node.x, node.y + 11);

      // Short pigment-shift ripple animation (previous → new pigment)
      if (node.shiftAnim && node.shiftAnim.active) {
        const t = node.shiftAnim.elapsed / node.shiftAnim.duration;
        const fromColor = PIGMENT_STATES[node.shiftAnim.fromPigmentId].primary;
        const toColor = PIGMENT_STATES[node.shiftAnim.toPigmentId].primary;
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 4 + t * 28, 0, Math.PI * 2);
        ctx.strokeStyle = fromColor;
        ctx.lineWidth = 4 * (1 - t) + 1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(node.x, node.y, r + t * 14, 0, Math.PI * 2);
        ctx.strokeStyle = toColor;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function drawHypsometerInstrument() {
    const h = game.hypsometer;
    const pigment = PIGMENT_STATES[game.activePigmentId];
    const panelX = 1116;
    const panelY = 128;
    const panelW = 148;
    const panelH = 474;

    // Instrument housing
    drawRoundedRect(panelX, panelY, panelW, panelH, 12);
    ctx.fillStyle = "rgba(9, 20, 26, 0.88)";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(212, 175, 55, 0.45)";
    ctx.stroke();

    // Header
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#f2e1a6";
    ctx.font = "700 11px 'Segoe UI', sans-serif";
    ctx.fillText("HYPSOMETER", panelX + panelW / 2, panelY + 20);
    ctx.fillStyle = "rgba(180, 210, 204, 0.72)";
    ctx.font = "600 9px 'Segoe UI', sans-serif";
    ctx.fillText("ELEVATION (m)", panelX + panelW / 2, panelY + 34);

    // Vertical scale geometry
    const scaleX = panelX + 34;
    const scaleTop = panelY + 58;
    const scaleBottom = panelY + 306;
    const scaleH = scaleBottom - scaleTop;

    const toY = (meters) => {
      const t = (meters - h.minMeters) / (h.maxMeters - h.minMeters);
      const clamped = Math.max(0, Math.min(1, t));
      return scaleBottom - clamped * scaleH;
    };

    // Scale tube backdrop
    drawRoundedRect(scaleX - 6, scaleTop - 6, 12, scaleH + 12, 6);
    ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
    ctx.fill();
    ctx.strokeStyle = "rgba(212, 175, 55, 0.25)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Numbered height markers
    const ticks = [1000, 1500, 2000, 2500, 3000, 3400];
    ticks.forEach((m) => {
      const ty = toY(m);
      ctx.beginPath();
      ctx.moveTo(scaleX + 8, ty);
      ctx.lineTo(scaleX + 18, ty);
      ctx.strokeStyle = "rgba(212, 175, 55, 0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(205, 224, 220, 0.78)";
      ctx.font = "600 10px 'Segoe UI', sans-serif";
      ctx.fillText(`${m}m`, scaleX + 22, ty + 0.5);
    });

    // Delta bar connecting current and target elevation
    const curY = toY(h.displayElevation);
    const tgtY = toY(h.targetElevation);
    const barTop = Math.min(curY, tgtY);
    const barH = Math.abs(curY - tgtY);

    if (barH > 2) {
      ctx.fillStyle = "rgba(251, 191, 36, 0.22)";
      ctx.fillRect(scaleX - 4, barTop, 8, barH);
    }

    // Active pigment liquid fill from bottom to current reading
    drawRoundedRect(scaleX - 3, curY, 6, Math.max(2, scaleBottom - curY), 3);
    ctx.fillStyle = pigment.primary;
    ctx.fill();

    // Target elevation indicator (gold triangle + dashed line)
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(scaleX - 16, tgtY);
    ctx.lineTo(panelX + panelW - 10, tgtY);
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(scaleX - 18, tgtY - 5);
    ctx.lineTo(scaleX - 9, tgtY);
    ctx.lineTo(scaleX - 18, tgtY + 5);
    ctx.closePath();
    ctx.fillStyle = "#fbbf24";
    ctx.fill();

    // Current reading needle
    ctx.beginPath();
    ctx.moveTo(scaleX + 8, curY);
    ctx.lineTo(scaleX - 8, curY);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(scaleX, curY, 5, 0, Math.PI * 2);
    ctx.fillStyle = pigment.primary;
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Compact readout & device panel below the scale
    const readoutY = panelY + 328;
    const delta = h.targetElevation - h.currentElevation;
    const deltaLabel = delta === 0 ? "0m (MATCH)" : `${delta > 0 ? "+" : ""}${delta}m`;

    const calColor =
      h.calibrationState === "CALIBRATED"
        ? "#34d399"
        : h.calibrationState === "NEAR"
        ? "#fbbf24"
        : "#fb7185";

    drawRoundedRect(panelX + 10, readoutY, panelW - 20, 134, 8);
    ctx.fillStyle = "rgba(6, 14, 18, 0.78)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
    ctx.lineWidth = 1;
    ctx.stroke();

    const rows = [
      { label: "SHAFT", value: h.selectedShaftLabel, color: "#e6f0ed" },
      { label: "CURRENT", value: `${h.currentElevation}m`, color: pigment.primary },
      { label: "TARGET", value: `${h.targetElevation}m`, color: "#fbbf24" },
      { label: "DELTA", value: deltaLabel, color: delta === 0 ? "#34d399" : "#fcd34d" },
      { label: "CALIB.", value: h.calibrationState, color: calColor },
    ];

    rows.forEach((row, idx) => {
      const ry = readoutY + 18 + idx * 21;
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(175, 200, 196, 0.68)";
      ctx.font = "600 9px 'Segoe UI', sans-serif";
      ctx.fillText(row.label, panelX + 18, ry);

      ctx.textAlign = "right";
      ctx.fillStyle = row.color;
      ctx.font = "700 10px 'Segoe UI', sans-serif";
      ctx.fillText(row.value, panelX + panelW - 18, ry);
    });

    // Status pill at bottom of device panel
    drawRoundedRect(panelX + 16, readoutY + 112, panelW - 32, 16, 4);
    ctx.fillStyle =
      h.calibrationState === "CALIBRATED"
        ? "rgba(52, 211, 153, 0.2)"
        : "rgba(251, 191, 36, 0.14)";
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = calColor;
    ctx.font = "700 8.5px 'Segoe UI', sans-serif";
    ctx.fillText(h.measurementStatus, panelX + panelW / 2, readoutY + 120.5);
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

    // Resource gauges (display current / max values)
    const gauges = [
      { label: "PRESSURE", value: game.resources.pressure, max: 100, color: "#fbbf24" },
      { label: "BOIL / PIGMENT", value: game.resources.pigment, max: game.resources.maxPigment, color: PIGMENT_STATES[game.activePigmentId].primary },
      { label: "READING", value: game.resources.reading, max: game.resources.targetReading, color: "#38bdf8" },
      { label: "INTEGRITY", value: game.resources.integrity, max: 100, color: "#34d399" },
    ];

    gauges.forEach((g, idx) => {
      const gx = 320 + idx * 195;
      ctx.fillStyle = "rgba(200, 220, 216, 0.7)";
      ctx.font = "600 10px 'Segoe UI', sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(`${g.label} ${Math.round(g.value)}/${g.max}`, gx, 24);

      drawRoundedRect(gx, 36, 160, 12, 6);
      ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
      ctx.fill();

      const fillW = Math.max(0, Math.min(1, g.value / g.max)) * 160;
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

    const activeNodeForPreview = game.nodes[game.selectedNodeIndex];
    PIGMENT_ORDER.forEach((pid, i) => {
      const p = PIGMENT_STATES[pid];
      const px = pillStartX + i * (pillW + pillGap);
      const active = game.activePigmentId === pid;
      const wouldConflict =
        activeNodeForPreview &&
        activeNodeForPreview.pigmentId !== pid &&
        Boolean(findRailPigmentConflict(activeNodeForPreview.railId, pid, activeNodeForPreview.id));

      drawRoundedRect(px, pillY, pillW, pillH, 8);
      ctx.fillStyle = active
        ? p.bgTint
        : wouldConflict
        ? "rgba(159, 18, 57, 0.22)"
        : "rgba(255,255,255,0.04)";
      ctx.fill();
      ctx.lineWidth = active ? 2 : wouldConflict ? 1.5 : 1;
      ctx.strokeStyle = active
        ? p.primary
        : wouldConflict
        ? "rgba(251, 113, 133, 0.85)"
        : "rgba(255,255,255,0.16)";
      ctx.stroke();

      ctx.fillStyle = active ? "#ffffff" : wouldConflict ? "#fecdd3" : "#c7dad5";
      ctx.font = "600 12px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      const label = wouldConflict ? `⚠ ${p.label}` : `${p.keyHint} · ${p.label}`;
      ctx.fillText(label, px + pillW / 2, pillY + pillH / 2 + 1);
    });

    // Previous → New state badge on the left of the bottom HUD
    drawRoundedRect(24, 638, 360, 42, 8);
    ctx.fillStyle = "rgba(12, 26, 32, 0.85)";
    ctx.fill();
    ctx.strokeStyle = "rgba(212, 175, 55, 0.28)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    if (game.lastShift) {
      const fromP = PIGMENT_STATES[game.lastShift.fromId];
      const toP = PIGMENT_STATES[game.lastShift.toId];
      ctx.fillStyle = "rgba(180, 206, 200, 0.72)";
      ctx.font = "600 10px 'Segoe UI', sans-serif";
      ctx.fillText(`LAST SHIFT • ${game.lastShift.nodeLabel}`, 38, 650);

      ctx.fillStyle = fromP.primary;
      ctx.font = "700 12px 'Segoe UI', sans-serif";
      ctx.fillText(fromP.label, 38, 668);

      ctx.fillStyle = "#e6f0ed";
      ctx.fillText("→", 112, 668);

      ctx.fillStyle = toP.primary;
      ctx.fillText(`${toP.label} (-${game.lastShift.cost}%)`, 134, 668);
    } else {
      ctx.fillStyle = "rgba(180, 206, 200, 0.72)";
      ctx.font = "600 11px 'Segoe UI', sans-serif";
      ctx.fillText("LAST SHIFT • None yet (Press 1–4 or E to cycle)", 38, 659);
    }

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
        drawPredatorEyesLayer();
        drawAtmosphereParticlesLayer();
        drawHypsometerInstrument();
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
