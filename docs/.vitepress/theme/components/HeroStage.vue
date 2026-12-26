<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter, withBase } from 'vitepress';
import { heroPulseTabs, heroTiles, type HeroTile } from '../data/homeData';

const props = defineProps<{
  paused: boolean;
  replayKey: number;
}>();

const router = useRouter();

const activeTabId = ref(heroPulseTabs[0].id);
const activeTileId = ref<string | null>(null);
const introPlaying = ref(false);
const hasUserPickedTab = ref(false);
const isReducedMotion = ref(false);

let cycleTimer: ReturnType<typeof setInterval> | null = null;
let introTimer: ReturnType<typeof setTimeout> | null = null;

const activeTab = computed(
  () => heroPulseTabs.find((tab) => tab.id === activeTabId.value) ?? heroPulseTabs[0],
);

const activeTile = computed(
  () => heroTiles.find((tile) => tile.id === activeTileId.value) ?? null,
);

const stopCycle = () => {
  if (cycleTimer !== null) {
    clearInterval(cycleTimer);
    cycleTimer = null;
  }
};

const startCycle = () => {
  stopCycle();
  if (props.paused || isReducedMotion.value || hasUserPickedTab.value) return;
  cycleTimer = setInterval(() => {
    const idx = heroPulseTabs.findIndex((tab) => tab.id === activeTabId.value);
    const next = heroPulseTabs[(idx + 1) % heroPulseTabs.length];
    activeTabId.value = next.id;
  }, 4500);
};

const selectTab = (tabId: string) => {
  activeTabId.value = tabId;
  hasUserPickedTab.value = true;
  stopCycle();
};

const playIntro = () => {
  if (introTimer !== null) {
    clearTimeout(introTimer);
    introTimer = null;
  }
  if (isReducedMotion.value) {
    introPlaying.value = false;
    return;
  }
  introPlaying.value = true;
  introTimer = setTimeout(() => {
    introPlaying.value = false;
  }, 1500);
};

const handleTileClick = (tile: HeroTile) => {
  if (tile.href.startsWith('#')) {
    const el = document.querySelector(tile.href);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }
  router.go(withBase(tile.href));
};

watch(
  () => props.paused,
  (val) => {
    if (val) {
      stopCycle();
    } else {
      startCycle();
    }
  },
);

watch(
  () => props.replayKey,
  (next, prev) => {
    if (next !== prev) {
      hasUserPickedTab.value = false;
      activeTabId.value = heroPulseTabs[0].id;
      playIntro();
      startCycle();
    }
  },
);

onMounted(() => {
  isReducedMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  playIntro();
  startCycle();
});

onBeforeUnmount(() => {
  stopCycle();
  if (introTimer !== null) {
    clearTimeout(introTimer);
  }
});
</script>

