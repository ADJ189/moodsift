<script lang="ts">
  import { appearanceState } from '../../state/appearance.svelte';

  const prefs = $derived(appearanceState.prefs);
</script>

<aside class="stg-preview" aria-label="Live appearance preview">
  <span class="stg-preview-label">Live preview (presentation only)</span>
  <div
    class="stg-preview-card"
    data-card-type={prefs.cardType}
    data-design-style={prefs.designStyle}
  >
    <div class="stg-preview-poster" aria-hidden="true">
      <span class="stg-preview-badge">88% match</span>
    </div>
    <div class="stg-preview-body">
      <strong>Night Archive</strong>
      <span class="stg-preview-meta">2024 · Thriller · {prefs.navLayout}</span>
      <p>Sample preview card reacting instantly without changing your saved ratings or rankings.</p>
    </div>
  </div>
  <dl class="stg-preview-summary">
    <div><dt>Palette</dt><dd>{prefs.palette}</dd></div>
    <div><dt>Style</dt><dd>{prefs.designStyle}</dd></div>
    <div><dt>Motion</dt><dd>{prefs.motion}</dd></div>
    <div><dt>Engine</dt><dd>{prefs.engineVersion}</dd></div>
  </dl>
</aside>
