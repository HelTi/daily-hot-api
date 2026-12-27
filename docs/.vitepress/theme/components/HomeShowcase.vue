<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { withBase } from 'vitepress';
import HeroStage from './HeroStage.vue';
import {
  GITHUB_REPO_URL,
  NPM_PACKAGE_URL,
  accessModes,
  capabilities,
  deployTabs,
  ecosystemTabs,
  galleryCards,
  heroCommands,
  platformRows,
  quickLinks,
  type GalleryCard,
} from '../data/homeData';

const motionPaused = ref(false);
const replayKey = ref(0);

// Hero command bar
const activeCmdId = ref(heroCommands[0].id);
const copiedKey = ref<string | null>(null);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

const activeCommand = computed(
  () => heroCommands.find((cmd) => cmd.id === activeCmdId.value) ?? heroCommands[0],
);

const copyText = async (text: string, key: string) => {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    copiedKey.value = key;
    if (copyResetTimer !== null) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null;
    }, 1800);
  } catch {
    copiedKey.value = null;
  }
};

// Replay & Motion Pause
const triggerReplay = () => {
  motionPaused.value = false;
  replayKey.value += 1;
};

const toggleMotion = () => {
  motionPaused.value = !motionPaused.value;
};

// Feature Gallery Carousel & Spotlight
const galleryViewportRef = ref<HTMLElement | null>(null);
const hoveredCardId = ref<string | null>(null);
const isDragging = ref(false);
let dragStartX = 0;
let dragStartScrollLeft = 0;
let didMoveDuringDrag = false;

const scrollGallery = (direction: -1 | 1) => {
  const el = galleryViewportRef.value;
  if (!el) return;
  const amount = Math.min(540, Math.max(320, el.clientWidth * 0.62));
  el.scrollBy({ left: direction * amount, behavior: 'smooth' });
};

const onGalleryPointerDown = (event: PointerEvent) => {
  if (event.button !== 0 || event.pointerType !== 'mouse') return;
  const el = galleryViewportRef.value;
  if (!el) return;
  isDragging.value = true;
  didMoveDuringDrag = false;
  dragStartX = event.clientX;
  dragStartScrollLeft = el.scrollLeft;
};

const onGalleryPointerMove = (event: PointerEvent) => {
  if (!isDragging.value) return;
  const el = galleryViewportRef.value;
  if (!el) return;
  const delta = event.clientX - dragStartX;
  if (Math.abs(delta) > 6) {
    didMoveDuringDrag = true;
  }
  if (didMoveDuringDrag) {
    el.scrollLeft = dragStartScrollLeft - delta;
  }
};

const stopGalleryDrag = () => {
  if (!isDragging.value) return;
  isDragging.value = false;
  setTimeout(() => {
    didMoveDuringDrag = false;
  }, 40);
};

const onGalleryKeydown = (event: KeyboardEvent) => {
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    scrollGallery(1);
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    scrollGallery(-1);
  }
};

// Ecosystem Switcher
const activeEcoId = ref(ecosystemTabs[0].id);
const activeEco = computed(
  () => ecosystemTabs.find((tab) => tab.id === activeEcoId.value) ?? ecosystemTabs[0],
);

// Deploy Modal (<dialog>)
const deployDialogRef = ref<HTMLDialogElement | null>(null);
const activeDeployTabId = ref(deployTabs[0].id);
const activeDeployTab = computed(
  () => deployTabs.find((tab) => tab.id === activeDeployTabId.value) ?? deployTabs[0],
);

const openDeployModal = () => {
  const dialog = deployDialogRef.value;
  if (dialog && !dialog.open) {
    dialog.showModal();
  }
};

const closeDeployModal = () => {
  deployDialogRef.value?.close();
};

// Screenshot Lightbox Modal (<dialog>)
interface LightboxItem {
  title: string;
  subtitle: string;
  description: string;
  image: string;
  alt: string;
  badge: string;
  href: string;
  linkText: string;
  galleryIndex: number | null;
}

const lightboxDialogRef = ref<HTMLDialogElement | null>(null);
const lightboxItem = ref<LightboxItem | null>(null);

const openGalleryLightbox = (card: GalleryCard, index: number) => {
  if (didMoveDuringDrag) return;
  lightboxItem.value = {
    title: card.title,
    subtitle: card.subtitle,
    description: card.description,
    image: card.image,
    alt: card.alt,
    badge: card.badge,
    href: card.href,
    linkText: card.linkText,
    galleryIndex: index,
  };
  const dialog = lightboxDialogRef.value;
  if (dialog && !dialog.open) {
    dialog.showModal();
  }
};

const openEcoLightbox = () => {
  const eco = activeEco.value;
  lightboxItem.value = {
    title: eco.title,
    subtitle: eco.kicker,
    description: eco.detail,
    image: eco.primaryImage,
    alt: eco.primaryAlt,
    badge: eco.label,
    href: eco.href,
    linkText: eco.linkText,
    galleryIndex: null,
  };
  const dialog = lightboxDialogRef.value;
  if (dialog && !dialog.open) {
    dialog.showModal();
  }
};

const stepLightbox = (delta: -1 | 1) => {
  const current = lightboxItem.value?.galleryIndex;
  if (current === null || current === undefined) return;
  const nextIndex = (current + delta + galleryCards.length) % galleryCards.length;
  const card = galleryCards[nextIndex];
  lightboxItem.value = {
    title: card.title,
    subtitle: card.subtitle,
    description: card.description,
    image: card.image,
    alt: card.alt,
    badge: card.badge,
    href: card.href,
    linkText: card.linkText,
    galleryIndex: nextIndex,
  };
};

const closeLightbox = () => {
  lightboxDialogRef.value?.close();
};

const onDialogBackdropClick = (event: MouseEvent, dialogRef: HTMLDialogElement | null) => {
  if (event.target === dialogRef) {
    dialogRef?.close();
  }
};

onMounted(() => {
  window.addEventListener('pointerup', stopGalleryDrag);
  window.addEventListener('pointermove', onGalleryPointerMove);
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerup', stopGalleryDrag);
  window.removeEventListener('pointermove', onGalleryPointerMove);
  if (copyResetTimer !== null) clearTimeout(copyResetTimer);
});
</script>