<template>
  <div
    class="stage-shell"
    :class="{
      'is-paused': paused,
      'is-intro': introPlaying,
    }"
  >
    <!-- Wireframe Sketch Intro -->
    <div :key="`wire-${replayKey}`" class="wireframe-layer" aria-hidden="true">
      <svg viewBox="0 0 560 480" fill="none" class="wireframe-svg">
        <ellipse
          cx="280"
          cy="240"
          rx="236"
          ry="136"
          transform="rotate(-14 280 240)"
          class="wf-stroke wf-orbit"
          pathLength="1"
        />
        <ellipse
          cx="280"
          cy="240"
          rx="186"
          ry="104"
          transform="rotate(11 280 240)"
          class="wf-stroke wf-orbit-2"
          pathLength="1"
        />
        <rect
          x="178"
          y="78"
          width="204"
          height="324"
          rx="32"
          class="wf-stroke wf-device"
          pathLength="1"
        />
        <rect
          x="194"
          y="96"
          width="172"
          height="288"
          rx="22"
          class="wf-stroke wf-screen"
          pathLength="1"
        />
        <rect x="242" y="106" width="76" height="10" rx="5" class="wf-stroke wf-ui" pathLength="1" />
        <rect x="210" y="142" width="140" height="44" rx="12" class="wf-stroke wf-ui" pathLength="1" />
        <rect x="210" y="200" width="140" height="44" rx="12" class="wf-stroke wf-ui" pathLength="1" />
        <rect x="210" y="258" width="140" height="44" rx="12" class="wf-stroke wf-ui" pathLength="1" />
        <rect x="236" y="366" width="88" height="4" rx="2" class="wf-stroke wf-ui" pathLength="1" />
        <!-- Tile placeholders -->
        <rect x="74" y="122" width="54" height="54" rx="15" class="wf-stroke wf-tile" pathLength="1" />
        <rect x="424" y="88" width="54" height="54" rx="15" class="wf-stroke wf-tile" pathLength="1" />
        <rect x="454" y="220" width="54" height="54" rx="15" class="wf-stroke wf-tile" pathLength="1" />
        <rect x="46" y="268" width="54" height="54" rx="15" class="wf-stroke wf-tile" pathLength="1" />
        <rect x="122" y="368" width="50" height="50" rx="14" class="wf-stroke wf-tile" pathLength="1" />
        <rect x="382" y="352" width="50" height="50" rx="14" class="wf-stroke wf-tile" pathLength="1" />
      </svg>
    </div>

    <!-- Real 3D Isometric Stage -->
    <div :key="`stage-${replayKey}`" class="scene-real">
      <!-- Ambient glows -->
      <div class="ambient-glow glow-blue" aria-hidden="true" />
      <div class="ambient-glow glow-warm" aria-hidden="true" />

      <!-- Dual Tilted Orbits + Runner Dot -->
      <svg viewBox="0 0 600 500" class="orbit-svg" aria-hidden="true">
        <defs>
          <path
            id="dha-orbit-path"
            d="M 52,250 A 248,136 0 1,1 548,250 A 248,136 0 1,1 52,250"
          />
        </defs>
        <g transform="rotate(-14 300 250)">
          <use href="#dha-orbit-path" class="orbit-track-solid" />
          <circle r="4.5" class="orbit-runner" />
        </g>
        <g transform="rotate(12 300 250)">
          <ellipse cx="300" cy="250" rx="212" ry="112" class="orbit-track-dashed" />
        </g>
        <!-- Decorative sparkles -->
        <path
          d="M 488 78 L 491 88 L 501 91 L 491 94 L 488 104 L 485 94 L 475 91 L 485 88 Z"
          class="sparkle sp-1"
        />
        <path
          d="M 96 106 L 98 113 L 105 115 L 98 117 L 96 124 L 94 117 L 87 115 L 94 113 Z"
          class="sparkle sp-2"
        />
        <circle cx="146" cy="404" r="3.5" class="pulse-dot pd-1" />
        <circle cx="468" cy="368" r="3" class="pulse-dot pd-2" />
        <circle cx="524" cy="196" r="2.5" class="pulse-dot pd-3" />
      </svg>

      <!-- Floating 3D Emblem above Console -->
      <div class="floating-emblem" aria-hidden="true">
        <img :src="withBase('/logo.png')" alt="" class="emblem-img" />
      </div>

      <!-- 3D Isometric Console Card with Interactive Live Pulse -->
      <div class="console-perspective">
        <div class="console-body">
          <div class="console-depth" aria-hidden="true" />
          <div class="console-bezel">
            <div class="console-screen">
              <!-- Screen Top Bar -->
              <div class="screen-top">
                <div class="screen-brand">
                  <span class="live-indicator" />
                  <span class="screen-title">实时脉搏</span>
                </div>
                <span class="screen-source-pill">{{ activeTab.sourceLabel }}</span>
              </div>

              <!-- Interactive Channel Switcher -->
              <div class="screen-tabs" role="tablist" aria-label="热榜频道演示">
                <button
                  v-for="tab in heroPulseTabs"
                  :key="tab.id"
                  type="button"
                  role="tab"
                  :aria-selected="activeTabId === tab.id"
                  class="screen-tab"
                  :class="{ 'is-active': activeTabId === tab.id }"
                  :style="{ '--tab-accent': tab.accent }"
                  @click="selectTab(tab.id)"
                >
                  {{ tab.label }}
                </button>
              </div>

              <!-- Animated Live Feed Items -->
              <div :key="activeTab.id" class="screen-feed feed-enter">
                <div
                  v-for="item in activeTab.items"
                  :key="item.rank + item.title"
                  class="feed-card"
                >
                  <div class="feed-card-head">
                    <span class="feed-rank" :style="{ '--tab-accent': activeTab.accent }">
                      {{ item.rank }}
                    </span>
                    <span class="feed-tag">{{ item.tag }}</span>
                    <span class="feed-meta">{{ item.meta }}</span>
                  </div>
                  <div class="feed-title">{{ item.title }}</div>
                  <div class="feed-summary">{{ item.summary }}</div>
                </div>
              </div>

              <!-- Screen Bottom Endpoint Bar -->
              <div class="screen-footer">
                <span class="endpoint-dot" :style="{ backgroundColor: activeTab.accent }" />
                <code class="endpoint-code">{{ activeTab.endpoint }}</code>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 6 Orbiting 3D Claymorphic Plugin Tiles -->
      <button
        v-for="tile in heroTiles"
        :key="tile.id"
        type="button"
        class="plugin-tile"
        :class="tile.positionClass"
        :style="{
          '--tile-tint': tile.tint,
          '--tile-tint-dark': tile.tintDark,
          '--tile-side': tile.side,
          '--tile-edge': tile.edge,
          '--tile-ink': tile.ink,
          '--tile-delay': tile.delay,
          '--tile-duration': tile.floatDuration,
        }"
        @mouseenter="activeTileId = tile.id"
        @mouseleave="activeTileId = null"
        @focus="activeTileId = tile.id"
        @blur="activeTileId = null"
        @click="handleTileClick(tile)"
      >
        <span class="tile-face">
          <!-- Crisp Inline SVG Icons -->
          <svg v-if="tile.icon === 'sources'" viewBox="0 0 24 24" class="tile-icon" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3 4 7l8 4 8-4-8-4Z" />
            <path d="m4 12 8 4 8-4" />
            <path d="m4 17 8 4 8-4" />
          </svg>
          <svg v-else-if="tile.icon === 'brief'" viewBox="0 0 24 24" class="tile-icon" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3c.6 2.8 2.4 4.6 5.2 5.2-2.8.6-4.6 2.4-5.2 5.2-.6-2.8-2.4-4.6-5.2-5.2C9.6 7.6 11.4 5.8 12 3Z" />
            <path d="M5 17h14" />
            <path d="M5 21h9" />
          </svg>
          <svg v-else-if="tile.icon === 'workflow'" viewBox="0 0 24 24" class="tile-icon" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="4" width="6" height="6" rx="1.5" />
            <rect x="15" y="4" width="6" height="6" rx="1.5" />
            <rect x="9" y="14" width="6" height="6" rx="1.5" />
            <path d="M9 7h6M12 10v4" />
          </svg>
          <svg v-else-if="tile.icon === 'admin'" viewBox="0 0 24 24" class="tile-icon" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <line x1="4" y1="6" x2="20" y2="6" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="18" x2="20" y2="18" />
            <circle cx="9" cy="6" r="2" fill="currentColor" />
            <circle cx="15" cy="12" r="2" fill="currentColor" />
            <circle cx="11" cy="18" r="2" fill="currentColor" />
          </svg>
          <svg v-else-if="tile.icon === 'cli'" viewBox="0 0 24 24" class="tile-icon" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="m5 7 5 5-5 5" />
            <line x1="12" y1="17" x2="19" y2="17" />
          </svg>
          <svg v-else viewBox="0 0 24 24" class="tile-icon" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3a3 3 0 0 0-3 3v1H6a2 2 0 0 0-2 2v3h1a2.5 2.5 0 0 1 0 5H4v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3V6a3 3 0 0 0-3-3Z" />
          </svg>
        </span>
        <span class="tile-label">{{ tile.label }}</span>
      </button>

      <!-- Stage Bottom Dynamic Caption -->
      <div class="stage-caption">
        <span class="caption-line" />
        <Transition name="caption-fade" mode="out-in">
          <span v-if="activeTile" :key="activeTile.id" class="caption-text is-highlight">
            {{ activeTile.title }} — {{ activeTile.caption }}
          </span>
          <span v-else key="default" class="caption-text">
            CLICK TABS OR TILES TO EXPLORE
          </span>
        </Transition>
        <span class="caption-line" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.stage-shell {
  position: relative;
  width: 100%;
  height: 640px;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
}

