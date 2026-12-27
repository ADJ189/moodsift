<script lang="ts">
  import type { CardType, DesignStyle, SearchType } from '../../lib/appearance';
  import Self from './SettingsPreviews.svelte';

  interface Props {
    kind:
      | 'card'
      | 'style'
      | 'search'
      | 'layout'
      | 'preset'
      | 'stage-cards'
      | 'stage-search'
      | 'stage-theme';
    cardType?: CardType;
    designStyle?: DesignStyle;
    searchType?: SearchType;
    layout?: 'grid' | 'list' | 'spotlight';
    presetPatch?: { cardType?: CardType; designStyle?: DesignStyle; searchType?: SearchType };
  }

  let {
    kind,
    cardType = 'interactive',
    designStyle = 'cinematic',
    searchType = 'grouped',
    layout = 'grid',
    presetPatch = {},
  }: Props = $props();

  const SAMPLE_TITLES = [
    { title: 'The Midnight Reel', meta: '2019 · Movie · ★ 7.8', blurb: 'A projectionist finds a reel nobody ordered.', match: '94%' },
    { title: 'Harbor Lights', meta: '2022 · TV series', blurb: 'Night-shift pilots, one foggy winter.', match: '88%' },
    { title: 'Paper Moons', meta: '2016 · Movie · ★ 7.1', blurb: 'Two forgers and a very small town.', match: '85%' },
    { title: 'Velvet Static', meta: '2021 · Movie · ★ 6.9', blurb: 'A pirate radio host goes off-script.', match: '81%' },
    { title: 'Salt & Signal', meta: '2023 · TV series', blurb: 'Lighthouse keepers, a coded diary.', match: '79%' },
  ];
</script>

