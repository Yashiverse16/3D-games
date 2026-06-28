/**
 * TEMPLE RUN 3D – main.js
 * Three.js endless runner game engine
 * Jungle/Temple theme, 3 lanes, jump/slide, coins, obstacles, speed scaling
 */

'use strict';

/* ============================================================
   CONSTANTS & CONFIG
   ============================================================ */
const CONFIG = {
  LANE_WIDTH:        3.0,
  LANE_COUNT:        3,
  SEGMENT_LENGTH:    20,
  VISIBLE_SEGMENTS:  12,
  INITIAL_SPEED:     14,
  MAX_SPEED:         40,
  SPEED_INCREMENT:   0.004,
  JUMP_FORCE:        12,
  GRAVITY:           -32,
  SLIDE_DURATION:    600,    // ms
  PLAYER_WIDTH:      0.7,
  PLAYER_HEIGHT:     1.4,
  PLAYER_DEPTH:      0.5,
  COIN_ROW_GAP:      2.5,
  OBSTACLE_MIN_GAP:  18,
  FOG_NEAR:          30,
  FOG_FAR:           90,
  POWERUP_DURATION:  6000,
  COIN_VALUE:        10,
  DISTANCE_SCORE:    1,
};

/* Lane X positions: left=-1, centre=0, right=1 multiplied by LANE_WIDTH */
const LANE_X = [-CONFIG.LANE_WIDTH, 0, CONFIG.LANE_WIDTH];

/* ============================================================
   GAME STATE
   ============================================================ */
let state = {
  running:       false,
  paused:        false,
  dead:          false,
  score:         0,
  distance:      0,
  coins:         0,
  bestScore:     0,
  speed:         CONFIG.INITIAL_SPEED,
  lane:          1,      // 0=left, 1=centre, 2=right
  targetLaneX:   0,
  playerY:       0,
  playerVY:      0,
  isJumping:     false,
  isSliding:     false,
  slideTimer:    0,
  shieldActive:  false,
  magnetActive:  false,
  powerupTimer:  0,
  pathZ:         0,     // how far path has scrolled
  segmentPool:   [],
  obstaclePool:  [],
  coinPool:      [],
  clock:         null,
  delta:         0,
  animFrameId:   null,
  cameraShake:   0,
};

/* ============================================================
   THREE.JS SETUP
   ============================================================ */
let scene, camera, renderer;
let playerGroup, playerMesh, playerShieldMesh;
let groundMaterial;
let pathSegments    = [];
let obstacles       = [];
let coins           = [];
let particles       = [];
let torches         = [];
let fogParticles    = [];

/* ============================================================
   AUDIO (Web Audio API)
   ============================================================ */
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
}
function playTone(freq, type, vol, dur) {
  ensureAudio();
  const osc   = audioCtx.createOscillator();
  const gain  = audioCtx.createGain();
  osc.type    = type;
  osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
  gain.gain.setValueAtTime(vol, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + dur);
}
function sfxJump()    { playTone(440, 'sine',     0.18, 0.3); }
function sfxCoin()    { playTone(880, 'sine',     0.12, 0.15); playTone(1100,'sine',0.10,0.1); }
function sfxSlide()   { playTone(220, 'sawtooth', 0.10, 0.25); }
function sfxDeath()   { playTone(150, 'sawtooth', 0.25, 0.6); playTone(100,'sawtooth',0.2,0.9); }
function sfxLaneSwitch() { playTone(330, 'sine',  0.10, 0.12); }

/* ============================================================
   TEXTURE GENERATORS (procedural, no external files)
   ============================================================ */
function makeGroundTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Stone base
  ctx.fillStyle = '#3a2e1e';
  ctx.fillRect(0, 0, size, size);

  // Stone blocks pattern
  const bw = 64, bh = 32;
  for (let row = 0; row < size / bh + 1; row++) {
    const offset = (row % 2) * (bw / 2);
    for (let col = -1; col < size / bw + 1; col++) {
      const x = col * bw + offset;
      const y = row * bh;
      // Vary each block slightly
      const l = 25 + Math.random() * 10;
      ctx.fillStyle = `hsl(30,${20+Math.random()*10}%,${l}%)`;
      ctx.fillRect(x + 1, y + 1, bw - 2, bh - 2);
      // Grout lines
      ctx.strokeStyle = '#1a1108';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, bw, bh);
    }
  }
  // Some cracks / vines
  ctx.strokeStyle = 'rgba(0,80,0,0.25)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 12; i++) {
    ctx.beginPath();
    ctx.moveTo(Math.random()*size, Math.random()*size);
    ctx.lineTo(Math.random()*size, Math.random()*size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 20);
  return tex;
}

function makeWallTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2d2316';
  ctx.fillRect(0, 0, size, size);
  for (let row = 0; row < size / 16 + 1; row++) {
    const offset = (row % 2) * 32;
    for (let col = -1; col < size / 64 + 1; col++) {
      const x = col * 64 + offset, y = row * 16;
      ctx.fillStyle = `hsl(30,${18+Math.random()*8}%,${16+Math.random()*6}%)`;
      ctx.fillRect(x+1, y+1, 62, 14);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 4);
  return tex;
}

function makeSkyTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0,    '#060a0e');
  grad.addColorStop(0.4,  '#0d1a1a');
  grad.addColorStop(0.7,  '#112214');
  grad.addColorStop(1,    '#0a1508');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  // Stars
  for (let i = 0; i < 200; i++) {
    const x = Math.random()*size, y = Math.random()*size*0.6;
    const r = Math.random()*1.5;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI*2);
    ctx.fillStyle = `rgba(255,255,255,${0.3+Math.random()*0.7})`;
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