/* Wireframe Intro Overlay */
.wireframe-layer {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  opacity: 0;
  z-index: 20;
}

.stage-shell.is-intro .wireframe-layer {
  animation: wf-visibility 1.45s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.wireframe-svg {
  width: 100%;
  max-width: 560px;
  height: auto;
}

.wf-stroke {
  stroke: #5b73d8;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
}

.stage-shell.is-intro .wf-stroke {
  animation: wf-draw 1.15s cubic-bezier(0.25, 0.9, 0.3, 1) forwards;
}

.wf-orbit {
  opacity: 0.45;
  animation-delay: 0.05s !important;
}
.wf-orbit-2 {
  opacity: 0.3;
  animation-delay: 0.14s !important;
}
.wf-device {
  stroke-width: 1.8;
  animation-delay: 0.08s !important;
}
.wf-screen {
  opacity: 0.7;
  animation-delay: 0.16s !important;
}
.wf-ui {
  stroke: #e85d3f;
  opacity: 0.65;
  animation-delay: 0.28s !important;
}
.wf-tile {
  stroke: #6f84de;
  opacity: 0.72;
  animation-delay: 0.22s !important;
}

@keyframes wf-draw {
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes wf-visibility {
  0% {
    opacity: 0;
    transform: scale(0.96);
  }
  12% {
    opacity: 1;
    transform: scale(1);
  }
  74% {
    opacity: 1;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(1.03);
  }
}

/* Real Stage Reveal */
.scene-real {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: stage-enter 0.85s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.stage-shell.is-intro .scene-real {
  opacity: 0;
  animation: stage-enter 0.9s cubic-bezier(0.22, 1, 0.36, 1) 0.95s forwards;
}

@keyframes stage-enter {
  0% {
    opacity: 0;
    transform: translateY(18px) scale(0.95);
    filter: blur(4px);
  }
  100% {
    opacity: 1;
    transform: translateY(0) scale(1);
    filter: blur(0);
  }
}

/* Ambient Glows */
.ambient-glow {
  position: absolute;
  border-radius: 999px;
  filter: blur(64px);
  pointer-events: none;
  z-index: 0;
}

.glow-blue {
  width: 340px;
  height: 340px;
  background: rgba(88, 118, 224, 0.22);
  top: 40px;
  left: 60px;
}

.glow-warm {
  width: 260px;
  height: 260px;
  background: rgba(232, 93, 63, 0.16);
  bottom: 70px;
  right: 70px;
}

/* Orbit SVG */
.orbit-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}

.orbit-track-solid {
  fill: none;
  stroke: rgba(94, 118, 202, 0.24);
  stroke-width: 1.25;
}

.orbit-track-dashed {
  fill: none;
  stroke: rgba(232, 93, 63, 0.2);
  stroke-width: 1.1;
  stroke-dasharray: 4 7;
}

.orbit-runner {
  fill: #e85d3f;
  filter: drop-shadow(0 0 6px rgba(232, 93, 63, 0.65));
  offset-path: path('M 52,250 A 248,136 0 1,1 548,250 A 248,136 0 1,1 52,250');
  animation: orbit-run 18s linear infinite;
}

@keyframes orbit-run {
  from {
    offset-distance: 0%;
  }
  to {
    offset-distance: 100%;
  }
}

.sparkle {
  fill: #7c95e4;
  opacity: 0.7;
  transform-box: fill-box;
  transform-origin: center;
  animation: sparkle-breathe 4.4s ease-in-out infinite;
}

.sp-2 {
  fill: #e85d3f;
  animation-delay: -1.8s;
}

@keyframes sparkle-breathe {
  0%,
  100% {
    transform: scale(0.8) rotate(0deg);
    opacity: 0.35;
  }
  50% {
    transform: scale(1.15) rotate(18deg);
    opacity: 0.9;
  }
}

.pulse-dot {
  fill: #5e76ca;
  animation: dot-pulse 3.6s ease-in-out infinite;
}
.pd-2 {
  fill: #e85d3f;
  animation-delay: -1.1s;
}
.pd-3 {
  fill: #58a68e;
  animation-delay: -2.2s;
}

@keyframes dot-pulse {
  0%,
  100% {
    opacity: 0.28;
  }
  50% {
    opacity: 0.85;
  }
}

/* Floating Brand Emblem */
.floating-emblem {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%) rotate(-8deg);
  z-index: 8;
  width: 66px;
  height: 66px;
  border-radius: 19px;
  padding: 5px;
  background: linear-gradient(145deg, #ffffff 0%, #eef2fc 100%);
  border: 1px solid rgba(255, 255, 255, 0.95);
  box-shadow:
    1px 3px 0 #c9d4f0,
    2px 6px 0 #b1bfe3,
    0 18px 34px -10px rgba(38, 51, 77, 0.32);
  animation: emblem-float 6s ease-in-out infinite;
  pointer-events: none;
}

.emblem-img {
  width: 100%;
  height: 100%;
  border-radius: 15px;
  object-fit: cover;
  display: block;
}

@keyframes emblem-float {
  0%,
  100% {
    transform: translateX(-50%) translateY(0) rotate(-8deg);
  }
  50% {
    transform: translateX(-50%) translateY(-10px) rotate(-4deg);
  }
}

/* 3D Isometric Console Card */
.console-perspective {
  position: relative;
  z-index: 5;
  perspective: 1200px;
  margin-top: -16px;
}

.console-body {
  position: relative;
  width: 344px;
  transform-style: preserve-3d;
  transform: rotateX(6deg) rotateY(-10deg) rotateZ(1.5deg);
  transition: transform 0.55s cubic-bezier(0.22, 1, 0.36, 1);
  animation: console-hover 8s ease-in-out infinite;
}

.console-perspective:hover .console-body {
  transform: rotateX(1deg) rotateY(-2deg) rotateZ(0deg) translateY(-4px);
  animation-play-state: paused;
}

@keyframes console-hover {
  0%,
  100% {
    transform: rotateX(6deg) rotateY(-10deg) rotateZ(1.5deg) translateY(0);
  }
  50% {
    transform: rotateX(4.5deg) rotateY(-7.5deg) rotateZ(0.8deg) translateY(-7px);
  }
}

.console-depth {
  position: absolute;
  inset: 0;
  border-radius: 30px;
  background: linear-gradient(160deg, #cfd8ee 0%, #b7c4e4 100%);
  transform: translate(9px, 11px) translateZ(-12px);
  box-shadow: 0 28px 54px -18px rgba(31, 45, 79, 0.35);
}

.console-bezel {
  position: relative;
  border-radius: 30px;
  padding: 10px;
  background: linear-gradient(145deg, #ffffff 0%, #eef2fb 60%, #dfe7f8 100%);
  border: 1px solid rgba(255, 255, 255, 0.96);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 2px 6px rgba(38, 51, 77, 0.08),
    0 18px 38px -14px rgba(38, 51, 77, 0.24);
}

.console-screen {
  border-radius: 22px;
  background: #fbfcff;
  border: 1px solid #e4e9f4;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.screen-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.screen-brand {
  display: flex;
  align-items: center;
  gap: 6px;
}

.live-indicator {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #34a875;
  box-shadow: 0 0 0 3px rgba(52, 168, 117, 0.2);
  animation: live-ping 2.2s ease-in-out infinite;
}

@keyframes live-ping {
  0%,
  100% {
    box-shadow: 0 0 0 2px rgba(52, 168, 117, 0.2);
  }
  50% {
    box-shadow: 0 0 0 5px rgba(52, 168, 117, 0.06);
  }
}

.screen-title {
  font-size: 13px;
  font-weight: 600;
  color: #222631;
}

.screen-source-pill {
  font-size: 10px;
  font-weight: 500;
  color: #59677e;
  background: #edf0f7;
  padding: 3px 8px;
  border-radius: 999px;
}

.screen-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  background: #eef1f7;
  padding: 3px;
  border-radius: 12px;
}

.screen-tab {
  border: 0;
  background: transparent;
  padding: 5px 4px;
  border-radius: 9px;
  font-size: 11px;
  font-weight: 550;
  color: #636d80;
  cursor: pointer;
  transition: all 0.2s ease;
  white-space: nowrap;
}

.screen-tab:hover {
  color: #222631;
}

.screen-tab.is-active {
  background: #ffffff;
  color: var(--tab-accent, #506bdf);
  box-shadow: 0 1px 4px rgba(34, 38, 49, 0.1);
}

.screen-feed {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-height: 224px;
}

.feed-card {
  border-radius: 14px;
  padding: 8px 10px;
  background: #f4f6fb;
  border: 1px solid #e8ecf5;
  transition:
    transform 0.2s ease,
    border-color 0.2s ease,
    background 0.2s ease;
}

.feed-card:hover {
  background: #ffffff;
  border-color: #d2dcef;
  transform: translateX(2px);
}

.feed-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.feed-rank {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
  color: #ffffff;
  background: var(--tab-accent, #506bdf);
  border-radius: 6px;
  padding: 1px 5px;
  line-height: 1.4;
}

.feed-tag {
  font-size: 10px;
  font-weight: 500;
  color: #46546d;
  background: #e6ebf5;
  border-radius: 5px;
  padding: 1px 5px;
}

.feed-meta {
  margin-left: auto;
  font-size: 10px;
  color: #7c8599;
  font-variant-numeric: tabular-nums;
}

.feed-title {
  font-size: 12px;
  font-weight: 600;
  color: #222631;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.feed-summary {
  margin-top: 2px;
  font-size: 10.5px;
  color: #6b7485;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.screen-footer {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  border-radius: 10px;
  background: #edf0f7;
  border: 1px solid #e1e6f0;
}

.endpoint-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
}

.endpoint-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  color: #424c60;
  background: transparent;
  padding: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.feed-enter {
  animation: feed-pop-in 0.24s cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes feed-pop-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* 6 Orbiting 3D Claymorphic Tiles */
.plugin-tile {
  position: absolute;
  z-index: 7;
  border: 0;
  background: transparent;
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  animation: tile-float var(--tile-duration, 6.4s) ease-in-out var(--tile-delay, 0s) infinite;
  transition: z-index 0.1s;
}

.plugin-tile:hover,
.plugin-tile:focus-visible {
  z-index: 15;
  outline: none;
}

.tile-face {
  width: 58px;
  height: 58px;
  border-radius: 17px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--tile-ink);
  background: linear-gradient(145deg, #ffffff 8%, #fbfcff 46%, var(--tile-tint) 100%);
  border: 1px solid #ffffff;
  transform: perspective(500px) rotateX(12deg) rotateY(-16deg);
  box-shadow:
    1px 2px 0 var(--tile-side),
    2px 4px 0 var(--tile-side),
    3px 6px 0 var(--tile-edge),
    0 16px 28px -10px rgba(38, 51, 77, 0.28);
  transition:
    transform 0.3s cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}

.plugin-tile:hover .tile-face,
.plugin-tile:focus-visible .tile-face {
  transform: perspective(500px) rotateX(2deg) rotateY(-4deg) translateY(-6px) scale(1.1);
  box-shadow:
    1px 3px 0 var(--tile-side),
    2px 6px 0 var(--tile-side),
    3px 8px 0 var(--tile-edge),
    0 24px 36px -12px rgba(38, 51, 77, 0.34);
}

.tile-icon {
  width: 24px;
  height: 24px;
}

.tile-label {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  color: #59657c;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid rgba(220, 227, 240, 0.9);
  backdrop-filter: blur(8px);
  padding: 2px 7px;
  border-radius: 999px;
  white-space: nowrap;
  box-shadow: 0 4px 12px -4px rgba(38, 51, 77, 0.14);
}

@keyframes tile-float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-9px);
  }
}

/* Tile Positions */
.tile-sources {
  top: 78px;
  left: 34px;
}
.tile-brief {
  top: 62px;
  right: 36px;
}
.tile-workflow {
  top: 224px;
  right: 6px;
}
.tile-admin {
  top: 246px;
  left: 8px;
}
.tile-cli {
  bottom: 84px;
  left: 44px;
}
.tile-skill {
  bottom: 82px;
  right: 34px;
}

/* Stage Caption */
.stage-caption {
  position: absolute;
  bottom: 4px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(94%, 490px);
  justify-content: center;
  z-index: 6;
}

.caption-line {
  height: 1px;
  width: 24px;
  background: #d5dce9;
  flex-shrink: 0;
}

.caption-text {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  letter-spacing: 0.1em;
  color: #7c869b;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.caption-text.is-highlight {
  font-family: inherit;
  letter-spacing: 0;
  font-size: 11.5px;
  color: #3f4b63;
  font-weight: 500;
}

.caption-fade-enter-active,
.caption-fade-leave-active {
  transition: opacity 0.2s ease;
}
.caption-fade-enter-from,
.caption-fade-leave-to {
  opacity: 0;
}

/* Paused state */
.stage-shell.is-paused *,
.stage-shell.is-paused *::before,
.stage-shell.is-paused *::after {
  animation-play-state: paused !important;
}

/* Responsive */
@media (max-width: 1180px) {
  .tile-sources {
    left: 6px;
  }
  .tile-brief {
    right: 6px;
  }
  .tile-admin {
    left: -2px;
  }
  .tile-workflow {
    right: -2px;
  }
}

@media (max-width: 960px) {
  .stage-shell {
    height: auto;
    min-height: 460px;
    padding: 36px 0 42px;
  }
  .console-body {
    width: min(330px, 86vw);
    transform: none;
    animation: none;
  }
  .console-depth {
    display: none;
  }
  .floating-emblem {
    top: 2px;
    width: 56px;
    height: 56px;
  }
  .plugin-tile {
    display: none;
  }
  .stage-caption {
    bottom: 2px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .stage-shell *,
  .stage-shell *::before,
  .stage-shell *::after {
    animation: none !important;
    transition-duration: 0.01ms !important;
  }
  .wireframe-layer {
    display: none !important;
  }
  .scene-real {
    opacity: 1 !important;
  }
}
</style>
