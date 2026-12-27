<script lang="ts">
  import { getRegionOverride, REGIONS, regionName, setRegion } from '../../lib/region';
  import { getWatchProviders, providerLogoUrl, type WatchProviders } from '../../lib/tmdb';

  interface Props {
    id: number;
    tmdbType: 'movie' | 'tv';
  }

  let { id, tmdbType }: Props = $props();

  let selectedRegion = $state(getRegionOverride() ?? '');
  let loading = $state(true);
  let providers = $state<WatchProviders | null>(null);
  let fetchToken = 0;

  $effect(() => {
    const currentId = id;
    const currentType = tmdbType;
    void selectedRegion;
    const token = ++fetchToken;
    loading = true;
    getWatchProviders(currentId, currentType)
      .then((res) => {
        if (token !== fetchToken) return;
        providers = res;
        loading = false;
      })
      .catch(() => {
        if (token !== fetchToken) return;
        providers = null;
        loading = false;
      });
  });

  function onRegionChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value;
    selectedRegion = val;
    setRegion(val || null);
  }

  const hasAny = $derived(
    Boolean(providers && (providers.stream.length > 0 || providers.rent.length > 0 || providers.buy.length > 0))
  );
</script>

{#if loading}
  <p class="providers-empty">Checking streaming availability…</p>
{:else}
  <div class="providers-section">
    <div class="region-select-wrap">
      <select
        class="region-select"
        aria-label="Streaming availability region"
        value={selectedRegion}
        onchange={onRegionChange}
      >
        <option value="">Auto-detect region</option>
        {#each REGIONS as r (r.code)}
          <option value={r.code}>{r.name}</option>
        {/each}
      </select>
    </div>

    {#if !hasAny || !providers}
      <p class="providers-empty">
        No streaming availability found for this region — availability data comes from JustWatch via TMDB and isn’t always complete.
      </p>
    {:else}
      <div class="providers-block">
        {#if providers.fallbackFrom}
          <p class="providers-note providers-fallback">
            Nothing listed for {regionName(providers.fallbackFrom)} — showing {regionName(providers.region)} availability instead.
          </p>
        {/if}

        {#each [['Stream', providers.stream], ['Rent', providers.rent], ['Buy', providers.buy]] as const as [label, list] (label)}
          {#if list.length > 0}
            <div class="providers-row">
              <span class="providers-label">{label}</span>
              <div class="providers-logos">
                {#each list.slice(0, 6) as p (p.name)}
                  {const logo = $derived(providerLogoUrl(p.logoPath))}
                  {#if logo}
                    <img src={logo} alt={p.name} title={p.name} class="provider-logo" loading="lazy" />
                  {:else}
                    <span class="provider-logo-fallback" title={p.name}>{p.name.slice(0, 1)}</span>
                  {/if}
                {/each}
              </div>
            </div>
          {/if}
        {/each}

        {#if providers.link}
          <a class="providers-link" href={providers.link} target="_blank" rel="noopener">
            Full availability on JustWatch ({providers.region}) ↗
          </a>
        {:else}
          <p class="providers-note">
            Region: {providers.region}. Availability via JustWatch/TMDB, not guaranteed current.
          </p>
        {/if}
      </div>
    {/if}
  </div>
{/if}