function makeObstacleTexture(hue) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = `hsl(${hue},40%,18%)`;
  ctx.fillRect(0, 0, size, size);
  // Moss pattern
  for (let i = 0; i < 30; i++) {
    const x = Math.random()*size, y = Math.random()*size;
    ctx.beginPath();
    ctx.arc(x, y, 2+Math.random()*4, 0, Math.PI*2);
    ctx.fillStyle = `hsla(${100+Math.random()*40},50%,25%,0.6)`;
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

/* ============================================================
   INIT THREE.JS
   ============================================================ */
function initThree() {
  // Scene
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x060a0e, CONFIG.FOG_NEAR, CONFIG.FOG_FAR);

  // Camera
  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(0, 4, 8);
  camera.lookAt(0, 1.5, -10);

  // Renderer
  renderer = new THREE.WebGLRenderer({
    canvas: document.getElementById('gameCanvas'),
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled  = true;
  renderer.shadowMap.type     = THREE.PCFSoftShadowMap;
  renderer.toneMapping        = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure= 1.2;
  renderer.outputEncoding     = THREE.sRGBEncoding;

  // Sky
  const skyGeo = new THREE.SphereGeometry(150, 32, 32);
  const skyMat = new THREE.MeshBasicMaterial({ map: makeSkyTexture(), side: THREE.BackSide });
  scene.add(new THREE.Mesh(skyGeo, skyMat));

  // Lights
  const ambientLight = new THREE.AmbientLight(0x112211, 0.8);
  scene.add(ambientLight);

  const sunLight = new THREE.DirectionalLight(0xffa050, 1.2);
  sunLight.position.set(5, 20, 10);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 0.5;
  sunLight.shadow.camera.far  = 80;
  sunLight.shadow.camera.left = sunLight.shadow.camera.bottom = -20;
  sunLight.shadow.camera.right = sunLight.shadow.camera.top  =  20;
  scene.add(sunLight);

  // Rim fill from the side
  const rimLight = new THREE.DirectionalLight(0x2244ff, 0.3);
  rimLight.position.set(-8, 5, 0);
  scene.add(rimLight);

  // Player
  buildPlayer();

  // Background jungle trees
  buildJungle();

  window.addEventListener('resize', onResize);
}

/* ============================================================
   PLAYER CONSTRUCTION
   ============================================================ */
function buildPlayer() {
  playerGroup = new THREE.Group();
  scene.add(playerGroup);

  // Body
  const bodyGeo = new THREE.BoxGeometry(CONFIG.PLAYER_WIDTH, CONFIG.PLAYER_HEIGHT, CONFIG.PLAYER_DEPTH);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xc8a87a, roughness: 0.6, metalness: 0.1,
  });
  playerMesh = new THREE.Mesh(bodyGeo, bodyMat);
  playerMesh.castShadow = true;
  playerMesh.position.y = CONFIG.PLAYER_HEIGHT / 2;
  playerGroup.add(playerMesh);

  // Head
  const headGeo = new THREE.BoxGeometry(0.55, 0.55, 0.5);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xd4a574, roughness: 0.5 });
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.y = CONFIG.PLAYER_HEIGHT + 0.28;
  head.castShadow = true;
  playerGroup.add(head);

  // Hat / helmet band
  const bandGeo = new THREE.BoxGeometry(0.65, 0.1, 0.55);
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x8B4513, roughness: 0.8 });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = CONFIG.PLAYER_HEIGHT + 0.5;
  playerGroup.add(band);

  // Shirt (chest)
  const shirtGeo = new THREE.BoxGeometry(0.75, 0.7, 0.52);
  const shirtMat = new THREE.MeshStandardMaterial({ color: 0x2c5f2e, roughness: 0.7 });
  const shirt = new THREE.Mesh(shirtGeo, shirtMat);
  shirt.position.y = CONFIG.PLAYER_HEIGHT * 0.6;
  playerGroup.add(shirt);

  // Left arm
  const armGeo = new THREE.BoxGeometry(0.22, 0.6, 0.22);
  const armMat = new THREE.MeshStandardMaterial({ color: 0xc8a87a, roughness: 0.6 });
  const lArm = new THREE.Mesh(armGeo, armMat);
  lArm.position.set(-0.52, CONFIG.PLAYER_HEIGHT * 0.6, 0);
  lArm.castShadow = true;
  playerGroup.add(lArm);

  const rArm = lArm.clone();
  rArm.position.x = 0.52;
  playerGroup.add(rArm);

  // Legs
  const legGeo = new THREE.BoxGeometry(0.28, 0.65, 0.28);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x4a3728, roughness: 0.8 });
  const lLeg = new THREE.Mesh(legGeo, legMat);
  lLeg.position.set(-0.2, 0.33, 0);
  lLeg.castShadow = true;
  playerGroup.add(lLeg);

  const rLeg = lLeg.clone();
  rLeg.position.x = 0.2;
  playerGroup.add(rLeg);

  // Shield (hidden by default)
  const shieldGeo = new THREE.SphereGeometry(1.1, 16, 16);
  const shieldMat = new THREE.MeshStandardMaterial({
    color: 0x66ccff, roughness: 0, metalness: 0.8,
    transparent: true, opacity: 0.25,
    side: THREE.DoubleSide,
  });
  playerShieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
  playerShieldMesh.position.y = CONFIG.PLAYER_HEIGHT / 2;
  playerShieldMesh.visible = false;
  playerGroup.add(playerShieldMesh);

  playerGroup.position.set(LANE_X[1], 0, 0);
  state.targetLaneX = LANE_X[1];
}

/* ============================================================
   JUNGLE BACKGROUND
   ============================================================ */