<template>
  <div class="dha-home" :class="{ 'motion-paused': motionPaused }">
    <!-- 1. Hero Section -->
    <section id="hero" class="hero-section">
      <div class="hero-dot-grid" aria-hidden="true" />
      <div class="hero-inner">
        <!-- Left Copy Column -->
        <div class="hero-copy">
          <div class="hero-eyebrow hero-stagger s1">
            <span class="eyebrow-dot" />
            <span>AGGREGATE · MONITOR · BRIEF WITH AI</span>
          </div>

          <div class="hero-brand-row hero-stagger s2">
            <img :src="withBase('/logo.png')" alt="Daily Hot API Logo" class="hero-app-icon" />
            <h1 class="hero-wordmark">
              Daily Hot <span class="wordmark-accent">API</span>
            </h1>
          </div>

          <h2 class="hero-headline hero-stagger s3">
            <span>多源热榜，一网打尽。</span>
            <span class="headline-muted">现在，交给 AI 沉淀。</span>
          </h2>

          <p class="hero-desc hero-stagger s4">
            聚合 70 个平台实时热榜并归档历史快照，内置可视化管理后台、自定义简报工作流、AI 智能监控、
            X 帖子监控与多渠道推送，通过 API、CLI 与 Agent Skill 开箱即用。
          </p>

          <!-- Actions Row + Floating Tilted Bubble -->
          <div class="hero-actions hero-stagger s5">
            <a :href="withBase('/guide/getting-started')" class="btn-primary">
              <span>快速开始</span>
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 10h12M11 5l5 5-5 5" />
              </svg>
            </a>
            <button type="button" class="btn-secondary" @click="openDeployModal">
              <span>一键部署</span>
            </button>

            <a
              :href="GITHUB_REPO_URL"
              target="_blank"
              rel="noreferrer"
              class="star-callout"
              aria-label="前往 GitHub 为 Daily Hot API 点个 Star"
            >
              <span class="callout-text">
                开源自托管 · 觉得好用？
                <strong><span class="callout-star">★</span> 点个 Star 支持</strong>
              </span>
            </a>
          </div>

          <!-- Interactive Command Bar -->
          <div class="hero-command-wrap hero-stagger s6">
            <div class="command-switcher" role="tablist" aria-label="快捷启动方式">
              <button
                v-for="cmd in heroCommands"
                :key="cmd.id"
                type="button"
                role="tab"
                :aria-selected="activeCmdId === cmd.id"
                class="cmd-pill"
                :class="{ 'is-active': activeCmdId === cmd.id }"
                @click="activeCmdId = cmd.id"
              >
                {{ cmd.label }}
              </button>
            </div>
            <button
              type="button"
              class="command-bar"
              :title="'点击复制：' + activeCommand.copyText"
              @click="copyText(activeCommand.copyText, 'hero-cmd')"
            >
              <span class="cmd-prompt">$</span>
              <code class="cmd-text">{{ activeCommand.display }}</code>
              <span class="cmd-cursor" aria-hidden="true" />
              <span class="cmd-copy-badge" :class="{ 'is-copied': copiedKey === 'hero-cmd' }">
                {{ copiedKey === 'hero-cmd' ? '已复制' : '复制' }}
              </span>
            </button>
            <p class="hero-stack-note">
              Node.js 24+ · NestJS 11 · MongoDB · Redis（可选）· MIT License
            </p>
          </div>
        </div>

        <!-- Right 3D Interactive Stage -->
        <div class="hero-stage-col">
          <HeroStage :paused="motionPaused" :replay-key="replayKey" />
        </div>
      </div>

      <!-- Hero Bottom Motion Controls -->
      <div class="hero-controls">
        <button type="button" class="ctrl-btn" @click="triggerReplay">
          <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 10a6 6 0 1 1 1.76 4.24" />
            <path d="M4 5v5h5" />
          </svg>
          <span>重播开场</span>
        </button>
        <button type="button" class="ctrl-btn" :aria-pressed="motionPaused" @click="toggleMotion">
          <svg v-if="!motionPaused" viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true">
            <rect x="5" y="4" width="3.2" height="12" rx="1" />
            <rect x="11.8" y="4" width="3.2" height="12" rx="1" />
          </svg>
          <svg v-else viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M6 4.5v11l9-5.5-9-5.5Z" />
          </svg>
          <span>{{ motionPaused ? '继续动效' : '暂停动效' }}</span>
        </button>
      </div>
    </section>

    <!-- 2. Feature Gallery Section (Asymmetrical Pastel Cards + Spotlight Hover) -->
    <section id="features" class="gallery-section">
      <div class="section-head">
        <div>
          <span class="section-kicker">PRODUCT SHOWCASE</span>
          <h2 class="section-title">
            <span>一整套情报工作台，</span>
            <span class="title-muted">开箱即用。</span>
          </h2>
        </div>
        <div class="gallery-nav">
          <button
            type="button"
            class="circle-nav-btn"
            aria-label="向左滑动查看上一个界面"
            @click="scrollGallery(-1)"
          >
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12.5 5 7.5 10l5 5" />
            </svg>
          </button>
          <button
            type="button"
            class="circle-nav-btn"
            aria-label="向右滑动查看下一个界面"
            @click="scrollGallery(1)"
          >
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M7.5 5l5 5-5 5" />
            </svg>
          </button>
        </div>
      </div>

      <div class="gallery-window">
        <div class="gallery-fade fade-left" aria-hidden="true" />
        <div class="gallery-fade fade-right" aria-hidden="true" />
        <div
          ref="galleryViewportRef"
          class="gallery-track"
          :class="{
            'has-active-card': hoveredCardId !== null,
            'is-dragging': isDragging,
          }"
          tabindex="0"
          role="region"
          aria-label="核心界面预览画廊，可拖拽或使用左右方向键浏览"
          @pointerdown="onGalleryPointerDown"
          @keydown="onGalleryKeydown"
          @mouseleave="hoveredCardId = null"
        >
          <article
            v-for="(card, index) in galleryCards"
            :key="card.id"
            class="gallery-card"
            :class="{ 'is-active': hoveredCardId === card.id }"
            :style="{
              '--card-tint': card.tint,
              '--card-ink': card.ink,
              '--card-tint-dark': card.tintDark,
              '--card-ink-dark': card.inkDark,
            }"
            @mouseenter="hoveredCardId = card.id"
            @focusin="hoveredCardId = card.id"
            @focusout="hoveredCardId = null"
            @click="openGalleryLightbox(card, index)"
          >
            <div class="gallery-frame">
              <div class="gallery-image-wrap">
                <img
                  :src="withBase(card.image)"
                  :alt="card.alt"
                  class="gallery-image"
                  loading="lazy"
                  draggable="false"
                />
                <span class="gallery-zoom-hint">点击放大预览</span>
              </div>
            </div>
            <div class="gallery-meta">
              <div class="gallery-meta-top">
                <h3>{{ card.title }}</h3>
                <span class="gallery-badge">{{ card.badge }}</span>
              </div>
              <p class="gallery-subtitle">{{ card.subtitle }}</p>
              <p class="gallery-desc">{{ card.description }}</p>
            </div>
          </article>
        </div>
      </div>
    </section>

    <!-- 3. Ecosystem Showcase Banner + Access Modes + Capabilities -->
    <section id="ecosystem" class="ecosystem-section">
      <div class="section-head ecosystem-head">
        <div>
          <span class="section-kicker">ECOSYSTEM &amp; ARCHITECTURE</span>
          <h2 class="section-title">
            <span>从接口到 Agent，</span>
            <span class="title-muted">多种方式接入。</span>
          </h2>
        </div>
        <p class="eco-top-kicker">REST API · Admin UI · CLI · Agent Skill · Docker</p>
      </div>

      <!-- Large Asymmetrical Interactive Showcase Card -->
      <div class="showcase-card">
        <div class="showcase-grid">
          <div class="showcase-copy">
            <div class="eco-tabs" role="tablist" aria-label="生态核心场景切换">
              <button
                v-for="tab in ecosystemTabs"
                :key="tab.id"
                type="button"
                role="tab"
                :aria-selected="activeEcoId === tab.id"
                class="eco-tab"
                :class="{ 'is-active': activeEcoId === tab.id }"
                @click="activeEcoId = tab.id"
              >
                {{ tab.label }}
              </button>
            </div>

            <Transition name="eco-swap" mode="out-in">
              <div :key="activeEco.id" class="eco-copy-body">
                <span class="eco-kicker">{{ activeEco.kicker }}</span>
                <h3 class="eco-title">{{ activeEco.title }}</h3>
                <p class="eco-summary">{{ activeEco.summary }}</p>
                <p class="eco-detail">{{ activeEco.detail }}</p>
                <div class="eco-badges">
                  <span v-for="badge in activeEco.badges" :key="badge" class="eco-badge">
                    {{ badge }}
                  </span>
                </div>
                <div class="eco-action-row">
                  <a :href="withBase(activeEco.href)" class="eco-link">
                    <span>{{ activeEco.linkText }}</span>
                    <span aria-hidden="true">→</span>
                  </a>
                  <button type="button" class="eco-preview-btn" @click="openEcoLightbox">
                    放大查看截图
                  </button>
                </div>
              </div>
            </Transition>
          </div>

          <div class="showcase-visual" @click="openEcoLightbox">
            <Transition name="eco-img" mode="out-in">
              <div :key="activeEco.id" class="layered-mockups">
                <div class="mockup-primary">
                  <img
                    :src="withBase(activeEco.primaryImage)"
                    :alt="activeEco.primaryAlt"
                    loading="lazy"
                    draggable="false"
                  />
                </div>
                <div class="mockup-secondary">
                  <img
                    :src="withBase(activeEco.secondaryImage)"
                    :alt="activeEco.secondaryAlt"
                    loading="lazy"
                    draggable="false"
                  />
                </div>
              </div>
            </Transition>
          </div>
        </div>
      </div>

      <div class="showcase-caption-bar">
        <strong>工作流、智能监控、后台与公开交付，共享同一套契约与数据底座</strong>
        <span>高开销能力默认关闭，支持在管理后台在线启停并按需配置 MongoDB、AI 模型与通知渠道。</span>
      </div>

      <!-- 4 Access Mode Cards -->
      <div class="access-grid">
        <a
          v-for="mode in accessModes"
          :key="mode.id"
          :href="withBase(mode.href)"
          class="access-card"
        >
          <div class="access-card-head">
            <h3>{{ mode.title }}</h3>
            <span class="access-badge">{{ mode.badge }}</span>
          </div>
          <p>{{ mode.description }}</p>
        </a>
      </div>

      <!-- 4 Capabilities Row -->
      <div class="capabilities-grid">
        <div v-for="cap in capabilities" :key="cap.title" class="cap-item">
          <h3>{{ cap.title }}</h3>
          <p>{{ cap.description }}</p>
        </div>
      </div>
    </section>

    <!-- 4. 60+ Platforms Infinite Marquee -->
    <section id="platforms" class="platforms-section">
      <div class="platforms-header">
        <span class="section-kicker">70 BUILT-IN SOURCES</span>
        <h2>覆盖综合、科技、财经、娱乐与国际平台</h2>
        <p>启动时通过 NestJS 装饰器自动发现并注册，全部以统一结构与缓存策略返回。</p>
      </div>

      <div class="marquee-shell">
        <div class="marquee-fade fade-left" aria-hidden="true" />
        <div class="marquee-fade fade-right" aria-hidden="true" />
        <div
          v-for="(row, rowIndex) in platformRows"
          :key="rowIndex"
          class="marquee-row"
          :class="{ 'is-reverse': rowIndex === 1 }"
        >
          <div class="marquee-track">
            <div v-for="copy in 2" :key="copy" class="marquee-group" :aria-hidden="copy === 2">
              <span v-for="chip in row" :key="`${rowIndex}-${copy}-${chip.id}`" class="platform-chip">
                <span class="chip-dot" :style="{ backgroundColor: chip.color }" />
                <span class="chip-name">{{ chip.name }}</span>
                <code class="chip-id">{{ chip.id }}</code>
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 5. Closing Footer & Quick Links -->
    <footer class="closing-section">
      <div class="closing-brand">
        <img :src="withBase('/logo.png')" alt="Daily Hot API" class="closing-logo" />
        <p>开源维护于 GitHub · <strong>@ttkit/daily-hot-api</strong> · MIT License</p>
      </div>

      <div class="spotlight-card">
        <div class="spotlight-left">
          <h3>准备好部署你的信息聚合服务了吗？</h3>
          <p>支持本地、CLI、Agent Skill、PM2 与 Docker Compose，按需开启管理后台、AI 简报、智能监控与多渠道通知。</p>
        </div>
        <div class="spotlight-links">
          <a :href="withBase('/guide/getting-started')" class="pill-link is-primary">快速开始</a>
          <a :href="withBase('/reference/api')" class="pill-link">API 参考</a>
          <a :href="NPM_PACKAGE_URL" target="_blank" rel="noreferrer" class="pill-link">npm 包</a>
          <a :href="GITHUB_REPO_URL" target="_blank" rel="noreferrer" class="pill-link">GitHub</a>
        </div>
      </div>

      <div class="quick-links-grid">
        <a
          v-for="item in quickLinks"
          :key="item.title"
          :href="withBase(item.href)"
          class="quick-card"
        >
          <div class="quick-card-top">
            <span class="quick-badge">{{ item.badge }}</span>
            <span class="quick-arrow" aria-hidden="true">↗</span>
          </div>
          <h4>{{ item.title }}</h4>
          <p>{{ item.subtitle }}</p>
        </a>
      </div>

      <p class="closing-note">
        仅供技术研究与开发测试使用 · Released under the MIT License
      </p>
    </footer>

    <!-- Fixed Progressive Bottom Blur -->
    <div class="viewport-softness" aria-hidden="true">
      <span class="blur-layer b1" />
      <span class="blur-layer b2" />
      <span class="blur-layer b3" />
      <span class="blur-layer b4" />
    </div>

    <!-- Deploy Modal (<dialog>) -->
    <dialog
      ref="deployDialogRef"
      class="dha-dialog deploy-dialog"
      aria-labelledby="deploy-modal-title"
      @click="onDialogBackdropClick($event, deployDialogRef)"
    >
      <div class="dialog-panel">
        <div class="dialog-head">
          <div class="dialog-brand">
            <img :src="withBase('/logo.png')" alt="" class="dialog-icon" />
            <div>
              <h3 id="deploy-modal-title">快速部署 Daily Hot API</h3>
              <p>选择最适合你当前场景的启动方式</p>
            </div>
          </div>
          <button type="button" class="dialog-close" aria-label="关闭弹窗" @click="closeDeployModal">
            ✕
          </button>
        </div>

        <div class="deploy-tabs" role="tablist" aria-label="部署方式选择">
          <button
            v-for="tab in deployTabs"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="activeDeployTabId === tab.id"
            class="deploy-tab"
            :class="{ 'is-active': activeDeployTabId === tab.id }"
            @click="activeDeployTabId = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>

        <div class="deploy-body">
          <div class="deploy-meta">
            <p>{{ activeDeployTab.description }}</p>
            <span class="deploy-badge">{{ activeDeployTab.badge }}</span>
          </div>

          <div class="deploy-code-box">
            <button
              type="button"
              class="code-copy-btn"
              @click="copyText(activeDeployTab.code, 'deploy-' + activeDeployTab.id)"
            >
              {{ copiedKey === 'deploy-' + activeDeployTab.id ? '已复制 ✓' : '复制命令' }}
            </button>
            <pre><code>{{ activeDeployTab.code }}</code></pre>
          </div>

          <p class="deploy-hint">{{ activeDeployTab.hint }}</p>
        </div>

        <div class="dialog-foot">
          <a
            :href="withBase(activeDeployTab.docHref)"
            class="btn-primary"
            @click="closeDeployModal"
          >
            {{ activeDeployTab.docLabel }}
          </a>
          <a :href="GITHUB_REPO_URL" target="_blank" rel="noreferrer" class="btn-secondary">
            访问 GitHub 仓库
          </a>
        </div>
      </div>
    </dialog>

    <!-- Screenshot Lightbox Modal (<dialog>) -->
    <dialog
      ref="lightboxDialogRef"
      class="dha-dialog lightbox-dialog"
      aria-labelledby="lightbox-modal-title"
      @click="onDialogBackdropClick($event, lightboxDialogRef)"
    >
      <div v-if="lightboxItem" class="dialog-panel lightbox-panel">
        <div class="dialog-head">
          <div>
            <span class="lightbox-badge">{{ lightboxItem.badge }}</span>
            <h3 id="lightbox-modal-title">{{ lightboxItem.title }}</h3>
            <p>{{ lightboxItem.subtitle }}</p>
          </div>
          <button type="button" class="dialog-close" aria-label="关闭预览" @click="closeLightbox">
            ✕
          </button>
        </div>

        <div class="lightbox-image-frame">
          <img :src="withBase(lightboxItem.image)" :alt="lightboxItem.alt" />
        </div>

        <div class="lightbox-footer">
          <p>{{ lightboxItem.description }}</p>
          <div class="lightbox-actions">
            <div v-if="lightboxItem.galleryIndex !== null" class="lightbox-stepper">
              <button type="button" class="circle-nav-btn small" aria-label="上一张截图" @click="stepLightbox(-1)">
                ←
              </button>
              <span class="step-count">
                {{ lightboxItem.galleryIndex + 1 }} / {{ galleryCards.length }}
              </span>
              <button type="button" class="circle-nav-btn small" aria-label="下一张截图" @click="stepLightbox(1)">
                →
              </button>
            </div>
            <a
              :href="withBase(lightboxItem.href)"
              class="btn-primary"
              @click="closeLightbox"
            >
              {{ lightboxItem.linkText }} →
            </a>
          </div>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.dha-home {
  --dha-canvas: #f8f9fc;
  --dha-surface: #eff2f8;
  --dha-surface-hover: #e5eaf4;
  --dha-card-bg: #ffffff;
  --dha-ink: #222631;
  --dha-ink-secondary: #59677e;
  --dha-muted: #768096;
  --dha-line: #e4e8f0;
  --dha-blue: #506bdf;
  --dha-blue-hover: #425bc2;
  --dha-warm: #e85d3f;
  --dha-shadow: 0 2px 4px rgba(38, 51, 77, 0.06), 0 12px 24px -9px rgba(38, 51, 77, 0.14);
  --dha-shadow-hover: 0 4px 10px rgba(38, 51, 77, 0.08), 0 22px 34px -12px rgba(38, 51, 77, 0.22);

  position: relative;
  width: 100%;
  background: var(--dha-canvas);
  color: var(--dha-ink);
  overflow-x: clip;
  padding-bottom: 52px;
}

