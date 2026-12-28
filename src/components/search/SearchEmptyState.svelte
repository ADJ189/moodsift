<script lang="ts">
  let {
    phase,
    errorMessage = '',
    onRetry,
    onClearFilters,
  }: {
    phase: 'idle' | 'loading' | 'empty' | 'error' | 'offline' | 'config-error';
    errorMessage?: string;
    onRetry: () => void;
    onClearFilters: () => void;
  } = $props();
</script>

{#if phase === 'idle'}
  <div class="state-message">
    <h2>Explore movies, shows, directors &amp; genres</h2>
    <p>
      Search by title or person, or combine IMDb-style filters like
      <code>director:"Denis Villeneuve"</code>, <code>genre:scifi</code>,
      <code>year:2010-2024</code>, <code>rating&gt;=8</code>, or <code>sort:rating</code>.
    </p>
  </div>
{:else if phase === 'loading'}
  <div class="state-message" role="status" aria-live="polite">
    <p>Searching catalog…</p>
  </div>
{:else if phase === 'config-error'}
  <div class="state-message" role="alert">
    <h2>Search is not configured</h2>
    <p>The server has not configured a TMDB token yet. Set <code>TMDB_TOKEN</code> in Cloudflare Worker secrets (or local <code>.env</code>).</p>
  </div>
{:else if phase === 'offline'}
  <div class="state-message" role="alert">
    <h2>You appear to be offline</h2>
    <p>Check your connection and try again. Local history matches still appear when cached.</p>
    <button type="button" class="btn btn-primary" onclick={onRetry}>Try again</button>
  </div>
{:else if phase === 'error'}
  <div class="state-message" role="alert">
    <h2>Search couldn’t complete</h2>
    <p>{errorMessage || 'TMDB did not respond cleanly. Please try again.'}</p>
    <button type="button" class="btn btn-primary" onclick={onRetry}>Try again</button>
  </div>
{:else if phase === 'empty'}
  <div class="state-message">
    <h2>No matching titles found</h2>
    <p>Try widening your year range, lowering the minimum rating, or clearing a filter.</p>
    <button type="button" class="btn btn-ghost" onclick={onClearFilters}>Clear filters</button>
  </div>
{/if}