function buildJungle() {
  const greenMat = new THREE.MeshStandardMaterial({ color: 0x1a5e20, roughness: 0.9 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a2c0a, roughness: 1 });

  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < 20; i++) {
      const z = -i * 12 - 5;
      const x = side * (7 + Math.random() * 5);
      const h = 4 + Math.random() * 6;

      // Trunk
      const trunkGeo = new THREE.CylinderGeometry(0.2, 0.35, h, 6);
      const trunk    = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.set(x, h/2, z);
      trunk.rotation.z = side * 0.05 * Math.random();
      trunk.castShadow = true;
      scene.add(trunk);

      // Foliage layers
      for (let layer = 0; layer < 3; layer++) {
        const r = 1.5 - layer * 0.3 + Math.random() * 0.4;
        const fGeo = new THREE.ConeGeometry(r, 2.5, 6);
        const fMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color().setHSL(0.32 + Math.random()*0.06, 0.6, 0.18 + Math.random()*0.08),
          roughness: 0.9,
        });
        const foliage = new THREE.Mesh(fGeo, fMat);
        foliage.position.set(x, h + layer * 1.8 + 0.5, z + Math.random() * 0.5 - 0.25);
        foliage.castShadow = true;
        scene.add(foliage);
      }
    }
  }
}

/* ============================================================
   PATH SEGMENTS
   ============================================================ */
const groundTex = (() => null)(); // lazy init
let _groundTex, _wallTex, _obsTex;

function getGroundTex()  { return _groundTex  || (_groundTex  = makeGroundTexture()); }
function getWallTex()    { return _wallTex    || (_wallTex    = makeWallTexture()); }
function getObsTex(hue)  { return makeObstacleTexture(hue); }

function createPathSegment(zPos) {
  const group = new THREE.Group();
  group.position.z = zPos;

  // Floor
  const floorGeo = new THREE.BoxGeometry(CONFIG.LANE_WIDTH * CONFIG.LANE_COUNT + 1, 0.4, CONFIG.SEGMENT_LENGTH);
  const floorMat = new THREE.MeshStandardMaterial({
    map: getGroundTex(), roughness: 0.9, metalness: 0.0,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.y = -0.2;
  floor.receiveShadow = true;
  group.add(floor);

  // Left wall
  const wallGeo = new THREE.BoxGeometry(0.6, 3, CONFIG.SEGMENT_LENGTH);
  const wallMat = new THREE.MeshStandardMaterial({ map: getWallTex(), roughness: 1 });
  const lWall   = new THREE.Mesh(wallGeo, wallMat);
  lWall.position.set(-(CONFIG.LANE_WIDTH * 1.5 + 0.3), 1.5 - 0.2, 0);
  lWall.receiveShadow = true;
  lWall.castShadow    = true;
  group.add(lWall);

  // Right wall
  const rWall = lWall.clone();
  rWall.position.x = CONFIG.LANE_WIDTH * 1.5 + 0.3;
  group.add(rWall);

  // Lane dividers (subtle groove)
  for (let l = 0; l < 2; l++) {
    const gx = (l === 0 ? -1 : 1) * CONFIG.LANE_WIDTH;
    const grooveGeo = new THREE.BoxGeometry(0.08, 0.02, CONFIG.SEGMENT_LENGTH);
    const grooveMat = new THREE.MeshStandardMaterial({ color: 0x1a1108 });
    const groove    = new THREE.Mesh(grooveGeo, grooveMat);
    groove.position.set(gx, 0.01, 0);
    group.add(groove);
  }

  // Torches every other segment (randomly)
  if (Math.random() < 0.5) {
    for (let side = -1; side <= 1; side += 2) {
      const torch = buildTorch();
      torch.position.set(side * (CONFIG.LANE_WIDTH * 1.5 + 0.1), 0, (Math.random() - 0.5) * (CONFIG.SEGMENT_LENGTH - 4));
      group.add(torch);
      torches.push(torch.userData.flame);
    }
  }

  scene.add(group);
  return group;
}

function buildTorch() {
  const g = new THREE.Group();

  // Pole
  const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.8, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x5a3a1a, roughness: 1 });
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.y = 0.9;
  pole.castShadow = true;
  g.add(pole);

  // Bowl
  const bowlGeo = new THREE.CylinderGeometry(0.12, 0.08, 0.22, 8, 1, true);
  const bowlMat = new THREE.MeshStandardMaterial({ color: 0x6a4010, roughness: 0.9, metalness: 0.3 });
  const bowl = new THREE.Mesh(bowlGeo, bowlMat);
  bowl.position.y = 1.8;
  g.add(bowl);

  // Flame light
  const light = new THREE.PointLight(0xff7700, 1.2, 8);
  light.position.y = 2.0;
  g.add(light);

  // Flame sprite (flat plane)
  const flameGeo = new THREE.PlaneGeometry(0.3, 0.4);
  const flameMat = new THREE.MeshStandardMaterial({
    color: 0xff9900, emissive: 0xff5500, emissiveIntensity: 2,
    transparent: true, opacity: 0.85, side: THREE.DoubleSide,
  });
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.position.y = 2.1;
  flame.userData = { light };
  g.add(flame);
  g.userData = { flame };

  return g;
}

function initPath() {
  // Build initial segments spanning backward
  pathSegments = [];
  for (let i = 0; i < CONFIG.VISIBLE_SEGMENTS; i++) {
    const seg = createPathSegment(-i * CONFIG.SEGMENT_LENGTH);
    pathSegments.push(seg);
  }
}