/* 1. Hero Section */
.hero-section {
  position: relative;
  min-height: min(calc(100svh - 64px), 780px);
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 28px clamp(20px, 5vw, 68px) 32px;
  overflow: hidden;
}

.hero-dot-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image: radial-gradient(rgba(94, 118, 202, 0.2) 1.1px, transparent 1.1px);
  background-size: 24px 24px;
  mask-image: radial-gradient(ellipse 60% 78% at 74% 48%, #000 0%, rgba(0, 0, 0, 0.45) 55%, transparent 100%);
  -webkit-mask-image: radial-gradient(ellipse 60% 78% at 74% 48%, #000 0%, rgba(0, 0, 0, 0.45) 55%, transparent 100%);
  opacity: 0.7;
}

.hero-inner {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.06fr);
  gap: clamp(24px, 4vw, 64px);
  align-items: center;
}

.hero-copy {
  max-width: 530px;
  min-width: 0;
  width: 100%;
}

.hero-stagger {
  animation: copy-reveal 0.72s cubic-bezier(0.22, 1, 0.36, 1) both;
}
.s1 { animation-delay: 0.04s; }
.s2 { animation-delay: 0.1s; }
.s3 { animation-delay: 0.16s; }
.s4 { animation-delay: 0.22s; }
.s5 { animation-delay: 0.28s; }
.s6 { animation-delay: 0.34s; }

