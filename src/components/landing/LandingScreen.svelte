<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { applyVibe, markVibeHandled, vibeAlreadyHandled, VIBES } from '../../lib/appearance';
  import { loadLastQuiz } from '../../lib/quiz-storage';
  import { isTmdbConfigured } from '../../lib/tmdb';
  import { appState } from '../../state/app.svelte';
  import { profileState } from '../../state/profile.svelte';
  import { uiState } from '../../state/ui.svelte';
  import SampleCard from './SampleCard.svelte';
  import TopShelfHero from './TopShelfHero.svelte';

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let gridEl = $state<HTMLElement | null>(null);
  let lockedMinHeight = $state<string | undefined>(undefined);
  let useSampleFallback = $state(!isTmdbConfigured);
  let showVibeCard = $state(!vibeAlreadyHandled());
  const lastQuiz = loadLastQuiz();

  const stats = $derived(profileState.stats);
  const p = $derived(profileState.profile);
  const returning = $derived(stats.ratedCount > 0);

  let destroyed = false;
  let ambient: { destroy(): void } | null = null;

  function handleCarouselUnavailable() {
    if (destroyed) return;
    if (gridEl && window.matchMedia('(min-width: 861px)').matches) {
      lockedMinHeight = `${gridEl.offsetHeight}px`;
    }
    useSampleFallback = true;
  }

  function dismissVibe(permanent: boolean) {
    if (permanent) markVibeHandled('skipped');
    showVibeCard = false;
  }

  onMount(() => {
    const raf = requestAnimationFrame(() => {
      if (destroyed || !canvasEl) return;
      void import('../../lib/ambient')
        .then(({ AmbientField }) => {
          if (destroyed || !canvasEl) return;
          ambient = new AmbientField(canvasEl);
        })
        .catch(() => {
          /* ambient canvas is progressive enhancement */
        });
    });

    return () => {
      cancelAnimationFrame(raf);
    };
  });

  onDestroy(() => {
    destroyed = true;
    ambient?.destroy();
    ambient = null;
  });
</script>

<div class="screen landing">
  <canvas bind:this={canvasEl} class="landing-canvas" aria-hidden="true"></canvas>

  <div
    bind:this={gridEl}
    class="landing-grid"
    style={lockedMinHeight ? `min-height:${lockedMinHeight}` : undefined}
  >
    <div class="landing-content">
      <p class="landing-mood-accent reveal" style="--reveal: 0">
        Curated for tonight’s mood
      </p>
      <h1 class="landing-title reveal" style="--reveal: 1" tabindex="-1">
        Find something you’ll actually like
      </h1>
      <p class="landing-sub reveal" style="--reveal: 2">
        Seven quick questions, a few titles you already know, and a live pull from thousands of movies and shows — matched to you, not to what everyone else is watching.
      </p>

      {#if returning}
        <p class="welcome-back reveal" style="--reveal: 3">
          <span class="avatar-circle" style={`background:${p.avatarColor}`}>
            {p.avatarEmoji ?? p.displayName.charAt(0).toUpperCase()}
          </span>
          <span>
            <strong>Welcome back, {p.displayName}</strong>
            — {stats.ratedCount} title{stats.ratedCount === 1 ? '' : 's'} rated here so far. New picks build on all of it.
          </span>
        </p>
      {/if}

      <div class="landing-actions reveal" style="--reveal: 4">
        <button
          class="btn btn-primary btn-lg"
          type="button"
          onclick={() => appState.setScreen('quiz')}
        >
          {returning ? 'Get fresh picks' : 'Find my next watch'} →
        </button>
        {#if lastQuiz}
          <button
            class="btn btn-ghost"
            type="button"
            data-repeat-last-quiz
            onclick={() => {
              appState.setQuizAnswers(lastQuiz);
              appState.setScreen('rating');
            }}
          >
            Repeat last quiz
          </button>
        {/if}
        <button
          class="btn btn-quiet"
          type="button"
          onclick={() => appState.setScreen('search')}
        >
          Search a title you love
        </button>
      </div>

      <p class="landing-trust reveal" style="--reveal: 4">
        No account required. Your profile stays on this device, and it takes about a minute.
      </p>

      {#if showVibeCard}
        <section class="vibe-card reveal" style="--reveal: 5" aria-label="Choose your look">
          <div class="vibe-card-head">
            <strong>Choose your vibe</strong>
            <span>Optional — change it any time from Appearance.</span>
          </div>
          <div class="vibe-row">
            {#each VIBES as v (v.id)}
              <button
                class="chip chip-btn"
                type="button"
                title={v.blurb}
                onclick={() => {
                  applyVibe(v.id);
                  showVibeCard = false;
                }}
              >
                {v.label}
              </button>
            {/each}
          </div>
          <div class="vibe-card-actions">
            <button class="btn-text" type="button" onclick={() => dismissVibe(true)}>Skip</button>
            <button class="btn-text" type="button" onclick={() => dismissVibe(false)}>Not now</button>
            <button class="btn-text" type="button" onclick={() => uiState.openAppearancePanel('appearance')}>More options…</button>
          </div>
        </section>
      {/if}

      {#if !isTmdbConfigured}
        <p class="config-warning" role="status">
          Live recommendations are switched off: this build has no TMDB API key. Add one (see the README) to get results.
        </p>
      {/if}
    </div>

    {#if useSampleFallback}
      <SampleCard />
    {:else}
      <TopShelfHero onUnavailable={handleCarouselUnavailable} />
    {/if}
  </div>
</div>