function updatePath(dt) {
  const moveZ = state.speed * dt;
  state.pathZ += moveZ;

  for (const seg of pathSegments) {
    seg.position.z += moveZ;
  }

  // Recycle segments that have gone past the camera
  const recycleThreshold = CONFIG.SEGMENT_LENGTH * 1.5;
  for (let i = pathSegments.length - 1; i >= 0; i--) {
    const seg = pathSegments[i];
    if (seg.position.z > recycleThreshold) {
      // Find the segment furthest back
      let minZ = Infinity;
      for (const s of pathSegments) if (s.position.z < minZ) minZ = s.position.z;

      // Reset its Z
      seg.position.z = minZ - CONFIG.SEGMENT_LENGTH;

      // Remove old torches refs (new segment will have its own)
      // Simple approach: just reposition
    }
  }
}

/* ============================================================
   OBSTACLES
   ============================================================ */
const OBS_TYPES = [
  { name: 'pillar',  w: 1.0, h: 2.5, d: 1.0, color: 0x3a2e1e },
  { name: 'log',     w: 2.6, h: 0.55,d: 0.55,color: 0x4a2c0a },
  { name: 'boulder', w: 1.1, h: 1.1, d: 1.1, color: 0x4a3a28 },
  { name: 'gate',    w: 0.4, h: 3.5, d: 0.4, color: 0x2d2316, pair: true },
  { name: 'barrel',  w: 0.8, h: 1.2, d: 0.8, color: 0x5a3a1a },
];

let _lastObstacleZ = -CONFIG.OBSTACLE_MIN_GAP * 2;

function spawnObstacles(dt) {
  const spawnZ = -CONFIG.VISIBLE_SEGMENTS * CONFIG.SEGMENT_LENGTH + CONFIG.SEGMENT_LENGTH;

  // Track spawn in world space
  const relativeSpawnZ = state.pathZ;
  if (relativeSpawnZ - _lastObstacleZ < CONFIG.OBSTACLE_MIN_GAP) return;
  _lastObstacleZ = relativeSpawnZ;

  const type = OBS_TYPES[Math.floor(Math.random() * OBS_TYPES.length)];

  // Determine which lanes to block
  // Never block all 3 lanes at once
  let blockedLanes;
  if (type.name === 'log') {
    // log blocks 2 adjacent lanes, one lane free
    const freeLane = Math.floor(Math.random() * 3);
    blockedLanes = [0,1,2].filter(l => l !== freeLane);
  } else if (type.pair) {
    // Gate: 2 side pillars, middle is free
    blockedLanes = [0, 2];
  } else {
    // Random single lane
    blockedLanes = [Math.floor(Math.random() * 3)];
  }

  const obsMat = new THREE.MeshStandardMaterial({
    map: getObsTex(type.name === 'log' ? 30 : 120),
    roughness: 0.9, color: new THREE.Color(type.color),
  });

  for (const lane of blockedLanes) {
    const geo = new THREE.BoxGeometry(type.w, type.h, type.d);

    // Make boulders round-ish
    const mesh = type.name === 'boulder'
      ? new THREE.Mesh(new THREE.SphereGeometry(type.w/2, 10, 8), obsMat)
      : new THREE.Mesh(geo, obsMat);

    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const yPos = type.name === 'log' ? type.h / 2 : (type.name === 'gate' ? type.h / 2 : type.h / 2);
    mesh.position.set(LANE_X[lane], yPos, spawnZ);

    // Moss glow (stored in userData before the final assignment)
    let obsGlow = null;
    if (type.name !== 'log') {
      obsGlow = new THREE.PointLight(0x003300, 0.5, 3);
      obsGlow.position.copy(mesh.position);
      scene.add(obsGlow);
    }

    mesh.userData = {
      lane, type: type.name, w: type.w, h: type.h,
      isObstacle: true, glow: obsGlow,
    };
    scene.add(mesh);
    obstacles.push(mesh);
  }
}

function updateObstacles(dt) {
  const moveZ = state.speed * dt;
  for (let i = obstacles.length - 1; i >= 0; i--) {
    const obs = obstacles[i];
    obs.position.z += moveZ;

    if (obs.userData.glow) obs.userData.glow.position.z = obs.position.z;

    // Remove if behind camera
    if (obs.position.z > 10) {
      if (obs.userData.glow) scene.remove(obs.userData.glow);
      scene.remove(obs);
      obstacles.splice(i, 1);
    }
  }
}

/* ============================================================
   COINS
   ============================================================ */
let _lastCoinZ = -30;

function spawnCoins() {
  const spawnZ = -CONFIG.VISIBLE_SEGMENTS * CONFIG.SEGMENT_LENGTH + CONFIG.SEGMENT_LENGTH * 0.5;
  const relZ = state.pathZ;
  if (relZ - _lastCoinZ < CONFIG.COIN_ROW_GAP * 4) return;
  _lastCoinZ = relZ;

  const lane = Math.floor(Math.random() * 3);
  const count = 3 + Math.floor(Math.random() * 5);

  for (let i = 0; i < count; i++) {
    const coinGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.08, 12);
    const coinMat = new THREE.MeshStandardMaterial({
      color: 0xffd700, roughness: 0.2, metalness: 0.9,
      emissive: 0xaa7700, emissiveIntensity: 0.3,
    });
    const coin = new THREE.Mesh(coinGeo, coinMat);
    coin.rotation.x = Math.PI / 2;
    coin.position.set(LANE_X[lane], 0.8, spawnZ - i * CONFIG.COIN_ROW_GAP);
    coin.castShadow = false;
    coin.userData = { lane, isCoin: true, baseY: 0.8, phase: i * 0.5 };
    scene.add(coin);
    coins.push(coin);
  }
}