@keyframes copy-reveal {
  from {
    opacity: 0;
    transform: translateY(14px);
    filter: blur(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
    filter: blur(0);
  }
}

.hero-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: #6b768b;
  margin-bottom: 18px;
}

.eyebrow-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #e85d3f;
  box-shadow: 0 0 0 3px rgba(232, 93, 63, 0.18);
  animation: dot-glow 2.4s ease-in-out infinite;
}

@keyframes dot-glow {
  0%,
  100% {
    box-shadow: 0 0 0 2px rgba(232, 93, 63, 0.2);
  }
  50% {
    box-shadow: 0 0 0 5px rgba(232, 93, 63, 0.06);
  }
}

.hero-brand-row {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-bottom: 16px;
}

.hero-app-icon {
  width: 68px;
  height: 68px;
  border-radius: 19px;
  flex-shrink: 0;
  box-shadow:
    0 2px 6px rgba(38, 51, 77, 0.12),
    0 14px 26px -10px rgba(38, 51, 77, 0.26);
}

.hero-wordmark {
  margin: 0;
  font-size: clamp(44px, 4.8vw, 66px);
  font-weight: 700;
  line-height: 1.06;
  letter-spacing: -0.045em;
  color: var(--dha-ink);
}

.wordmark-accent {
  background: linear-gradient(125deg, #506bdf 10%, #e85d3f 90%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.hero-headline {
  margin: 0 0 16px;
  display: flex;
  flex-direction: column;
  font-size: clamp(26px, 2.6vw, 37px);
  font-weight: 600;
  line-height: 1.38;
  letter-spacing: -0.03em;
  border: 0;
  padding: 0;
}

.headline-muted {
  color: #7c8599;
}

.hero-desc {
  margin: 0 0 26px;
  font-size: 14.5px;
  line-height: 1.85;
  color: var(--dha-ink-secondary);
}

.hero-actions {
  position: relative;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 24px;
}

.btn-primary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 11px 22px;
  border-radius: 13px;
  border: 0;
  background: var(--dha-blue);
  color: #ffffff !important;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none !important;
  cursor: pointer;
  box-shadow: 0 8px 20px -8px rgba(80, 107, 223, 0.6);
  transition:
    background 0.2s ease,
    transform 0.2s ease,
    box-shadow 0.2s ease;
}

