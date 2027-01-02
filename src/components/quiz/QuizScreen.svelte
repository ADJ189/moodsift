<script lang="ts">
  import { onDestroy } from 'svelte';
  import { QUIZ_QUESTIONS } from '../../data/quiz-questions';
  import { prefersReducedMotion } from '../../lib/a11y';
  import { loadLastQuiz, saveLastQuiz } from '../../lib/quiz-storage';
  import type { QuizAnswers } from '../../lib/types';
  import { appState } from '../../state/app.svelte';

  const STAGE_LABELS = [
    'Starting point',
    'Getting your vibe',
    'Getting your vibe',
    'Narrowing it down',
    'Narrowing it down',
    'Almost there',
    'Last one',
  ];

  const EXIT_MS = 180;

  let step = $state(0);
  let direction = $state<'initial' | 'forward' | 'back'>('initial');
  let exiting = $state<'forward' | 'back' | null>(null);
  let confirmedValue = $state<string | null>(null);
  let answers = $state<QuizAnswers>({ ...appState.state.quizAnswers });
  let expandedSteps = $state<Record<string, boolean>>({});
  const lastQuiz = loadLastQuiz();

  let timer: number | null = null;
  let advanceTimer: number | null = null;

  const total = QUIZ_QUESTIONS.length;
  const question = $derived(QUIZ_QUESTIONS[step]!);
  const stageLabel = $derived(STAGE_LABELS[Math.min(step, STAGE_LABELS.length - 1)] ?? '');
  const rawOptions = $derived(
    question.filterOptions ? question.filterOptions(answers, question.options) : question.options
  );
  const isExpanded = $derived(Boolean(expandedSteps[question.id]));
  const visibleLimit = $derived(question.initialVisible ?? rawOptions.length);
  const hasMoreOptions = $derived(rawOptions.length > visibleLimit);
  const displayedOptions = $derived(
    hasMoreOptions && !isExpanded ? rawOptions.slice(0, visibleLimit) : rawOptions
  );
  const selectedValue = $derived((answers as Record<string, string | undefined>)[question.id]);

  function transition(nextStep: number, dir: 'forward' | 'back') {
    if (exiting !== null) return;
    confirmedValue = null;
    if (prefersReducedMotion()) {
      direction = dir;
      step = nextStep;
      return;
    }
    exiting = dir;
    timer = window.setTimeout(() => {
      timer = null;
      exiting = null;
      direction = dir;
      step = nextStep;
    }, EXIT_MS);
  }

  function selectOption(id: keyof QuizAnswers, value: string) {
    if (exiting !== null || advanceTimer !== null) return;
    answers = { ...answers, [id]: value };
    confirmedValue = value;
    const last = step >= total - 1;
    advanceTimer = window.setTimeout(
      () => {
        advanceTimer = null;
        if (last) {
          saveLastQuiz(answers);
          appState.setQuizAnswers(answers);
          appState.setScreen('rating');
        } else {
          transition(step + 1, 'forward');
        }
      },
      prefersReducedMotion() ? 0 : 160
    );
  }

  function goBack() {
    if (advanceTimer !== null) {
      window.clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    confirmedValue = null;
    if (step > 0) transition(step - 1, 'back');
  }

  function skipQuestion() {
    if (exiting !== null) return;
    if (advanceTimer !== null) {
      window.clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    confirmedValue = null;
    const nextAnswers: QuizAnswers = { ...answers };
    delete nextAnswers[question.id];
    answers = nextAnswers;
    if (step >= total - 1) {
      saveLastQuiz(answers);
      appState.setQuizAnswers(answers);
      appState.setScreen('rating');
    } else {
      transition(step + 1, 'forward');
    }
  }

  function applyLastQuiz() {
    if (!lastQuiz) return;
    answers = { ...lastQuiz };
    appState.setQuizAnswers(answers);
    appState.setScreen('rating');
  }

  onDestroy(() => {
    if (timer !== null) window.clearTimeout(timer);
    if (advanceTimer !== null) window.clearTimeout(advanceTimer);
  });
</script>

<div class="screen quiz">
  <div class="quiz-frame">
    <div class="quiz-header">
      <div
        class="quiz-dots"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={step + 1}
        aria-label="Quiz progress"
      >
        {#each QUIZ_QUESTIONS as q, i (q.id)}
          <span class={["quiz-dot", (i < step) && "done", (i === step) && "current"]}></span>
        {/each}
      </div>
      <span class="quiz-step-label">Question {step + 1} of {total} / {stageLabel}</span>
    </div>

    {#key step}
      <div
        class={["quiz-body", (direction === 'initial' && exiting === null) && "enter-initial", (direction === 'forward' && exiting === null) && "enter-forward", (direction === 'back' && exiting === null) && "enter-back", (exiting === 'forward') && "exit-forward", (exiting === 'back') && "exit-back"]}
      >
        <h2 class="quiz-question" tabindex="-1">{question.question}</h2>
        <p class="quiz-subtitle">{question.subtitle}</p>
        {#if step === 0 && lastQuiz}
          <button
            class="chip chip-btn quiz-last-chip"
            type="button"
            data-use-last-quiz
            onclick={applyLastQuiz}
          >
            Use last answers
          </button>
        {/if}
        <div class="quiz-options">
          {#each displayedOptions as opt, i (opt.value)}
            <button
              class={["quiz-option", (opt.value === selectedValue) && "selected", (opt.value === confirmedValue) && "confirm"]}
              type="button"
              aria-pressed={opt.value === selectedValue ? 'true' : 'false'}
              style={`--i: ${i}`}
              onclick={() => selectOption(question.id, opt.value)}
            >
              <span class="quiz-option-icon" aria-hidden="true">{opt.icon}</span>
              <span>{opt.label}</span>
            </button>
          {/each}
        </div>
        {#if hasMoreOptions}
          <button
            class="btn btn-ghost quiz-more-toggle"
            type="button"
            aria-expanded={isExpanded ? 'true' : 'false'}
            onclick={() => {
              expandedSteps = { ...expandedSteps, [question.id]: !isExpanded };
            }}
          >
            {isExpanded ? 'Show fewer' : `More options (${rawOptions.length - visibleLimit})`}
          </button>
        {/if}
      </div>
    {/key}

    <div class="quiz-footer-actions">
      {#if step > 0}
        <button class="btn btn-ghost quiz-back" type="button" onclick={goBack}>
          ← Back
        </button>
      {:else}
        <span></span>
      {/if}
      <button
        class="btn btn-ghost quiz-skip"
        type="button"
        data-quiz-skip
        onclick={skipQuestion}
      >
        Skip →
      </button>
    </div>
  </div>
</div>