function updateCoins(dt, elapsed) {
  const moveZ = state.speed * dt;
  for (let i = coins.length - 1; i >= 0; i--) {
    const coin = coins[i];
    coin.position.z += moveZ;
    // Spin
    coin.rotation.z += dt * 3;
    // Bob
    coin.position.y = coin.userData.baseY + Math.sin(elapsed * 4 + coin.userData.phase) * 0.12;

    if (coin.position.z > 8) {
      scene.remove(coin);
      coins.splice(i, 1);
    }
  }
}

/* ============================================================
   POWERUP ORBS
   ============================================================ */
let powerupOrbs   = [];
let _lastPowerupZ = -80;

function spawnPowerupOrb() {
  const relZ = state.pathZ;
  if (relZ - _lastPowerupZ < 40) return;
  if (Math.random() > 0.30) return; // 30% chance each eligible interval
  _lastPowerupZ = relZ;

  const spawnZ = -CONFIG.VISIBLE_SEGMENTS * CONFIG.SEGMENT_LENGTH + CONFIG.SEGMENT_LENGTH;
  const lane   = Math.floor(Math.random() * 3);
  const isShield = Math.random() < 0.5;

  const geo = new THREE.SphereGeometry(0.32, 12, 12);
  const mat = new THREE.MeshStandardMaterial({
    color: isShield ? 0x66ccff : 0xff44cc,
    emissive: isShield ? 0x3399ff : 0xdd22aa,
    emissiveIntensity: 1.5,
    roughness: 0, metalness: 0.5,
    transparent: true, opacity: 0.85,
  });
  const orb = new THREE.Mesh(geo, mat);
  orb.position.set(LANE_X[lane], 1.1, spawnZ);

  // Glow light
  const glowLight = new THREE.PointLight(isShield ? 0x3399ff : 0xdd22aa, 1.5, 5);
  orb.add(glowLight);

  orb.userData = { lane, isShield, isPowerup: true, phase: Math.random() * Math.PI * 2 };
  scene.add(orb);
  powerupOrbs.push(orb);
}

function updatePowerupOrbs(dt, elapsed) {
  const moveZ = state.speed * dt;
  for (let i = powerupOrbs.length - 1; i >= 0; i--) {
    const orb = powerupOrbs[i];
    orb.position.z += moveZ;
    orb.position.y = 1.1 + Math.sin(elapsed * 3 + orb.userData.phase) * 0.2;
    orb.rotation.y = elapsed * 2;

    // Collection check
    const px = playerGroup.position.x;
    const py = playerGroup.position.y;
    const dx = Math.abs(px - orb.position.x);
    const dz = Math.abs(orb.position.z);
    const dy = Math.abs(py + 0.7 - orb.position.y);
    if (dx < 1.2 && dz < 1.2 && dy < 1.2) {
      orb.userData.isShield ? activateShield() : activateMagnet();
      scene.remove(orb);
      powerupOrbs.splice(i, 1);
      continue;
    }

    if (orb.position.z > 10) {
      scene.remove(orb);
      powerupOrbs.splice(i, 1);
    }
  }
}

/* ============================================================
   PARTICLE EFFECTS
   ============================================================ */
function spawnCoinParticles(x, y, z) {
  for (let i = 0; i < 8; i++) {
    const geo = new THREE.SphereGeometry(0.06, 4, 4);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffd700, emissive: 0xaa7700, emissiveIntensity:1 });
    const p   = new THREE.Mesh(geo, mat);
    p.position.set(x, y, z);
    const angle = (i / 8) * Math.PI * 2;
    p.userData = {
      vx: Math.cos(angle) * 2, vy: 3 + Math.random() * 2, vz: Math.sin(angle) * 2,
      life: 0.5, maxLife: 0.5,
    };
    scene.add(p);
    particles.push(p);
  }
}

function spawnDeathParticles(x, y, z) {
  for (let i = 0; i < 20; i++) {
    const geo = new THREE.BoxGeometry(0.15, 0.15, 0.15);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setHSL(Math.random(), 0.8, 0.5),
      emissive: 0xff4400, emissiveIntensity: 0.5,
    });
    const p = new THREE.Mesh(geo, mat);
    p.position.set(x, y + Math.random() * 1.5, z);
    const theta = Math.random() * Math.PI * 2;
    const phi   = (Math.random() - 0.5) * Math.PI;
    const spd   = 3 + Math.random() * 4;
    p.userData = {
      vx: Math.cos(theta)*Math.cos(phi)*spd,
      vy: Math.sin(phi)*spd + 2,
      vz: Math.sin(theta)*Math.cos(phi)*spd,
      life: 1.2, maxLife: 1.2,
    };
    scene.add(p);
    particles.push(p);
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.userData.life -= dt;
    if (p.userData.life <= 0) {
      scene.remove(p);
      particles.splice(i, 1);
      continue;
    }
    const t = 1 - p.userData.life / p.userData.maxLife;
    p.position.x += p.userData.vx * dt;
    p.position.y += p.userData.vy * dt;
    p.position.z += p.userData.vz * dt;
    p.userData.vy += CONFIG.GRAVITY * 0.5 * dt;
    p.material.opacity = 1 - t;
    p.material.transparent = true;
    p.rotation.x += dt * 5;
    p.rotation.y += dt * 7;
  }
}

/* ============================================================
   COLLISION DETECTION
   ============================================================ */