.btn-primary:hover {
  background: var(--dha-blue-hover);
  transform: translateY(-1px);
  box-shadow: 0 12px 24px -8px rgba(80, 107, 223, 0.72);
}

.btn-secondary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 11px 20px;
  border-radius: 13px;
  border: 1px solid var(--dha-line);
  background: var(--dha-surface);
  color: var(--dha-ink) !important;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none !important;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s ease;
}

.btn-secondary:hover {
  background: var(--dha-surface-hover);
  transform: translateY(-1px);
}

/* Signature Tilted Speech Bubble Callout */
.star-callout {
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 10px 15px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid #e4e8f2;
  box-shadow: 0 10px 24px -10px rgba(38, 51, 77, 0.18);
  text-decoration: none !important;
  transform: rotate(-4deg);
  transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);
  animation: callout-sway 9s ease-in-out infinite;
}

.star-callout::before {
  content: '';
  position: absolute;
  left: 16px;
  bottom: -5px;
  width: 10px;
  height: 10px;
  background: #ffffff;
  border-right: 1px solid #e4e8f2;
  border-bottom: 1px solid #e4e8f2;
  transform: rotate(45deg);
}

.star-callout:hover {
  transform: rotate(0deg) scale(1.04);
  animation-play-state: paused;
}

.callout-text {
  font-size: 12px;
  line-height: 1.3;
  color: #5a657a;
  white-space: nowrap;
}

.callout-text strong {
  color: #222631;
  font-weight: 650;
  margin-left: 3px;
}

.callout-star {
  color: #e89b25;
  display: inline-block;
  animation: star-pulse 2.6s ease-in-out infinite;
}

@keyframes callout-sway {
  0%,
  70%,
  100% {
    transform: rotate(-4deg);
  }
  78% {
    transform: rotate(-1.5deg) translateY(-2px);
  }
  86% {
    transform: rotate(-5.5deg);
  }
}

@keyframes star-pulse {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.22);
  }
}

/* Command Bar */
.hero-command-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.command-switcher {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  width: fit-content;
}

.cmd-pill {
  border: 0;
  background: transparent;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  color: #747e94;
  cursor: pointer;
  transition: all 0.2s ease;
}

.cmd-pill:hover {
  color: var(--dha-ink);
  background: var(--dha-surface);
}

.cmd-pill.is-active {
  background: var(--dha-surface);
  color: var(--dha-blue);
}

.command-bar {
  width: 100%;
  max-width: 470px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px 13px;
  border-radius: 13px;
  border: 1px solid var(--dha-line);
  background: #edf0f7;
  cursor: pointer;
  text-align: left;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}

.command-bar:hover {
  background: #e5eaf5;
  border-color: #cfd8ec;
}

.cmd-prompt {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--dha-warm);
}

.cmd-text {
  flex: 0 1 auto;
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  color: #364054;
  background: transparent;
  padding: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cmd-cursor {
  width: 7px;
  height: 14px;
  margin-left: -4px;
  border-radius: 1px;
  background: var(--dha-blue);
  opacity: 0.7;
  flex-shrink: 0;
  animation: blink 1.1s step-end infinite;
}

@keyframes blink {
  0%,
  100% {
    opacity: 0.75;
  }
  50% {
    opacity: 0;
  }
}

.cmd-copy-badge {
  margin-left: auto;
  font-size: 11px;
  font-weight: 600;
  color: #5a657a;
  background: #ffffff;
  border: 1px solid #dce2ef;
  padding: 3px 9px;
  border-radius: 8px;
  flex-shrink: 0;
  transition: all 0.2s ease;
}

.cmd-copy-badge.is-copied {
  background: #e3f5ec;
  border-color: #b4e2ca;
  color: #206b49;
}

.hero-stack-note {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--dha-muted);
}

.hero-stage-col {
  width: 100%;
  min-width: 0;
  display: flex;
  justify-content: center;
}

/* Hero Controls */
.hero-controls {
  position: relative;
  z-index: 3;
  max-width: 1320px;
  width: 100%;
  margin: 18px auto 0;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.ctrl-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--dha-line);
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(8px);
  color: #626d82;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
}

.ctrl-btn:hover {
  background: #ffffff;
  color: var(--dha-ink);
  border-color: #cfd6e6;
}

/* Shared Section Typography */
.section-head {
  max-width: 1320px;
  margin: 0 auto 30px;
  padding: 0 clamp(20px, 5vw, 68px);
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
}

.section-kicker {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--dha-blue);
  margin-bottom: 10px;
}

.section-title {
  margin: 0;
  border: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  font-size: clamp(32px, 3.4vw, 50px);
  font-weight: 600;
  line-height: 1.24;
  letter-spacing: -0.04em;
  color: var(--dha-ink);
}

.title-muted {
  color: #7c8599;
}

