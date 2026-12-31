<script lang="ts">
  import type { NormalizedComment } from '../../lib/series-comments';
  import { safeHttpsUrl } from '../../lib/url-safety';
  import CommentThread from './CommentThread.svelte';

  interface Props {
    comments: readonly NormalizedComment[];
    attributionUrl: string | null;
    kind: 'series' | 'film';
    heading?: string;
    depth?: number;
    defaultCollapsedSpoilers?: boolean;
  }

  let {
    comments,
    attributionUrl,
    kind,
    heading = '',
    depth = 0,
    defaultCollapsedSpoilers = true,
  }: Props = $props();

  let revealedIds = $state<Record<string, boolean>>({});

  const safeOutUrl = $derived(safeHttpsUrl(attributionUrl));
  const sourceLabel = $derived(kind === 'film' ? 'Films Graph' : 'Series Graph');

  function isHidden(comment: NormalizedComment): boolean {
    if (comment.deleted) return false;
    const mustHide = defaultCollapsedSpoilers ? comment.isSpoiler : false;
    return mustHide && !revealedIds[comment.id];
  }

  function reveal(id: string) {
    revealedIds = { ...revealedIds, [id]: true };
  }

  function formatDate(raw: string | null): string {
    if (!raw) return '';
    const d = new Date(raw);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
</script>

{#if comments.length > 0}
  <section class={['sg-comments', depth > 0 && 'sg-comments-nested']} aria-label={heading || `${sourceLabel} comments`}>
    {#if depth === 0 && heading}
      <div class="sg-comments-head">
        <h3>{heading}</h3>
        {#if safeOutUrl}
          <a
            class="sg-comments-report-link"
            href={safeOutUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Report or discuss on {sourceLabel} ↗
          </a>
        {/if}
      </div>
    {/if}

    <ol class="sg-comment-list">
      {#each comments as comment (comment.id)}
        <li class={['sg-comment-item', comment.deleted && 'sg-comment-deleted']}>
          <div class="sg-comment-meta">
            {#if comment.authorUrl && !comment.deleted}
              <a
                class="sg-comment-author"
                href={comment.authorUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {comment.authorName}
              </a>
            {:else}
              <span class="sg-comment-author">{comment.authorName}</span>
            {/if}

            {#if comment.reviewRating !== null && !comment.deleted}
              <span class="sg-comment-pill">{comment.reviewRating.toFixed(1)}/10</span>
            {/if}

            {#if !comment.deleted && comment.likes > 0}
              <span class="sg-comment-likes">{comment.likes.toLocaleString()} likes</span>
            {/if}

            {#if comment.createdAt}
              <time class="sg-comment-date" datetime={comment.createdAt}>{formatDate(comment.createdAt)}</time>
            {/if}
          </div>

          {#if comment.deleted}
            <p class="sg-comment-deleted-note">Comment removed on {sourceLabel}.</p>
          {:else if isHidden(comment)}
            <div class="sg-spoiler-gate">
              <p class="sg-spoiler-label">
                {comment.isSpoiler ? 'Spoiler protected — text is hidden until you reveal it.' : 'Comment collapsed.'}
              </p>
              <button
                type="button"
                class="btn btn-ghost sg-reveal-btn"
                aria-expanded="false"
                onclick={() => reveal(comment.id)}
              >
                Show comment
              </button>
            </div>
          {:else}
            <p class="sg-comment-body">
              {#each comment.tokens as tok, idx (`${comment.id}-${idx}`)}
                {#if tok.kind === 'mention'}
                  <span class="sg-comment-mention">{tok.label}</span>
                {:else}
                  {tok.value}
                {/if}
              {/each}
            </p>
          {/if}

          {#if !isHidden(comment) && depth < 3 && comment.replies.length > 0}
            <CommentThread
              comments={comment.replies}
              attributionUrl={null}
              {kind}
              depth={depth + 1}
              {defaultCollapsedSpoilers}
            />
          {/if}
        </li>
      {/each}
    </ol>
  </section>
{/if}