function checkCollisions() {
  const px = playerGroup.position.x;
  const py = playerGroup.position.y;
  const pz = 0; // player is always at z=0 in world; obstacles come to it

  const pw = CONFIG.PLAYER_WIDTH * 0.8;
  const ph = state.isSliding ? 0.7 : CONFIG.PLAYER_HEIGHT;
  const pd = CONFIG.PLAYER_DEPTH;

  // Coins
  for (let i = coins.length - 1; i >= 0; i--) {
    const c = coins[i];
    const dx = Math.abs(px - c.position.x);
    const dz = Math.abs(pz - c.position.z);
    const dy = Math.abs(py + 0.7 - c.position.y);

    const magnetRange = state.magnetActive ? 4 : 0;
    if (dx < 1.2 + magnetRange && dz < 1.5 + magnetRange && dy < 1.2 + magnetRange) {
      // Collect coin
      scene.remove(c);
      coins.splice(i, 1);
      state.coins++;
      state.score += CONFIG.COIN_VALUE;
      sfxCoin();
      spawnCoinParticles(c.position.x, c.position.y, c.position.z);
      showCoinPopup();
    }
  }

  // Obstacles
  if (state.shieldActive) return;

  for (const obs of obstacles) {
    const ox = obs.position.x;
    const oy = obs.position.y;
    const oz = obs.position.z;

    const ow = obs.userData.w * 0.8;
    const oh = obs.userData.h;

    const dx = Math.abs(px - ox);
    const dy = (py + ph/2) - oh/2;   // overlap
    const dz = Math.abs(pz - oz);

    if (dx < (pw/2 + ow/2) && dz < (pd/2 + 0.5) && dy < oh/2 + ph/2) {
      triggerDeath();
      return;
    }
  }
}

/* ============================================================
   PLAYER UPDATE
   ============================================================ */
function updatePlayer(dt, elapsed) {
  // Smooth lane transition
  const targetX = state.targetLaneX;
  playerGroup.position.x += (targetX - playerGroup.position.x) * Math.min(1, dt * 12);

  // Jump physics
  if (state.isJumping) {
    state.playerVY += CONFIG.GRAVITY * dt;
    state.playerY  += state.playerVY * dt;
    if (state.playerY <= 0) {
      state.playerY   = 0;
      state.playerVY  = 0;
      state.isJumping = false;
    }
  }
  playerGroup.position.y = state.playerY;

  // Slide
  if (state.isSliding) {
    state.slideTimer -= dt * 1000;
    if (state.slideTimer <= 0) {
      state.isSliding = false;
      playerGroup.scale.set(1, 1, 1);
    }
  }

  // Running animation (bob + arm swing)
  const runSpeed = state.speed / CONFIG.INITIAL_SPEED;
  const t = elapsed * runSpeed * 5;
  playerMesh.rotation.x = Math.sin(t) * 0.05;
  const armMeshes = playerGroup.children.filter((c,i) => i === 5 || i === 6); // approx arms
  armMeshes.forEach((a, i) => a.rotation.x = Math.sin(t + i * Math.PI) * 0.4);

  // Camera follow with slight tilt toward lane
  const camTargetX = playerGroup.position.x * 0.25;
  camera.position.x += (camTargetX - camera.position.x) * dt * 4;

  // Shield pulse
  if (playerShieldMesh.visible) {
    playerShieldMesh.material.opacity = 0.15 + Math.sin(elapsed * 6) * 0.12;
    playerShieldMesh.rotation.y = elapsed;
  }

  // Camera shake (on death)
  if (state.cameraShake > 0) {
    camera.position.x += (Math.random()-0.5) * state.cameraShake;
    camera.position.y = 4 + (Math.random()-0.5) * state.cameraShake;
    state.cameraShake *= 0.85;
    if (state.cameraShake < 0.01) state.cameraShake = 0;
  }
}

/* ============================================================
   TORCH ANIMATION
   ============================================================ */
function updateTorches(dt, elapsed) {
  for (const flame of torches) {
    if (!flame) continue;
    const flicker = 0.8 + Math.sin(elapsed * 20 + Math.random()) * 0.3;
    if (flame.userData && flame.userData.light) {
      flame.userData.light.intensity = flicker * 1.4;
    }
    flame.scale.y = 0.9 + Math.sin(elapsed * 15) * 0.15;
    flame.rotation.y = elapsed * 3;
  }
}

/* ============================================================
   POWERUPS
   ============================================================ */
function activateShield() {
  state.shieldActive = true;
  state.powerupTimer = CONFIG.POWERUP_DURATION;
  playerShieldMesh.visible = true;
  showPowerupHUD('🛡️');
}
function activateMagnet() {
  state.magnetActive = true;
  state.powerupTimer = CONFIG.POWERUP_DURATION;
  showPowerupHUD('🧲');
}
function updatePowerup(dt) {
  if (state.powerupTimer > 0) {
    state.powerupTimer -= dt * 1000;
    const pct = Math.max(0, state.powerupTimer / CONFIG.POWERUP_DURATION);
    const bar = document.getElementById('powerupBar');
    if (bar) bar.style.width = (pct * 100) + '%';

    if (state.powerupTimer <= 0) {
      state.shieldActive      = false;
      state.magnetActive      = false;
      playerShieldMesh.visible= false;
      document.getElementById('powerupIndicator').classList.add('hidden');
    }
  }
}

/* ============================================================
   SCORE / HUD
   ============================================================ */
let _hudUpdateTimer = 0;
function updateHUD(dt, elapsed) {
  _hudUpdateTimer += dt;
  if (_hudUpdateTimer < 0.05) return; // cap DOM updates to 20/s
  _hudUpdateTimer = 0;

  document.getElementById('scoreValue').textContent    = Math.floor(state.score);
  document.getElementById('distanceValue').textContent = Math.floor(state.distance) + ' m';
  document.getElementById('coinsValue').textContent    = state.coins;

  // Speed bars
  const speedBars = document.querySelectorAll('.sb');
  const speedPct  = (state.speed - CONFIG.INITIAL_SPEED) / (CONFIG.MAX_SPEED - CONFIG.INITIAL_SPEED);
  const activeBars = Math.round(speedPct * 5);
  speedBars.forEach((sb, i) => {
    sb.classList.toggle('active', i < activeBars);
  });
}