/* 2. Feature Gallery */
.gallery-section {
  padding: 66px 0 36px;
}

.gallery-nav {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.circle-nav-btn {
  width: 42px;
  height: 42px;
  border-radius: 999px;
  border: 1px solid var(--dha-line);
  background: #ffffff;
  color: var(--dha-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(38, 51, 77, 0.08);
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s ease;
}

.circle-nav-btn.small {
  width: 34px;
  height: 34px;
  font-size: 14px;
}

.circle-nav-btn:hover {
  background: var(--dha-surface);
  border-color: #cfd6e6;
  transform: translateY(-1px);
}

.gallery-window {
  position: relative;
  width: 100%;
}

.gallery-fade {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 42px;
  pointer-events: none;
  z-index: 6;
}

.fade-left {
  left: 0;
  background: linear-gradient(to right, var(--dha-canvas) 0%, transparent 100%);
}

.fade-right {
  right: 0;
  background: linear-gradient(to left, var(--dha-canvas) 0%, transparent 100%);
}

.gallery-track {
  display: flex;
  gap: 24px;
  overflow-x: auto;
  padding: 18px clamp(28px, 5vw, 72px) 28px;
  scroll-padding-left: clamp(28px, 5vw, 72px);
  scroll-snap-type: x proximity;
  scrollbar-width: none;
  cursor: grab;
  outline: none;
}

.gallery-track::-webkit-scrollbar {
  display: none;
}

.gallery-track.is-dragging {
  cursor: grabbing;
  scroll-snap-type: none;
}

.gallery-card {
  flex: 0 0 clamp(320px, 42vw, 520px);
  scroll-snap-align: start;
  cursor: pointer;
  transition:
    transform 0.35s cubic-bezier(0.22, 1, 0.36, 1),
    filter 0.32s ease,
    opacity 0.32s ease;
}

/* Signature Spotlight Hover on Desktop */
@media (hover: hover) and (pointer: fine) {
  .gallery-track.has-active-card .gallery-card:not(.is-active) {
    filter: blur(1.2px) brightness(0.95);
    opacity: 0.68;
  }

  .gallery-card.is-active {
    transform: translateY(-10px) scale(1.022);
    z-index: 5;
  }
}

.gallery-frame {
  border-radius: 46px 24px 24px 24px;
  padding: 14px;
  background: var(--card-tint);
  box-shadow: var(--dha-shadow);
  transition: box-shadow 0.35s ease;
}

.gallery-card.is-active .gallery-frame {
  box-shadow: var(--dha-shadow-hover);
}

.gallery-image-wrap {
  position: relative;
  border-radius: 34px 16px 16px 16px;
  overflow: hidden;
  aspect-ratio: 16 / 10;
  background: #ffffff;
}

.gallery-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
  display: block;
  transition: transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}

.gallery-card.is-active .gallery-image {
  transform: scale(1.025);
}

.gallery-zoom-hint {
  position: absolute;
  right: 12px;
  bottom: 12px;
  font-size: 11px;
  font-weight: 600;
  color: #ffffff;
  background: rgba(24, 30, 44, 0.76);
  backdrop-filter: blur(6px);
  padding: 4px 10px;
  border-radius: 999px;
  opacity: 0;
  transform: translateY(4px);
  transition: all 0.25s ease;
}

.gallery-card:hover .gallery-zoom-hint {
  opacity: 1;
  transform: translateY(0);
}

.gallery-meta {
  padding: 16px 8px 0;
}

.gallery-meta-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
}

.gallery-meta h3 {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
  letter-spacing: -0.02em;
  color: var(--dha-ink);
}

.gallery-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--card-ink);
  background: var(--card-tint);
  padding: 3px 9px;
  border-radius: 999px;
  white-space: nowrap;
}

.gallery-subtitle {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 550;
  color: var(--dha-ink-secondary);
}

.gallery-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--dha-muted);
}

/* 3. Ecosystem Section */
.ecosystem-section {
  max-width: 1320px;
  margin: 0 auto;
  padding: 72px clamp(20px, 5vw, 68px) 32px;
}

.ecosystem-head {
  padding: 0;
}

.eco-top-kicker {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--dha-muted);
  white-space: nowrap;
}

.showcase-card {
  border-radius: 52px 26px 26px 26px;
  background: linear-gradient(135deg, #e4ebfb 0%, #eef2fa 55%, #f6efe9 100%);
  padding: clamp(22px, 3.4vw, 40px);
  box-shadow: var(--dha-shadow);
  border: 1px solid rgba(255, 255, 255, 0.85);
}

.showcase-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.18fr);
  gap: clamp(24px, 3.6vw, 48px);
  align-items: center;
}

.eco-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid rgba(212, 221, 240, 0.8);
  margin-bottom: 22px;
}

.eco-tab {
  border: 0;
  background: transparent;
  padding: 7px 13px;
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 600;
  color: #5c677d;
  cursor: pointer;
  transition: all 0.2s ease;
}

.eco-tab:hover {
  color: var(--dha-ink);
}

.eco-tab.is-active {
  background: #ffffff;
  color: var(--dha-blue);
  box-shadow: 0 2px 8px rgba(38, 51, 77, 0.1);
}

.eco-kicker {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: #4f64a3;
  margin-bottom: 10px;
}

.eco-title {
  margin: 0 0 12px;
  font-size: clamp(22px, 2.2vw, 30px);
  font-weight: 650;
  line-height: 1.32;
  letter-spacing: -0.025em;
  color: var(--dha-ink);
}

.eco-summary {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 550;
  color: #3f4a5f;
}

.eco-detail {
  margin: 0 0 18px;
  font-size: 13px;
  line-height: 1.8;
  color: #5c677d;
}

.eco-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 20px;
}

.eco-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  color: #3d5296;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid rgba(196, 209, 240, 0.8);
  padding: 4px 10px;
  border-radius: 999px;
}

.eco-action-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.eco-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 650;
  color: var(--dha-blue) !important;
  text-decoration: none !important;
}

.eco-link:hover {
  text-decoration: underline !important;
}

.eco-preview-btn {
  border: 1px solid rgba(80, 107, 223, 0.25);
  background: rgba(255, 255, 255, 0.72);
  color: #3d5296;
  font-size: 12.5px;
  font-weight: 600;
  padding: 6px 12px;
  border-radius: 10px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.eco-preview-btn:hover {
  background: #ffffff;
  border-color: var(--dha-blue);
}

/* Layered Product Mockups */
.showcase-visual {
  cursor: zoom-in;
  position: relative;
}

.layered-mockups {
  position: relative;
  padding: 8px 0 36px;
}

.mockup-primary {
  border-radius: 36px 18px 18px 18px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.92);
  background: #ffffff;
  box-shadow: 0 22px 44px -18px rgba(31, 45, 79, 0.28);
  transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}