{#if kind === 'card'}
  <span class={`pv pv-card pv-card-${cardType}`} aria-hidden="true">
    <span class="pv-poster">
      {#if cardType === 'interactive'}
        <span class="pv-badge">94%</span>
      {/if}
      {#if cardType === 'interactive' || cardType === 'poster'}
        <span class="pv-actions"><i></i><i></i></span>
      {/if}
    </span>
    <span class="pv-body">
      <span class="pv-title">The Midnight Reel</span>
      {#if cardType === 'interactive'}
        <span class="pv-sub">Movie · Thriller</span>
        <i class="pv-meter"></i>
        <i class="pv-line" style="width:70%"></i>
      {:else if cardType === 'poster'}
        <span class="pv-sub">2019 · ★ 7.8</span>
      {:else if cardType === 'editorial'}
        <span class="pv-sub">Movie · 2019 · ★ 7.8</span>
        <i class="pv-line" style="width:95%"></i>
        <i class="pv-line" style="width:88%"></i>
        <i class="pv-line" style="width:60%"></i>
        <span class="pv-pill">Details</span>
      {:else}
        <span class="pv-sub">★ 7.8</span>
      {/if}
    </span>
  </span>
{:else if kind === 'style'}
  <span class="pv pv-style" data-ds={designStyle} aria-hidden="true">
    <span class="pv-poster"><span class="pv-badge">94%</span></span>
    <span class="pv-body">
      <span class="pv-title">The Midnight Reel</span>
      <span class="pv-sub">Movie · Thriller</span>
      <i class="pv-line" style="width:65%"></i>
    </span>
  </span>
{:else if kind === 'search'}
  <span class={`pv pv-search pv-search-${searchType}`} aria-hidden="true">
    <span class="pv-field"><span class="pv-sub">midnight</span></span>
    {#if searchType === 'grouped'}
      <span class="pv-panel pv-cols">
        <span class="pv-group">
          <span class="pv-group-label">Movies &amp; TV Shows</span>
          <span class="pv-row"><i class="pv-thumb"></i><span class="pv-meta"><span class="pv-title">The Midnight Reel</span><span class="pv-sub">2019 · Movie · ★ 7.8</span></span></span>
          <span class="pv-row"><i class="pv-thumb"></i><span class="pv-meta"><span class="pv-title">Midnight Harbor</span><span class="pv-sub">2022 · TV series</span></span></span>
        </span>
        <span class="pv-group">
          <span class="pv-group-label">People</span>
          <span class="pv-row"><i class="pv-thumb pv-round"></i><span class="pv-meta"><span class="pv-title">Mira Calloway</span><span class="pv-sub">Acting</span></span></span>
          <span class="pv-row"><i class="pv-thumb pv-round"></i><span class="pv-meta"><span class="pv-title">Jonas Midland</span><span class="pv-sub">Directing</span></span></span>
        </span>
      </span>
    {:else if searchType === 'compact'}
      <span class="pv-panel pv-narrow">
        <span class="pv-row"><i class="pv-thumb"></i><span class="pv-meta"><span class="pv-title">The Midnight Reel</span><span class="pv-sub">2019</span></span><span class="pv-tag">Movie</span></span>
        <span class="pv-row"><i class="pv-thumb"></i><span class="pv-meta"><span class="pv-title">Midnight Harbor</span><span class="pv-sub">2022</span></span><span class="pv-tag">TV</span></span>
        <span class="pv-row"><i class="pv-thumb pv-round"></i><span class="pv-meta"><span class="pv-title">Mira Calloway</span><span class="pv-sub">Acting</span></span><span class="pv-tag">Person</span></span>
      </span>
    {:else if searchType === 'expanded'}
      <span class="pv-panel pv-split">
        <span class="pv-group">
          <span class="pv-group-label">Movies &amp; TV Shows</span>
          <span class="pv-row"><i class="pv-thumb"></i><span class="pv-meta"><span class="pv-title">The Midnight Reel</span><span class="pv-sub">2019 · Movie · ★ 7.8</span></span></span>
          <span class="pv-row"><i class="pv-thumb"></i><span class="pv-meta"><span class="pv-title">Midnight Harbor</span><span class="pv-sub">2022 · TV series</span></span></span>
          <span class="pv-group-label">People</span>
          <span class="pv-row"><i class="pv-thumb pv-round"></i><span class="pv-meta"><span class="pv-title">Mira Calloway</span><span class="pv-sub">Acting</span></span></span>
        </span>
        <span class="pv-side">
          <i class="pv-side-poster"></i>
          <span class="pv-title">The Midnight Reel</span>
          <i class="pv-line" style="width:90%"></i>
          <i class="pv-line" style="width:70%"></i>
        </span>
      </span>
    {:else}
      <span class="pv-full">
        <span class="pv-chips">
          <span class="pv-chip pv-on">All</span>
          <span class="pv-chip">Movies</span>
          <span class="pv-chip">TV Shows</span>
          <span class="pv-chip">People</span>
        </span>
        <span class="pv-mini-grid">
          <i class="pv-mini-card"></i>
          <i class="pv-mini-card"></i>
          <i class="pv-mini-card"></i>
          <i class="pv-mini-card"></i>
        </span>
      </span>
    {/if}
  </span>
{:else if kind === 'layout'}
  <span class={`pv pv-layout pv-layout-${layout}`} aria-hidden="true">
    {#if layout === 'grid'}
      {#each [0, 1, 2, 3, 4, 5] as i (i)}<i class="pv-cell"></i>{/each}
    {:else if layout === 'list'}
      {#each [0, 1, 2] as i (i)}<i class="pv-list-row"></i>{/each}
    {:else}
      <i class="pv-cell pv-big"></i>
      <i class="pv-cell"></i>
      <i class="pv-cell"></i>
    {/if}
  </span>
{:else if kind === 'preset'}
  {const ct = $derived(presetPatch.cardType ?? 'interactive')}
  {const posters = $derived(ct === 'editorial' ? 2 : ct === 'compact' ? 4 : 3)}
  <span
    class="pv pv-style pv-reel"
    data-ds={presetPatch.designStyle ?? 'cinematic'}
    data-ct={ct}
    data-st={presetPatch.searchType ?? 'grouped'}
    aria-hidden="true"
  >
    <span class="pv-reel-field"><i></i><i></i></span>
    <span class="pv-reel-row">
      {#each Array.from({ length: posters }, (_, i) => i) as i (i)}
        <span class="pv-reel-card"><i class="pv-reel-art"></i><i class="pv-line"></i></span>
      {/each}
    </span>
  </span>
{:else if kind === 'stage-cards'}
  <span class="st st-cards" aria-hidden="true">
    <span class="st-caption">Illustrative sample — not a recommendation</span>
    <span class="st-grid">
      {#each SAMPLE_TITLES as s, i (s.title)}
        <span class={["st-card", (i === 0) && "st-featured"]}>
          <span class="st-art">
            <span class="st-match">{s.match}</span>
            <span class="st-acts"><i></i><i></i></span>
          </span>
          <span class="st-info">
            <span class="st-title">{s.title}</span>
            <span class="st-meta">{s.meta}</span>
            <span class="st-blurb">{s.blurb}</span>
            <i class="st-meter"></i>
          </span>
        </span>
      {/each}
    </span>
  </span>
{:else if kind === 'stage-search'}
  <span class="st st-search" aria-hidden="true">
    <span class="st-caption">Sample query and results — nothing is searched here</span>
    {#each (['grouped', 'compact', 'expanded', 'full-page'] as const) as v (v)}
      <span class="st-variant" data-v={v}>
        <Self kind="search" searchType={v} />
      </span>
    {/each}
  </span>
{:else if kind === 'stage-theme'}
  {const feat = $derived(SAMPLE_TITLES[0]!)}
  <span class="st st-theme" aria-hidden="true">
    <span class="st-caption">Illustrative sample — follows your palette, accent and mode</span>
    <span class="st-screen">
      <span class="st-bar">
        <i class="st-logo"></i>
        <span class="st-wordmark">Moodsift</span>
        <i class="st-bar-fill"></i>
        <i class="st-btn"></i>
      </span>
      <span class="st-hero">
        <span class="st-card st-featured">
          <span class="st-art">
            <span class="st-match">{feat.match}</span>
            <span class="st-acts"><i></i><i></i></span>
          </span>
          <span class="st-info">
            <span class="st-title">{feat.title}</span>
            <span class="st-meta">{feat.meta}</span>
            <span class="st-blurb">{feat.blurb}</span>
            <i class="st-meter"></i>
          </span>
        </span>
        <span class="st-side">
          <span class="st-kicker">Tonight’s pick</span>
          <span class="st-heading">Find your next film</span>
          <span class="st-copy">Seven questions, a few ratings, and a short list that fits the mood.</span>
          <span class="st-chips">
            <span class="st-chip st-on">Thriller</span>
            <span class="st-chip">Mystery</span>
            <span class="st-chip">2010s</span>
          </span>
          <span class="st-cta">See my matches</span>
        </span>
      </span>
    </span>
  </span>
{/if}