function showCoinPopup() {
  const div   = document.createElement('div');
  div.className = 'coin-popup';
  div.textContent = '+' + CONFIG.COIN_VALUE;
  div.style.left  = (30 + Math.random() * 30) + 'vw';
  div.style.top   = (30 + Math.random() * 20) + 'vh';
  document.body.appendChild(div);
  setTimeout(() => div.remove(), 900);
}

function showPowerupHUD(icon) {
  document.getElementById('powerupIcon').textContent = icon;
  document.getElementById('powerupIndicator').classList.remove('hidden');
  document.getElementById('powerupBar').style.width = '100%';
}

/* ============================================================
   DEATH / GAME OVER
   ============================================================ */
function triggerDeath() {
  if (state.dead) return;
  state.dead    = true;
  state.running = false;
  sfxDeath();
  state.cameraShake = 0.5;
  spawnDeathParticles(playerGroup.position.x, playerGroup.position.y + 1, 0);

  // Update best score
  if (state.score > state.bestScore) {
    state.bestScore = state.score;
    localStorage.setItem('templeRunBest', state.bestScore);
  }

  setTimeout(() => showGameOver(), 1200);
}

function showGameOver() {
  document.getElementById('hud').classList.add('hidden');
  document.getElementById('finalScore').textContent    = Math.floor(state.score);
  document.getElementById('finalDistance').textContent = Math.floor(state.distance) + ' m';
  document.getElementById('finalCoins').textContent    = state.coins;

  const best = state.bestScore;
  document.getElementById('finalBestValue').textContent = best;

  const isNewBest = Math.floor(state.score) >= best && state.score > 0;
  document.getElementById('newBestRow').style.display  = isNewBest ? 'flex' : 'none';
  document.getElementById('prevBestRow').style.display = isNewBest ? 'none' : 'flex';
  if (isNewBest) document.getElementById('finalBest').textContent = Math.floor(state.score);

  showScreen('gameOverScreen');
}

/* ============================================================
   GAME RESET
   ============================================================ */
function resetGame() {
  // Clear scene objects
  for (const obs of obstacles) {
    if (obs.userData.glow) scene.remove(obs.userData.glow);
    scene.remove(obs);
  }
  for (const c of coins)        scene.remove(c);
  for (const p of particles)    scene.remove(p);
  for (const seg of pathSegments) scene.remove(seg);

  obstacles   = [];
  coins       = [];
  particles   = [];
  pathSegments= [];
  torches     = [];
  _lastObstacleZ = -CONFIG.OBSTACLE_MIN_GAP * 2;
  _lastCoinZ     = -30;

  // Reset state
  state.running      = false;
  state.paused       = false;
  state.dead         = false;
  state.score        = 0;
  state.distance     = 0;
  state.coins        = 0;
  state.speed        = CONFIG.INITIAL_SPEED;
  state.lane         = 1;
  state.targetLaneX  = LANE_X[1];
  state.playerY      = 0;
  state.playerVY     = 0;
  state.isJumping    = false;
  state.isSliding    = false;
  state.slideTimer   = 0;
  state.shieldActive = false;
  state.magnetActive = false;
  state.powerupTimer = 0;
  state.pathZ        = 0;
  state.cameraShake  = 0;

  playerGroup.position.set(LANE_X[1], 0, 0);
  playerGroup.scale.set(1, 1, 1);
  playerGroup.rotation.set(0, 0, 0);
  playerShieldMesh.visible = false;

  camera.position.set(0, 4, 8);
  camera.lookAt(0, 1.5, -10);

  document.getElementById('powerupIndicator').classList.add('hidden');

  // Rebuild path
  initPath();
}

/* ============================================================
   GAME LOOP
   ============================================================ */
let _elapsed = 0;

function gameLoop(timestamp) {
  state.animFrameId = requestAnimationFrame(gameLoop);

  if (!state.clock) {
    state.clock = { prev: timestamp };
    return;
  }
  const dt = Math.min((timestamp - state.clock.prev) / 1000, 0.05);
  state.clock.prev = timestamp;

  if (!state.running || state.paused || state.dead) {
    // Still render even when paused for particles fading, etc.
    updateParticles(dt);
    updateTorches(dt, _elapsed);
    renderer.render(scene, camera);
    return;
  }

  _elapsed += dt;

  // Speed scaling
  if (state.speed < CONFIG.MAX_SPEED) {
    state.speed += CONFIG.SPEED_INCREMENT * dt * 60;
  }

  // Score
  state.distance += state.speed * dt;
  state.score    += CONFIG.DISTANCE_SCORE * state.speed * dt * 0.1;

  // Path
  updatePath(dt);

  // Spawn
  spawnObstacles(dt);
  spawnCoins();

  // Update
  updateObstacles(dt);
  updateCoins(dt, _elapsed);
  updateParticles(dt);
  updateTorches(dt, _elapsed);
  updatePlayer(dt, _elapsed);
  updatePowerup(dt);

  // Collision
  checkCollisions();

  // HUD
  updateHUD(dt, _elapsed);

  renderer.render(scene, camera);
}

/* ============================================================
   INPUT
   ============================================================ */
const keys = {};