.mockup-primary img {
  width: 100%;
  aspect-ratio: 16 / 10;
  object-fit: cover;
  object-position: top center;
  display: block;
}

.mockup-secondary {
  position: absolute;
  right: -10px;
  bottom: 0;
  width: 44%;
  border-radius: 18px 14px 14px 14px;
  overflow: hidden;
  border: 3px solid #ffffff;
  background: #ffffff;
  box-shadow: 0 18px 36px -12px rgba(31, 45, 79, 0.34);
  transition: transform 0.38s cubic-bezier(0.22, 1, 0.36, 1);
}

.mockup-secondary img {
  width: 100%;
  aspect-ratio: 16 / 10;
  object-fit: cover;
  object-position: top center;
  display: block;
}

.showcase-visual:hover .mockup-primary {
  transform: translateY(-4px);
}

.showcase-visual:hover .mockup-secondary {
  transform: translate(-6px, -8px) scale(1.03);
}

.eco-swap-enter-active,
.eco-swap-leave-active,
.eco-img-enter-active,
.eco-img-leave-active {
  transition: all 0.26s cubic-bezier(0.22, 1, 0.36, 1);
}
.eco-swap-enter-from,
.eco-img-enter-from {
  opacity: 0;
  transform: translateY(10px);
}
.eco-swap-leave-to,
.eco-img-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

.showcase-caption-bar {
  margin: 22px 0 28px;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 24px;
}

.showcase-caption-bar strong {
  font-size: 16px;
  font-weight: 650;
  color: var(--dha-ink);
}

.showcase-caption-bar span {
  font-size: 13.5px;
  color: var(--dha-muted);
}

/* 4 Access Mode Cards */
.access-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 34px;
}

.access-card {
  display: block;
  padding: 20px;
  border-radius: 22px;
  background: var(--dha-surface);
  border: 1px solid transparent;
  text-decoration: none !important;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s ease;
}

.access-card:hover {
  background: var(--dha-surface-hover);
  border-color: #d6deee;
  transform: translateY(-2px);
}

.access-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.access-card h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  color: var(--dha-ink);
}

.access-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  font-weight: 600;
  color: var(--dha-blue);
  background: #e2e8f8;
  padding: 3px 8px;
  border-radius: 999px;
  white-space: nowrap;
}

.access-card p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.78;
  color: var(--dha-ink-secondary);
}

/* 4 Capabilities Row */
.capabilities-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 24px;
  padding-top: 26px;
  border-top: 1px solid var(--dha-line);
}

.cap-item h3 {
  margin: 0 0 8px;
  font-size: 15px;
  font-weight: 650;
  color: var(--dha-ink);
}

.cap-item p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.82;
  color: var(--dha-muted);
}

/* 4. Platforms Marquee */
.platforms-section {
  padding: 74px 0 40px;
}

.platforms-header {
  max-width: 760px;
  margin: 0 auto 30px;
  padding: 0 20px;
  text-align: center;
}

.platforms-header h2 {
  margin: 0 0 10px;
  border: 0;
  padding: 0;
  font-size: clamp(24px, 2.5vw, 34px);
  font-weight: 650;
  letter-spacing: -0.025em;
  color: var(--dha-ink);
}

.platforms-header p {
  margin: 0;
  font-size: 14px;
  color: var(--dha-muted);
}

.marquee-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: hidden;
}

.marquee-row {
  overflow: hidden;
  display: flex;
}

.marquee-track {
  display: flex;
  width: max-content;
  animation: marquee-left 48s linear infinite;
}

.marquee-row.is-reverse .marquee-track {
  animation-name: marquee-right;
  animation-duration: 54s;
}

.marquee-row:hover .marquee-track {
  animation-play-state: paused;
}

.marquee-group {
  display: flex;
  gap: 12px;
  padding-right: 12px;
}

.platform-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 15px;
  border-radius: 999px;
  background: var(--dha-surface);
  border: 1px solid #e6ebf4;
  white-space: nowrap;
}

.chip-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.chip-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--dha-ink);
}

.chip-id {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  color: var(--dha-muted);
  background: transparent;
  padding: 0;
}

@keyframes marquee-left {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(-50%);
  }
}

@keyframes marquee-right {
  from {
    transform: translateX(-50%);
  }
  to {
    transform: translateX(0);
  }
}

/* 5. Closing Footer */
.closing-section {
  max-width: 1140px;
  margin: 0 auto;
  padding: 64px clamp(20px, 5vw, 48px) 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.closing-brand {
  text-align: center;
  margin-bottom: 26px;
}

.closing-logo {
  width: 54px;
  height: 54px;
  border-radius: 15px;
  margin: 0 auto 12px;
  display: block;
  box-shadow: 0 10px 24px -10px rgba(38, 51, 77, 0.25);
}

.closing-brand p {
  margin: 0;
  font-size: 13px;
  color: var(--dha-muted);
}

.closing-brand strong {
  color: var(--dha-ink-secondary);
}

.spotlight-card {
  width: 100%;
  max-width: 860px;
  border-radius: 26px;
  background: var(--dha-surface);
  padding: 26px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 22px;
}

.spotlight-left h3 {
  margin: 0 0 6px;
  font-size: 18px;
  font-weight: 650;
  color: var(--dha-ink);
}

.spotlight-left p {
  margin: 0;
  font-size: 13px;
  color: var(--dha-ink-secondary);
}

.spotlight-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}

.pill-link {
  padding: 8px 15px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid #e0e6f2;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--dha-ink) !important;
  text-decoration: none !important;
  transition: all 0.2s ease;
}

.pill-link:hover {
  border-color: var(--dha-blue);
  color: var(--dha-blue) !important;
}

.pill-link.is-primary {
  background: var(--dha-blue);
  border-color: var(--dha-blue);
  color: #ffffff !important;
}

.pill-link.is-primary:hover {
  background: var(--dha-blue-hover);
  color: #ffffff !important;
}

.quick-links-grid {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 28px;
}

.quick-card {
  display: block;
  padding: 18px;
  border-radius: 20px;
  background: var(--dha-surface);
  text-decoration: none !important;
  transition:
    background 0.2s ease,
    transform 0.2s ease;
}

.quick-card:hover {
  background: var(--dha-surface-hover);
  transform: translateY(-2px);
}

.quick-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.quick-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--dha-blue);
}

.quick-arrow {
  color: var(--dha-muted);
  font-size: 14px;
}

.quick-card h4 {
  margin: 0 0 5px;
  font-size: 15px;
  font-weight: 650;
  color: var(--dha-ink);
}

.quick-card p {
  margin: 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--dha-muted);
}

