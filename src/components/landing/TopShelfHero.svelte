<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { ICON } from '../../lib/icons';
  import { backdropUrl, getLandingShowcase, posterUrl } from '../../lib/tmdb';
  import type { CatalogItem } from '../../lib/types';
  import { appState } from '../../state/app.svelte';
  import { appearanceState } from '../../state/appearance.svelte';
  import Icon from '../ui/Icon.svelte';
  import PosterImage from '../ui/PosterImage.svelte';

  interface Props {
    onUnavailable?: () => void;
    autoplay?: boolean;
  }

  let { onUnavailable, autoplay = true }: Props = $props();

  type MotionLevel = 'full' | 'subtle' | 'off';

  const AUTOPLAY_MS = 7000;
  const MANUAL_COOLDOWN_MS = 8000;
  const INTENT_PX = 6;
  const COMMIT_RATIO = 0.22;
  const COMMIT_VELOCITY = 0.45;
  const VELOCITY_WINDOW_MS = 100;
  const SIDE_STEP = 0.58;
  const PARALLAX_RATIO = 0.85;
  const BACKDROP_SHIFT_PX = 14;

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  function circularOffset(i: number, active: number, n: number): number {
    let d = (((i - active) % n) + n) % n;
    if (d > n / 2) d -= n;
    return d;
  }

  function describe(item: CatalogItem): string {
    return `${item.title}, ${item.year}, ${item.type === 'movie' ? 'movie' : 'series'}`;
  }

  interface DragState {
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    intent: boolean;
    abandoned: boolean;
    captured: boolean;
    samples: { x: number; t: number }[];
  }

  let items = $state<CatalogItem[]>([]);
  let loaded = $state(false);
  let activeIndex = $state(0);
  let isDragging = $state(false);
  let isPausedByUser = $state(false);
  let isPointerInside = $state(false);
  let isFocusedWithin = $state(false);
  let isVisible = $state(typeof IntersectionObserver === 'undefined');
  let isReady = $state(false);
  let swipeCurve = $state(false);
  let dragStepsValue = $state(0);
  let statusText = $state('');
  let narrow = $state(false);
  let motion = $state<MotionLevel>('subtle');

  let bdUrl0 = $state('');
  let bdUrl1 = $state('');
  let bdOn0 = $state(false);
  let bdOn1 = $state(false);
  let backdropFront = 0;
  let backdropToken = 0;

  let rootEl = $state<HTMLElement | null>(null);
  let stageEl = $state<HTMLElement | null>(null);
  let titleEl = $state<HTMLElement | null>(null);
  let lineEl = $state<HTMLElement | null>(null);
  let bdImg0 = $state<HTMLImageElement | null>(null);
  let bdImg1 = $state<HTMLImageElement | null>(null);

  let destroyed = false;
  let stageWidth = 0;
  let cardWidth = 0;
  let drag: DragState | null = null;
  let suppressClick = false;
  let suppressTimer: number | null = null;
  let rafId: number | null = null;
  let readyRaf: number | null = null;
  let autoplayTimer: number | null = null;
  let lastInteraction = -Infinity;
  const warmed = new Set<string>();
  const requestController = new AbortController();

  function readMotion(): MotionLevel {
    const site = document.documentElement.getAttribute('data-motion');
    const osReduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (site === 'off' || osReduce) return 'off';
    return site === 'full' ? 'full' : 'subtle';
  }

  function syncEnvironment() {
    motion = readMotion();
    narrow = typeof window !== 'undefined' && (window.matchMedia?.('(max-width: 520px)').matches ?? false);
  }

  $effect(() => {
    void appearanceState.motion;
    syncEnvironment();
    refreshAutoplay();
  });

  const activeItem = $derived(items[activeIndex]);
  const bdxPx = $derived.by(() => {
    const shift = BACKDROP_SHIFT_PX * (narrow ? 0.57 : 1) * (motion === 'subtle' ? 0.6 : 1) * (motion === 'off' ? 0 : 1);
    return (-clamp(dragStepsValue, -1, 1) * shift).toFixed(2);
  });

  function slideMetrics(i: number) {
    const n = items.length;
    const d = circularOffset(i, activeIndex, n);
    const amp = motion === 'off' ? 0 : motion === 'subtle' ? 0.6 : 1;
    const tiltAmp = amp * (narrow ? 0.6 : 1);
    const parAmp = amp * (narrow ? 0.6 : 1);
    const p = d + (d === 0 ? dragStepsValue : dragStepsValue * PARALLAX_RATIO);
    const a = Math.abs(p);
    const sign = Math.sign(p);
    const near = Math.min(a, 1);
    const mid = clamp(a - 1, 0, 1);
    const far = clamp(a - 2, 0, 1);
    const x = sign * (58 * near + 30 * mid + 12 * far);
    const y = 8 * near + 6 * mid;
    const scale = 1 - 0.12 * near - 0.05 * mid - 0.02 * far;
    let tilt = -sign * near * 5 * tiltAmp;
    if (d === 0) tilt = clamp(tilt, -3, 3);
    const opacity = a <= 1 ? 1 - 0.22 * a : a <= 2 ? 0.78 - 0.34 * (a - 1) : Math.max(0, 0.44 - 0.44 * (a - 2));
    return {
      d,
      style: `transform:translate3d(${x.toFixed(3)}%, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)}) rotateY(${tilt.toFixed(2)}deg);opacity:${opacity.toFixed(3)};z-index:${100 - Math.round(a * 10)};--par:${(-clamp(p, -1.5, 1.5) * 2 * parAmp).toFixed(2)}px`,
    };
  }

  function fadeIn(node: HTMLElement | null) {
    if (!node || motion === 'off' || typeof node.animate !== 'function') return;
    node.animate(
      [
        { opacity: 0, transform: 'translateY(4px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: motion === 'subtle' ? 160 : 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }

  function warm(url: string | null) {
    if (!url || warmed.has(url)) return;
    warmed.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  }

  function warmAround(index: number) {
    const n = items.length;
    for (const k of [0, 1, -1]) {
      const item = items[(((index + k) % n) + n) % n];
      if (!item) continue;
      warm(posterUrl(item.posterPath, 'md'));
      warm(backdropUrl(item.backdropPath));
    }
  }

  function showBackdrop(item: CatalogItem) {
    const token = ++backdropToken;
    const url = backdropUrl(item.backdropPath) ?? posterUrl(item.posterPath, 'md');
    const frontIs0 = backdropFront === 0;
    const frontUrl = frontIs0 ? bdUrl0 : bdUrl1;
    const frontOn = frontIs0 ? bdOn0 : bdOn1;

    if (!url) {
      if (frontIs0) { bdOn0 = false; bdUrl0 = ''; }
      else { bdOn1 = false; bdUrl1 = ''; }
      return;
    }
    if (frontUrl === url && frontOn) return;

    const backIdx = 1 - backdropFront;
    if (backIdx === 0) { bdOn0 = false; bdUrl0 = url; }
    else { bdOn1 = false; bdUrl1 = url; }

    queueMicrotask(() => {
      if (destroyed || token !== backdropToken) return;
      const backImg = backIdx === 0 ? bdImg0 : bdImg1;
      if (backImg && backImg.complete && backImg.naturalWidth > 0) {
        onBackdropLoad(backIdx, token);
      }
    });
  }

  function onBackdropLoad(idx: number, token = backdropToken) {
    if (destroyed || token !== backdropToken) return;
    if (idx === 0) { bdOn0 = true; bdOn1 = false; }
    else { bdOn1 = true; bdOn0 = false; }
    backdropFront = idx;
  }

  function onBackdropError(idx: number, token = backdropToken) {
    if (destroyed || token !== backdropToken) return;
    if (idx === 0) { bdUrl0 = ''; bdOn1 = false; }
    else { bdUrl1 = ''; bdOn0 = false; }
  }

  function clearAutoplay() {
    if (autoplayTimer !== null) {
      clearTimeout(autoplayTimer);
      autoplayTimer = null;
    }
  }

  function markInteraction() {
    lastInteraction = performance.now();
    clearAutoplay();
  }

  function canAutoplay(): boolean {
    return (
      !destroyed &&
      loaded &&
      autoplay &&
      items.length > 1 &&
      motion !== 'off' &&
      !isPausedByUser &&
      !isDragging &&
      !isPointerInside &&
      !isFocusedWithin &&
      !document.hidden &&
      isVisible
    );
  }

  function refreshAutoplay() {
    if (!canAutoplay()) {
      clearAutoplay();
      return;
    }
    if (autoplayTimer !== null) return;
    const wait = Math.max(AUTOPLAY_MS, lastInteraction + MANUAL_COOLDOWN_MS - performance.now());
    autoplayTimer = window.setTimeout(() => {
      autoplayTimer = null;
      if (!canAutoplay()) return;
      setActive(activeIndex + 1, 'auto');
    }, wait);
  }

  function setActive(next: number, source: 'manual' | 'auto' | 'drag') {
    const n = items.length;
    if (n === 0) return;
    const target = ((next % n) + n) % n;
    if (target === activeIndex) return;
    swipeCurve = source === 'drag';
    activeIndex = target;
    dragStepsValue = 0;
    const item = items[target]!;
    queueMicrotask(() => {
      fadeIn(titleEl);
      fadeIn(lineEl);
    });
    showBackdrop(item);
    warmAround(target);
    if (source !== 'auto') {
      statusText = `${target + 1} of ${n}: ${describe(item)}`;
      markInteraction();
    }
    refreshAutoplay();
  }

  const goTo = (index: number) => setActive(index, 'manual');
  const step = (dir: number) => setActive(activeIndex + dir, 'manual');

  function explore() {
    const item = items[activeIndex];
    if (!item || destroyed) return;
    appState.openInSearch({ kind: 'title', id: item.id, tmdbType: item.tmdbType });
  }

  function togglePause() {
    isPausedByUser = !isPausedByUser;
    markInteraction();
    refreshAutoplay();
  }

  function computeDragSteps(): number {
    if (!drag || cardWidth <= 0) return 0;
    const raw = (drag.lastX - drag.startX) / (cardWidth * SIDE_STEP);
    return Math.abs(raw) <= 1 ? raw : Math.sign(raw) * (1 + (Math.abs(raw) - 1) * 0.1);
  }

  function flushDrag() {
    rafId = null;
    if (drag?.intent) dragStepsValue = computeDragSteps();
  }

  function onPointerDown(e: PointerEvent) {
    if (destroyed || items.length < 2 || !stageEl) return;
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (stageWidth <= 0) stageWidth = stageEl.clientWidth;
    if (cardWidth <= 0) {
      const firstSlide = stageEl.querySelector<HTMLElement>('.lc-slide');
      cardWidth = firstSlide?.offsetWidth ?? 0;
    }
    drag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      intent: false,
      abandoned: false,
      captured: false,
      samples: [{ x: e.clientX, t: e.timeStamp }],
    };
  }

  function onPointerMove(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id || d.abandoned || !stageEl) return;
    d.lastX = e.clientX;
    if (!d.intent) {
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        d.abandoned = true;
        return;
      }
      if (Math.abs(dx) < INTENT_PX || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      d.intent = true;
      isDragging = true;
      clearAutoplay();
      try {
        stageEl.setPointerCapture(d.id);
        d.captured = true;
      } catch {
        /* best effort */
      }
    }
    d.samples.push({ x: e.clientX, t: e.timeStamp });
    while (d.samples.length > 2 && e.timeStamp - d.samples[0]!.t > VELOCITY_WINDOW_MS) d.samples.shift();
    if (rafId === null) rafId = requestAnimationFrame(flushDrag);
  }

  function endDrag(commit: boolean, finalX?: number) {
    const d = drag;
    if (!d) return;
    drag = null;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    try {
      if (d.captured && stageEl?.hasPointerCapture(d.id)) stageEl.releasePointerCapture(d.id);
    } catch {
      /* already released */
    }
    if (d.intent || d.abandoned) {
      suppressClick = true;
      if (suppressTimer !== null) clearTimeout(suppressTimer);
      suppressTimer = window.setTimeout(() => {
        suppressClick = false;
        suppressTimer = null;
      }, 0);
    }
    if (!d.intent) return;

    isDragging = false;
    const dx = (finalX ?? d.lastX) - d.startX;
    const first = d.samples[0]!;
    const last = d.samples[d.samples.length - 1]!;
    const dt = last.t - first.t;
    const velocity = dt > 0 ? (last.x - first.x) / dt : 0;
    const far = Math.abs(dx) > stageWidth * COMMIT_RATIO;
    const flick = Math.abs(velocity) >= COMMIT_VELOCITY && Math.abs(dx) >= 10 && Math.sign(velocity) === Math.sign(dx);
    if (commit && (far || flick)) {
      setActive(activeIndex + (dx < 0 ? 1 : -1), 'drag');
    } else {
      swipeCurve = true;
      dragStepsValue = 0;
      markInteraction();
      refreshAutoplay();
    }
  }

  function onStageClick(e: MouseEvent) {
    if (suppressClick) {
      e.preventDefault();
      e.stopPropagation();
      suppressClick = false;
      return;
    }
    const slide = (e.target as Element | null)?.closest<HTMLElement>('.lc-slide');
    if (!slide || slide.classList.contains('is-far')) return;
    const index = Number(slide.dataset.index);
    if (index === activeIndex) explore();
    else goTo(index);
  }

  function onRootKeydown(e: KeyboardEvent) {
    if (items.length < 2 || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(items.length - 1);
    else return;
    e.preventDefault();
  }

  onMount(() => {
    syncEnvironment();
    const reduceMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const narrowMq = window.matchMedia?.('(max-width: 520px)');
    const onMq = () => {
      syncEnvironment();
      refreshAutoplay();
    };
    reduceMq?.addEventListener('change', onMq);
    narrowMq?.addEventListener('change', onMq);

    const onVis = () => refreshAutoplay();
    document.addEventListener('visibilitychange', onVis);

    const motionWatch = new MutationObserver(() => {
      syncEnvironment();
      refreshAutoplay();
    });
    motionWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });

    let intersection: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined' && rootEl) {
      intersection = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          isVisible = entry.isIntersecting && entry.intersectionRatio >= 0.35;
          refreshAutoplay();
        },
        { threshold: [0, 0.35, 0.6] }
      );
      intersection.observe(rootEl);
    }

    let resize: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && stageEl) {
      resize = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.target === stageEl) stageWidth = entry.contentRect.width;
          else cardWidth = entry.contentRect.width;
        }
      });
      resize.observe(stageEl);
    }

    getLandingShowcase(requestController.signal).then(
      (list) => {
        if (destroyed) return;
        const sliced = list.slice(0, 8);
        if (sliced.length === 0) {
          onUnavailable?.();
          return;
        }
        items = sliced;
        loaded = true;
        showBackdrop(sliced[0]!);
        warmAround(0);
        queueMicrotask(() => {
          const firstSlide = stageEl?.querySelector<HTMLElement>('.lc-slide');
          if (firstSlide && resize) resize.observe(firstSlide);
          readyRaf = requestAnimationFrame(() => {
            readyRaf = null;
            if (!destroyed) isReady = true;
          });
        });
        refreshAutoplay();
      },
      (err: unknown) => {
        if (destroyed || (err instanceof DOMException && err.name === 'AbortError')) return;
        onUnavailable?.();
      }
    );

    return () => {
      reduceMq?.removeEventListener('change', onMq);
      narrowMq?.removeEventListener('change', onMq);
      document.removeEventListener('visibilitychange', onVis);
      motionWatch.disconnect();
      intersection?.disconnect();
      resize?.disconnect();
    };
  });

  onDestroy(() => {
    destroyed = true;
    requestController.abort();
    clearAutoplay();
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (readyRaf !== null) cancelAnimationFrame(readyRaf);
    if (suppressTimer !== null) clearTimeout(suppressTimer);
    try {
      if (drag?.captured && stageEl?.hasPointerCapture(drag.id)) stageEl.releasePointerCapture(drag.id);
    } catch {
      /* already released */
    }
    drag = null;
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={rootEl}
  class="lc reveal"
  class:lc--swipe={swipeCurve}
  class:lc--single={loaded && items.length === 1}
  class:is-dragging={isDragging}
  class:is-ready={isReady}
  style="--reveal: 3"
  role="region"
  aria-roledescription="carousel"
  aria-label="Popular film and series gallery"
  aria-busy={loaded ? 'false' : 'true'}
  data-lc-motion={motion}
  onkeydown={onRootKeydown}
  onpointerenter={(e) => {
    if (e.pointerType === 'touch') return;
    isPointerInside = true;
    refreshAutoplay();
  }}
  onpointerleave={(e) => {
    if (e.pointerType === 'touch') return;
    isPointerInside = false;
    refreshAutoplay();
  }}
  onfocusin={() => {
    isFocusedWithin = true;
    refreshAutoplay();
  }}
  onfocusout={(e) => {
    if (e.relatedTarget instanceof Node && rootEl?.contains(e.relatedTarget)) return;
    isFocusedWithin = false;
    refreshAutoplay();
  }}
>
  <div class="lc-head">
    <p class="lc-eyebrow">Popular picks</p>
    <p class="lc-note">Not personalised</p>
    <span class="lc-hint" hidden={loaded && items.length <= 1}>Drag, swipe or use ← →</span>
  </div>

  <div class="lc-stage-wrap">
    <div class="lc-atmos" aria-hidden="true" style={`--bdx:${bdxPx}px`}>
      <img
        bind:this={bdImg0}
        class="lc-bd"
        class:is-on={bdOn0}
        src={bdUrl0 || undefined}
        alt=""
        decoding="async"
        onload={() => onBackdropLoad(0)}
        onerror={() => onBackdropError(0)}
      />
      <img
        bind:this={bdImg1}
        class="lc-bd"
        class:is-on={bdOn1}
        src={bdUrl1 || undefined}
        alt=""
        decoding="async"
        onload={() => onBackdropLoad(1)}
        onerror={() => onBackdropError(1)}
      />
    </div>

    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={stageEl}
      class="lc-stage"
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={(e) => e.pointerId === drag?.id && endDrag(true, e.clientX)}
      onpointercancel={(e) => e.pointerId === drag?.id && endDrag(false)}
      onlostpointercapture={(e) => e.target === stageEl && e.pointerId === drag?.id && endDrag(false)}
      ondragstart={(e) => e.preventDefault()}
      onclick={onStageClick}
    >
      {#if !loaded}
        <div class="lc-skel" aria-hidden="true">
          <div class="lc-skel-card lc-skel-l skeleton"></div>
          <div class="lc-skel-card lc-skel-r skeleton"></div>
          <div class="lc-skel-card lc-skel-c skeleton"></div>
        </div>
      {:else}
        {#each items as item, i (`${item.tmdbType}:${item.id}`)}
          {@const m = slideMetrics(i)}
          <div
            class="lc-slide"
            class:is-active={m.d === 0}
            class:is-near={Math.abs(m.d) === 1}
            class:is-far={Math.abs(m.d) >= 2}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${items.length}: ${describe(item)}`}
            aria-hidden={m.d === 0 ? undefined : 'true'}
            data-index={i}
            style={m.style}
          >
            <div class="lc-card">
              <PosterImage
                src={posterUrl(item.posterPath, 'md')}
                alt=""
                fallbackText={item.title.trim().charAt(0).toUpperCase() || '\u2022'}
                eager={i === 0}
              />
              <span class="lc-gloss" aria-hidden="true"></span>
            </div>
          </div>
        {/each}
      {/if}
    </div>
  </div>

  <div class="lc-meta">
    {#if !loaded || !activeItem}
      <div class="lc-meta-skel" aria-hidden="true">
        <span class="skeleton lc-skel-bar lc-skel-bar-a"></span>
        <span class="skeleton lc-skel-bar lc-skel-bar-b"></span>
      </div>
    {:else}
      <div class="lc-meta-text">
        <p bind:this={titleEl} class="lc-title" title={activeItem.title}>{activeItem.title}</p>
        <p bind:this={lineEl} class="lc-line">
          <span class="lc-type">{activeItem.type === 'movie' ? 'Movie' : 'Series'}</span>
          <span>{activeItem.year}</span>
          {#if activeItem.voteAverage > 0 && activeItem.voteCount > 0}
            <span class="lc-rating">
              <span class="lc-ico" aria-hidden="true"><Icon svg={ICON.starFilled} size={13} /></span>
              {activeItem.voteAverage.toFixed(1)}
              <span class="visually-hidden"> TMDB rating</span>
            </span>
          {/if}
        </p>
      </div>
      <button
        class="btn btn-ghost lc-explore"
        type="button"
        aria-label={`Explore title: ${activeItem.title}`}
        onclick={explore}
      >
        Explore title
        <span class="lc-ico" aria-hidden="true"><Icon svg={ICON.arrowUpRight} size={15} /></span>
      </button>
    {/if}
  </div>

  <div class="lc-controls">
    {#if loaded && items.length > 1}
      <button class="lc-nav" type="button" aria-label="Previous title" onclick={() => step(-1)}>
        <span class="lc-ico" aria-hidden="true"><Icon svg={ICON.chevronLeft} size={16} /></span>
      </button>
      <div class="lc-dots">
        {#each items as item, i (`dot-${item.tmdbType}:${item.id}`)}
          <button
            class="lc-dot"
            type="button"
            aria-label={`Show ${i + 1} of ${items.length}: ${item.title}`}
            aria-current={i === activeIndex ? 'true' : undefined}
            onclick={() => goTo(i)}
          >
            <span class="lc-dot-mark" aria-hidden="true"></span>
          </button>
        {/each}
      </div>
      <button class="lc-nav" type="button" aria-label="Next title" onclick={() => step(1)}>
        <span class="lc-ico" aria-hidden="true"><Icon svg={ICON.chevronRight} size={16} /></span>
      </button>
    {/if}
  </div>

  <button
    class="lc-pause"
    type="button"
    hidden={!(loaded && items.length > 1 && motion !== 'off')}
    aria-label={isPausedByUser ? 'Resume automatic rotation' : 'Pause automatic rotation'}
    onclick={togglePause}
  >
    <span class="lc-ico" aria-hidden="true">
      <Icon svg={isPausedByUser ? ICON.play : ICON.pause} size={14} />
    </span>
  </button>

  <div class="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
    {statusText}
  </div>
</div>