window.addEventListener('keydown', e => {
  if (keys[e.code]) return;
  keys[e.code] = true;

  if (!state.running) return;

  switch (e.code) {
    case 'ArrowLeft':
    case 'KeyA':
      if (state.lane > 0) {
        state.lane--;
        state.targetLaneX = LANE_X[state.lane];
        sfxLaneSwitch();
      }
      break;

    case 'ArrowRight':
    case 'KeyD':
      if (state.lane < 2) {
        state.lane++;
        state.targetLaneX = LANE_X[state.lane];
        sfxLaneSwitch();
      }
      break;

    case 'ArrowUp':
    case 'KeyW':
    case 'Space':
      if (!state.isJumping && !state.isSliding) {
        state.isJumping = true;
        state.playerVY  = CONFIG.JUMP_FORCE;
        sfxJump();
      }
      break;

    case 'ArrowDown':
    case 'KeyS':
      if (!state.isJumping && !state.isSliding) {
        state.isSliding  = true;
        state.slideTimer = CONFIG.SLIDE_DURATION;
        playerGroup.scale.set(1, 0.45, 1);
        sfxSlide();
      }
      break;

    case 'KeyP':
    case 'Escape':
      togglePause();
      break;
  }
});

window.addEventListener('keyup', e => { keys[e.code] = false; });

/* Touch / Swipe Controls */
let touchStartX = 0, touchStartY = 0;
window.addEventListener('touchstart', e => {
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
}, { passive: true });
window.addEventListener('touchend', e => {
  if (!state.running) return;
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  const adx = Math.abs(dx), ady = Math.abs(dy);

  if (adx > 20 || ady > 20) {
    if (adx > ady) {
      // Horizontal swipe
      if (dx < 0 && state.lane > 0) { state.lane--; state.targetLaneX = LANE_X[state.lane]; sfxLaneSwitch(); }
      if (dx > 0 && state.lane < 2) { state.lane++; state.targetLaneX = LANE_X[state.lane]; sfxLaneSwitch(); }
    } else {
      if (dy < 0 && !state.isJumping) { state.isJumping = true; state.playerVY = CONFIG.JUMP_FORCE; sfxJump(); }
      if (dy > 0 && !state.isSliding) {
        state.isSliding = true; state.slideTimer = CONFIG.SLIDE_DURATION;
        playerGroup.scale.set(1, 0.45, 1); sfxSlide();
      }
    }
  }
}, { passive: true });

/* ============================================================
   PAUSE
   ============================================================ */
function togglePause() {
  if (state.dead) return;
  state.paused = !state.paused;
  if (state.paused) {
    document.getElementById('pauseScore').textContent    = Math.floor(state.score);
    document.getElementById('pauseDistance').textContent = Math.floor(state.distance) + ' m';
    document.getElementById('pauseCoins').textContent    = state.coins;
    showScreen('pauseScreen');
  } else {
    hideScreen('pauseScreen');
    state.clock.prev = performance.now(); // reset dt after pause
  }
}

/* ============================================================
   SCREEN MANAGEMENT
   ============================================================ */
function showScreen(id) {
  const el = document.getElementById(id);
  el.classList.remove('hidden');
  requestAnimationFrame(() => el.classList.add('active'));
}
function hideScreen(id) {
  const el = document.getElementById(id);
  el.classList.remove('active');
  setTimeout(() => el.classList.add('hidden'), 400);
}

/* ============================================================
   BUTTON WIRING
   ============================================================ */
function startGame() {
  hideScreen('startScreen');
  document.getElementById('hud').classList.remove('hidden');
  state.running = true;
  state.clock   = null;
  _elapsed      = 0;
}

document.getElementById('startBtn').addEventListener('click', () => {
  ensureAudio();
  resetGame();
  startGame();
});

document.getElementById('pauseBtn').addEventListener('click', () => { togglePause(); });

document.getElementById('resumeBtn').addEventListener('click', () => {
  state.paused = false;
  hideScreen('pauseScreen');
  state.clock  = { prev: performance.now() };
});

document.getElementById('pauseRestartBtn').addEventListener('click', () => {
  hideScreen('pauseScreen');
  resetGame();
  setTimeout(() => startGame(), 100);
});

document.getElementById('pauseMenuBtn').addEventListener('click', () => {
  state.running = false;
  state.paused  = false;
  hideScreen('pauseScreen');
  document.getElementById('hud').classList.add('hidden');
  state.bestScore = parseInt(localStorage.getItem('templeRunBest') || '0');
  document.getElementById('startBestValue').textContent = state.bestScore;
  showScreen('startScreen');
});

document.getElementById('restartBtn').addEventListener('click', () => {
  hideScreen('gameOverScreen');
  document.getElementById('hud').classList.remove('hidden');
  resetGame();
  setTimeout(() => startGame(), 100);
});

document.getElementById('menuBtn').addEventListener('click', () => {
  hideScreen('gameOverScreen');
  document.getElementById('hud').classList.add('hidden');
  state.bestScore = parseInt(localStorage.getItem('templeRunBest') || '0');
  document.getElementById('startBestValue').textContent = state.bestScore;
  showScreen('startScreen');
});

/* ============================================================
   RESIZE
   ============================================================ */
function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

/* ============================================================
   BOOT
   ============================================================ */
function boot() {
  // Load best score
  state.bestScore = parseInt(localStorage.getItem('templeRunBest') || '0');
  document.getElementById('startBestValue').textContent = state.bestScore;

  initThree();
  initPath();

  // Start render loop immediately (for start screen ambient)
  requestAnimationFrame(gameLoop);

  // Hide loading
  const loading = document.getElementById('loadingScreen');
  loading.classList.remove('active');
  setTimeout(() => loading.classList.add('hidden'), 500);

  showScreen('startScreen');
}

window.addEventListener('load', boot);