.closing-note {
  margin: 0;
  font-size: 12px;
  color: var(--dha-muted);
  text-align: center;
}

/* Fixed Viewport Progressive Bottom Blur */
.viewport-softness {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  height: 60px;
  pointer-events: none;
  z-index: 18;
}

.blur-layer {
  position: absolute;
  inset: 0;
}
.b1 {
  backdrop-filter: blur(1px);
  mask-image: linear-gradient(to bottom, transparent 0%, #000 35%);
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 35%);
}
.b2 {
  backdrop-filter: blur(3px);
  mask-image: linear-gradient(to bottom, transparent 22%, #000 60%);
  -webkit-mask-image: linear-gradient(to bottom, transparent 22%, #000 60%);
}
.b3 {
  backdrop-filter: blur(6px);
  mask-image: linear-gradient(to bottom, transparent 48%, #000 84%);
  -webkit-mask-image: linear-gradient(to bottom, transparent 48%, #000 84%);
}
.b4 {
  backdrop-filter: blur(10px);
  mask-image: linear-gradient(to bottom, transparent 70%, #000 100%);
  -webkit-mask-image: linear-gradient(to bottom, transparent 70%, #000 100%);
}

/* Frosted Native Dialogs */
.dha-dialog {
  padding: 0;
  border: 0;
  background: transparent;
  max-width: min(92vw, 680px);
  width: 100%;
  margin: auto;
  overflow: visible;
}

.lightbox-dialog {
  max-width: min(94vw, 980px);
}

.dha-dialog::backdrop {
  background: rgba(34, 46, 74, 0.36);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.dialog-panel {
  border-radius: 26px;
  background: #fbfcff;
  color: #222631;
  padding: 24px;
  box-shadow: 0 30px 100px rgba(27, 45, 96, 0.36);
}

.dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}

.dialog-brand {
  display: flex;
  align-items: center;
  gap: 14px;
}

.dialog-icon {
  width: 48px;
  height: 48px;
  border-radius: 13px;
  flex-shrink: 0;
}

.dialog-head h3 {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
  color: inherit;
}

.dialog-head p {
  margin: 3px 0 0;
  font-size: 13px;
  color: #6b7488;
}

.dialog-close {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  border: 0;
  background: #edf0f7;
  color: #4f596d;
  font-size: 14px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.2s ease;
}

.dialog-close:hover {
  background: #dfe5f2;
}

.deploy-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  background: #edf0f7;
  padding: 4px;
  border-radius: 13px;
  margin-bottom: 16px;
}

.deploy-tab {
  border: 0;
  background: transparent;
  padding: 7px 13px;
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 600;
  color: #5c677d;
  cursor: pointer;
}

.deploy-tab.is-active {
  background: #ffffff;
  color: #506bdf;
  box-shadow: 0 2px 6px rgba(34, 38, 49, 0.08);
}

.deploy-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.deploy-meta p {
  margin: 0;
  font-size: 13px;
  color: #556075;
}

.deploy-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  color: #506bdf;
  background: #e6ecfb;
  padding: 3px 9px;
  border-radius: 999px;
  white-space: nowrap;
}

.deploy-code-box {
  position: relative;
  border-radius: 16px;
  background: #171c28;
  color: #e6ecf8;
  padding: 16px 18px;
  overflow-x: auto;
}

.deploy-code-box pre {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre;
}

.deploy-code-box code {
  background: transparent;
  color: inherit;
  padding: 0;
}

.code-copy-btn {
  position: absolute;
  top: 10px;
  right: 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.1);
  color: #f3f6fc;
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.code-copy-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.deploy-hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: #747f96;
}

.dialog-foot {
  margin-top: 20px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

/* Lightbox */
.lightbox-badge {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  color: #506bdf;
  background: #e6ecfb;
  padding: 2px 9px;
  border-radius: 999px;
  margin-bottom: 6px;
}

.lightbox-image-frame {
  border-radius: 18px;
  overflow: hidden;
  border: 1px solid #e4e8f2;
  background: #edf0f7;
}

.lightbox-image-frame img {
  width: 100%;
  max-height: 62vh;
  object-fit: contain;
  display: block;
}

.lightbox-footer {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.lightbox-footer p {
  margin: 0;
  font-size: 13px;
  color: #5c677d;
  max-width: 540px;
  line-height: 1.7;
}

.lightbox-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.lightbox-stepper {
  display: flex;
  align-items: center;
  gap: 8px;
}

.step-count {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: #5e687e;
  font-variant-numeric: tabular-nums;
}

/* Paused Motion State */
.dha-home.motion-paused *,
.dha-home.motion-paused *::before,
.dha-home.motion-paused *::after {
  animation-play-state: paused !important;
}

/* Responsive */
@media (max-width: 1100px) {
  .access-grid,
  .capabilities-grid,
  .quick-links-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .showcase-grid {
    grid-template-columns: 1fr;
  }
  .ecosystem-head {
    flex-direction: column;
    align-items: flex-start;
  }
}

@media (max-width: 960px) {
  .hero-inner {
    grid-template-columns: 1fr;
    gap: 18px;
  }
  .hero-copy {
    max-width: 100%;
  }
  .hero-controls {
    justify-content: flex-start;
  }
  .spotlight-card {
    flex-direction: column;
    align-items: flex-start;
  }
}

@media (max-width: 680px) {
  .hero-section {
    padding: 22px 18px 24px;
    min-height: auto;
  }
  .hero-brand-row {
    gap: 12px;
  }
  .hero-app-icon {
    width: 54px;
    height: 54px;
    border-radius: 15px;
  }
  .star-callout {
    transform: rotate(-1.5deg);
    margin-top: 4px;
  }
  .gallery-section {
    padding-top: 48px;
  }
  .section-head {
    flex-direction: column;
    align-items: flex-start;
    padding: 0 18px;
  }
  .gallery-track {
    padding: 16px 18px 24px;
    gap: 16px;
  }
  .gallery-card {
    flex: 0 0 84vw;
  }
  .gallery-fade {
    width: 24px;
  }
  .gallery-frame {
    border-radius: 32px 18px 18px 18px;
    padding: 10px;
  }
  .gallery-image-wrap {
    border-radius: 24px 12px 12px 12px;
  }
  .ecosystem-section {
    padding: 48px 18px 24px;
  }
  .showcase-card {
    border-radius: 32px 18px 18px 18px;
    padding: 20px;
  }
  .mockup-secondary {
    right: 0;
    width: 48%;
  }
  .access-grid,
  .capabilities-grid,
  .quick-links-grid {
    grid-template-columns: 1fr;
  }
  .viewport-softness {
    height: 40px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dha-home *,
  .dha-home *::before,
  .dha-home *::after {
    animation: none !important;
    transition-duration: 0.01ms !important;
  }
}
</style>
