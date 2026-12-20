/**
 * CadenceLock — UI Controller, High-Res Keystroke Capture & Canvas Visualizer
 * Pure Vanilla ES6+ Module | Zero external dependencies
 */

import {
  DEFAULT_PASSPHRASE,
  DEFAULT_THRESHOLD,
  MAX_THRESHOLD,
  MIN_THRESHOLD,
  REQUIRED_ENROLLMENT_SAMPLES,
  buildProfile,
  clamp,
  createSampleRecorder,
  finalizeSample,
  mean,
  parseProfileJSON,
  recordKeyDown,
  recordKeyUp,
  recordSecurityBlock,
  reevaluateVerdict,
  resetRecorder,
  round,
  scoreSample,
  serializeProfile,
  syncInputValue,
  validateProfile,
} from './engine.js';

const STORAGE_KEY = 'sw2026:cadencelock:v1';
const MAX_HISTORY_ITEMS = 40;

const state = {
  passphrase: DEFAULT_PASSPHRASE,
  mode: 'enroll', // 'enroll' | 'verify'
  threshold: DEFAULT_THRESHOLD,
  enrollmentSamples: [],
  profile: null,
  history: [],
  activeAttempt: null,
  chartMode: 'both', // 'both' | 'dwell' | 'flight'
  recorder: createSampleRecorder(),
  alertTimer: null,
  flashTimer: null,
  hitBoxes: [],
};

// DOM References
const el = {
  modeBadge: document.getElementById('mode-badge'),
  storageBadge: document.getElementById('storage-badge'),
  securityAlert: document.getElementById('security-alert'),
  securityAlertText: document.getElementById('security-alert-text'),
  securityAlertDismiss: document.getElementById('security-alert-dismiss'),

  diagPaste: document.getElementById('diag-paste'),
  diagDrop: document.getElementById('diag-drop'),
  diagRepeat: document.getElementById('diag-repeat'),
  diagBackspace: document.getElementById('diag-backspace'),
  diagDesync: document.getElementById('diag-desync'),
  chipPaste: document.getElementById('chip-paste'),
  chipDrop: document.getElementById('chip-drop'),
  chipRepeat: document.getElementById('chip-repeat'),
  chipBackspace: document.getElementById('chip-backspace'),
  chipDesync: document.getElementById('chip-desync'),

  btnSwitchMode: document.getElementById('btn-switch-mode'),
  steps: [
    document.getElementById('step-1'),
    document.getElementById('step-2'),
    document.getElementById('step-3'),
    document.getElementById('step-4'),
  ],

  passphraseInput: document.getElementById('passphrase-input'),
  btnApplyPassphrase: document.getElementById('btn-apply-passphrase'),
  presetBtns: Array.from(document.querySelectorAll('[data-passphrase]')),

  guideModeLabel: document.getElementById('guide-mode-label'),
  guideLenLabel: document.getElementById('guide-len-label'),
  passphraseGuide: document.getElementById('passphrase-guide'),
  timingInput: document.getElementById('timing-input'),

  liveSync: document.getElementById('live-sync'),
  liveDwell: document.getElementById('live-dwell'),
  liveFlight: document.getElementById('live-flight'),
  liveElapsed: document.getElementById('live-elapsed'),
  rhythmWavePath: document.getElementById('rhythm-wave-path'),
  rhythmWaveEcho: document.getElementById('rhythm-wave-echo'),
  waveState: document.getElementById('wave-state'),

  btnSubmit: document.getElementById('btn-submit'),
  btnClearSample: document.getElementById('btn-clear-sample'),
  captureHint: document.getElementById('capture-hint'),
  enrollmentSamplesWrap: document.getElementById('enrollment-samples-wrap'),

  verdictCard: document.getElementById('verdict-card'),
  verdictBadge: document.getElementById('verdict-badge'),
  verdictScore: document.getElementById('verdict-score'),
  verdictReason: document.getElementById('verdict-reason'),
  subDwellVal: document.getElementById('sub-dwell-val'),
  subDwellBar: document.getElementById('sub-dwell-bar'),
  subFlightVal: document.getElementById('sub-flight-val'),
  subFlightBar: document.getElementById('sub-flight-bar'),
  subRhythmVal: document.getElementById('sub-rhythm-val'),
  subRhythmBar: document.getElementById('sub-rhythm-bar'),
  badgeTextMatch: document.getElementById('badge-text-match'),
  badgeLenMatch: document.getElementById('badge-len-match'),
  badgeDuration: document.getElementById('badge-duration'),

  thresholdSlider: document.getElementById('threshold-slider'),
  thresholdDisplay: document.getElementById('threshold-display'),
  thresholdPresets: Array.from(document.querySelectorAll('[data-threshold]')),

  btnExportProfile: document.getElementById('btn-export-profile'),
  btnImportProfile: document.getElementById('btn-import-profile'),
  btnResetProfile: document.getElementById('btn-reset-profile'),
  importFileInput: document.getElementById('import-file-input'),

  chartTabs: Array.from(document.querySelectorAll('[data-chart-mode]')),
  chartWrap: document.getElementById('chart-wrap'),
  canvas: document.getElementById('rhythm-canvas'),
  tooltip: document.getElementById('chart-tooltip'),

  statTotalDur: document.getElementById('stat-total-dur'),
  statAvgDwell: document.getElementById('stat-avg-dwell'),
  statAvgFlight: document.getElementById('stat-avg-flight'),
  statConsistency: document.getElementById('stat-consistency'),

  btnClearHistory: document.getElementById('btn-clear-history'),
  historyTbody: document.getElementById('history-tbody'),
  detailSummary: document.getElementById('detail-summary'),
  detailTbody: document.getElementById('detail-tbody'),
};

/* ---------- Utilities ---------- */

function formatChar(ch) {
  if (ch === ' ') return '␣';
  if (ch === '') return '∅';
  return ch;
}

function formatTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '—';
  }
}

function renderRhythmWave() {
  const events = state.recorder.events.slice(-24);
  if (!el.rhythmWavePath) return;
  if (events.length === 0) {
    el.rhythmWavePath.setAttribute('d', 'M0 94 C120 94 130 72 250 88 S380 116 500 91 S640 68 750 90 S890 110 1000 82');
    el.rhythmWaveEcho?.setAttribute('d', 'M0 104 C120 104 130 88 250 99 S380 125 500 104 S640 83 750 102 S890 119 1000 96');
    if (el.waveState) el.waveState.textContent = 'LISTENING';
    return;
  }

  const buildPath = (values) => {
    const points = values.map((value, index) => ({
      x: 20 + (values.length === 1 ? 480 : index * 960 / (values.length - 1)),
      y: 138 - clamp(value, 0, 360) / 360 * 104,
    }));
    let path = `M 0 90 L ${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length; i += 1) {
      const previous = points[i - 1];
      const current = points[i];
      const span = (current.x - previous.x) * 0.42;
      path += ` C ${previous.x + span} ${previous.y}, ${current.x - span} ${current.y}, ${current.x} ${current.y}`;
    }
    return `${path} L 1000 90`;
  };

  const dwell = events.map((event) => event.dwell ?? state.recorder.lastDwell ?? 70);
  const flight = events.map((event, index) => {
    if (index === 0) return 70;
    return Math.max(0, event.downTime - events[index - 1].downTime);
  });
  el.rhythmWavePath.setAttribute('d', buildPath(dwell));
  el.rhythmWaveEcho?.setAttribute('d', buildPath(flight));
  if (el.waveState) el.waveState.textContent = `HEARD ${typedLenLabel(state.recorder.events.length)}`;
}

function typedLenLabel(count) {
  return String(count).padStart(2, '0');
}

function getColors() {
  const cs = getComputedStyle(document.documentElement);
  return {
    textPrimary: cs.getPropertyValue('--text-primary').trim() || '#eef2f7',
    textSecondary: cs.getPropertyValue('--text-secondary').trim() || '#a2b0c7',
    textMuted: cs.getPropertyValue('--text-muted').trim() || '#6e7f9b',
    borderSubtle: cs.getPropertyValue('--border-subtle').trim() || '#20293a',
    accentCyan: cs.getPropertyValue('--accent-cyan').trim() || '#22d3ee',
    accentViolet: cs.getPropertyValue('--accent-violet').trim() || '#a78bfa',
    ok: cs.getPropertyValue('--status-ok').trim() || '#34d399',
    warn: cs.getPropertyValue('--status-warn').trim() || '#fbbf24',
    err: cs.getPropertyValue('--status-err').trim() || '#f87171',
    bgInput: cs.getPropertyValue('--bg-input').trim() || '#0e131d',
  };
}

function showAlert(message, tone = 'warn', autoHideMs = 4500) {
  el.securityAlert.className = 'cl-alert';
  if (tone === 'err') el.securityAlert.classList.add('cl-alert--err');
  if (tone === 'ok') el.securityAlert.classList.add('cl-alert--ok');
  el.securityAlertText.textContent = message;
  el.securityAlert.hidden = false;

  if (state.alertTimer) {
    clearTimeout(state.alertTimer);
    state.alertTimer = null;
  }
  if (autoHideMs > 0) {
    state.alertTimer = setTimeout(() => {
      el.securityAlert.hidden = true;
    }, autoHideMs);
  }
}

function flashInputError() {
  el.timingInput.classList.add('is-warn-flash');
  if (state.flashTimer) clearTimeout(state.flashTimer);
  state.flashTimer = setTimeout(() => {
    el.timingInput.classList.remove('is-warn-flash');
  }, 360);
}

/* ---------- Persistence ---------- */

function saveToStorage() {
  try {
    const payload = {
      passphrase: state.passphrase,
      threshold: state.threshold,
      chartMode: state.chartMode,
      profile: state.profile,
      enrollmentSamples: state.enrollmentSamples,
      history: state.history.slice(0, MAX_HISTORY_ITEMS),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    renderStorageBadge();
  } catch {
    showAlert('Unable to persist profile to localStorage (storage may be full or disabled).', 'warn');
  }
}

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return;

    if (typeof data.passphrase === 'string' && data.passphrase.trim().length > 0) {
      state.passphrase = data.passphrase;
    }
    if (typeof data.threshold === 'number' && Number.isFinite(data.threshold)) {
      state.threshold = clamp(Math.round(data.threshold), MIN_THRESHOLD, MAX_THRESHOLD);
    }
    if (data.chartMode === 'both' || data.chartMode === 'dwell' || data.chartMode === 'flight') {
      state.chartMode = data.chartMode;
    }
    if (Array.isArray(data.enrollmentSamples)) {
      state.enrollmentSamples = data.enrollmentSamples.filter(
        (s) => s && s.text === state.passphrase && Array.isArray(s.dwell) && Array.isArray(s.flight)
      );
    }
    if (data.profile) {
      const check = validateProfile(data.profile);
      if (check.valid) {
        state.profile = check.profile;
        state.passphrase = check.profile.passphrase;
        state.mode = 'verify';
      }
    }
    if (Array.isArray(data.history)) {
      state.history = data.history.slice(0, MAX_HISTORY_ITEMS);
      if (state.history.length > 0) {
        state.activeAttempt = reevaluateVerdict(state.history[0], state.threshold);
      }
    }
  } catch {
    // Ignore malformed saved state
  }
}

/* ---------- Rendering ---------- */

function renderStorageBadge() {
  if (state.profile) {
    el.storageBadge.className = 'sw-badge sw-badge--ok';
    el.storageBadge.textContent = 'RHYTHM SAVED';
  } else if (state.enrollmentSamples.length > 0) {
    el.storageBadge.className = 'sw-badge sw-badge--warn';
    el.storageBadge.textContent = 'DRAFT SAVED';
  } else {
    el.storageBadge.className = 'sw-badge';
    el.storageBadge.textContent = 'NO PROFILE SAVED';
  }
}

function renderDiagnostics() {
  const d = state.recorder.diagnostics;
  el.diagPaste.textContent = String(d.pastesBlocked);
  el.diagDrop.textContent = String(d.dropsBlocked);
  el.diagRepeat.textContent = String(d.repeatsIgnored);
  el.diagBackspace.textContent = String(d.backspacesHandled);
  el.diagDesync.textContent = String(d.desyncResets);

  el.chipPaste.classList.toggle('is-triggered', d.pastesBlocked > 0);
  el.chipDrop.classList.toggle('is-triggered', d.dropsBlocked > 0);
  el.chipRepeat.classList.toggle('is-triggered', d.repeatsIgnored > 0);
  el.chipBackspace.classList.toggle('is-triggered', d.backspacesHandled > 0);
  el.chipDesync.classList.toggle('is-triggered', d.desyncResets > 0);
}

function renderLiveReadouts() {
  const typedLen = state.recorder.text.length;
  const evLen = state.recorder.events.length;
  el.liveSync.textContent = `${evLen} / ${typedLen}`;
  el.liveDwell.textContent = state.recorder.lastDwell !== null ? `${round(state.recorder.lastDwell, 1)} ms` : '—';
  el.liveFlight.textContent = state.recorder.lastFlight !== null ? `${round(state.recorder.lastFlight, 1)} ms` : '—';
  renderRhythmWave();

  if (evLen >= 1 && state.recorder.lastDownTime !== null) {
    const start = state.recorder.events[0].downTime;
    const end =
      state.recorder.lastUpTime !== null && state.recorder.lastUpTime >= state.recorder.lastDownTime
        ? state.recorder.lastUpTime
        : state.recorder.lastDownTime;
    el.liveElapsed.textContent = `${Math.round(Math.max(0, end - start))} ms`;
  } else {
    el.liveElapsed.textContent = '0 ms';
  }
}

function renderPassphraseGuide() {
  const target = state.passphrase;
  const typed = state.recorder.text;
  el.guideLenLabel.textContent = `${typed.length} / ${target.length} chars`;

  const frag = document.createDocumentFragment();
  for (let i = 0; i < target.length; i += 1) {
    const span = document.createElement('span');
    span.className = 'cl-ch';
    if (target[i] === ' ') span.classList.add('cl-ch--space');
    span.textContent = formatChar(target[i]);
    if (i < typed.length) {
      span.classList.add(typed[i] === target[i] ? 'is-ok' : 'is-err');
    } else if (i === typed.length) {
      span.classList.add('is-next');
    }
    frag.appendChild(span);
  }
  // Extra characters beyond target
  if (typed.length > target.length) {
    for (let i = target.length; i < typed.length; i += 1) {
      const span = document.createElement('span');
      span.className = 'cl-ch is-err';
      span.textContent = formatChar(typed[i]);
      frag.appendChild(span);
    }
  }
  el.passphraseGuide.replaceChildren(frag);
}

function renderWorkflowUI() {
  const enrolledCount = state.enrollmentSamples.length;
  const isVerify = state.mode === 'verify' && Boolean(state.profile);

  el.passphraseInput.value = state.passphrase;
  el.passphraseInput.disabled = isVerify || enrolledCount > 0;
  el.btnApplyPassphrase.disabled = isVerify || enrolledCount > 0;
  for (const btn of el.presetBtns) {
    btn.disabled = isVerify || enrolledCount > 0;
  }

  el.btnSwitchMode.disabled = !state.profile;
  el.btnSwitchMode.textContent = isVerify ? 'Re-Enroll (New)' : 'Back to Verify';
  el.btnExportProfile.disabled = !state.profile;
  el.btnClearHistory.disabled = state.history.length === 0;

  // Stepper states
  el.steps.forEach((step, idx) => {
    step.classList.remove('is-active', 'is-done');
    if (isVerify) {
      if (idx < 3) step.classList.add('is-done');
      else step.classList.add('is-active');
    } else {
      if (idx < enrolledCount) step.classList.add('is-done');
      else if (idx === enrolledCount) step.classList.add('is-active');
    }
  });

  if (isVerify) {
    const label = state.activeAttempt ? state.activeAttempt.verdict : 'READY';
    el.modeBadge.className =
      label === 'GRANTED'
        ? 'sw-badge sw-badge--ok'
        : label === 'DENIED'
          ? 'sw-badge sw-badge--err'
          : 'sw-badge sw-badge--cyan';
    el.modeBadge.textContent = label === 'GRANTED' ? 'RHYTHM RECOGNISED' : label === 'DENIED' ? 'TRY AGAIN' : 'READY TO VERIFY';
    el.guideModeLabel.textContent = 'Type your passphrase to verify';
    el.btnSubmit.textContent = 'Verify Attempt';
    el.captureHint.innerHTML =
      'Type the phrase as you normally would, then record your attempt.';
  } else {
    const nextIdx = Math.min(enrolledCount + 1, REQUIRED_ENROLLMENT_SAMPLES);
    el.modeBadge.className = 'sw-badge sw-badge--cyan';
    el.modeBadge.textContent = `SAMPLE ${nextIdx} OF ${REQUIRED_ENROLLMENT_SAMPLES}`;
    el.guideModeLabel.textContent = `Type Sample ${nextIdx} of ${REQUIRED_ENROLLMENT_SAMPLES}`;
    el.btnSubmit.textContent = `Record Sample ${nextIdx}/${REQUIRED_ENROLLMENT_SAMPLES}`;
    el.captureHint.innerHTML =
      'Type naturally, then record each sample. Your keystrokes stay in this browser.';
  }

  // Enrollment samples summary list
  if (state.enrollmentSamples.length > 0 && !isVerify) {
    el.enrollmentSamplesWrap.hidden = false;
    const frag = document.createDocumentFragment();
    state.enrollmentSamples.forEach((s, idx) => {
      const row = document.createElement('div');
      row.className = 'cl-sample-row';
      const left = document.createElement('div');
      left.className = 'cl-sample-row__left';
      const badge = document.createElement('span');
      badge.className = 'sw-badge sw-badge--ok';
      badge.textContent = `Sample ${idx + 1}/${REQUIRED_ENROLLMENT_SAMPLES}`;
      const meta = document.createElement('span');
      meta.className = 'cl-sample-row__meta';
      meta.textContent = `Total ${round(s.totalDuration, 0)} ms · Avg Dwell ${round(mean(s.dwell), 1)} ms · Avg Flight ${round(mean(s.flight), 1)} ms`;
      left.append(badge, meta);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'sw-btn sw-btn--sm';
      rm.textContent = 'Remove';
      rm.addEventListener('click', () => {
        state.enrollmentSamples.splice(idx, 1);
        saveToStorage();
        renderAll();
      });

      row.append(left, rm);
      frag.appendChild(row);
    });
    el.enrollmentSamplesWrap.replaceChildren(frag);
  } else {
    el.enrollmentSamplesWrap.hidden = true;
    el.enrollmentSamplesWrap.replaceChildren();
  }

  renderStorageBadge();
}

function renderThresholdControls() {
  el.thresholdSlider.value = String(state.threshold);
  el.thresholdDisplay.textContent = `${state.threshold}%`;
  for (const btn of el.thresholdPresets) {
    const val = Number(btn.dataset.threshold);
    btn.style.borderColor = val === state.threshold ? 'var(--accent-cyan-border)' : '';
    btn.style.color = val === state.threshold ? 'var(--accent-cyan)' : '';
  }
}

function renderVerdict() {
  el.verdictCard.classList.remove('is-granted', 'is-denied');

  if (!state.profile) {
    el.verdictBadge.textContent = state.enrollmentSamples.length ? 'RHYTHM TAKING SHAPE' : 'READY WHEN YOU ARE';
    el.verdictScore.textContent = '—';
    el.verdictReason.textContent = state.enrollmentSamples.length
      ? `One more natural sample to go.`
      : 'Complete three samples to teach CadenceLock your natural rhythm.';
    el.subDwellVal.textContent = '—';
    el.subFlightVal.textContent = '—';
    el.subRhythmVal.textContent = '—';
    el.subDwellBar.style.width = '0%';
    el.subFlightBar.style.width = '0%';
    el.subRhythmBar.style.width = '0%';
    el.badgeTextMatch.className = 'sw-badge';
    el.badgeTextMatch.textContent = 'TEXT: —';
    el.badgeLenMatch.className = 'sw-badge';
    el.badgeLenMatch.textContent = 'LENGTH: —';
    el.badgeDuration.className = 'sw-badge';
    el.badgeDuration.textContent = 'DURATION: —';
    return;
  }

  if (!state.activeAttempt) {
    el.verdictBadge.textContent = 'READY TO VERIFY';
    el.verdictScore.textContent = '—';
    el.verdictReason.textContent = 'Your rhythm is ready. Type the phrase naturally to see how closely it matches.';
    el.subDwellVal.textContent = '—';
    el.subFlightVal.textContent = '—';
    el.subRhythmVal.textContent = '—';
    el.subDwellBar.style.width = '0%';
    el.subFlightBar.style.width = '0%';
    el.subRhythmBar.style.width = '0%';
    el.badgeTextMatch.className = 'sw-badge sw-badge--cyan';
    el.badgeTextMatch.textContent = `THRESHOLD: ${state.threshold}%`;
    el.badgeLenMatch.className = 'sw-badge';
    el.badgeLenMatch.textContent = `EXPECTED: ${state.profile.length} CHARS`;
    el.badgeDuration.className = 'sw-badge';
    el.badgeDuration.textContent = `TARGET: ${round(state.profile.totalDuration.mean, 0)} ms`;
    return;
  }

  const r = state.activeAttempt;
  el.verdictCard.classList.add(r.verdict === 'GRANTED' ? 'is-granted' : 'is-denied');
  el.verdictBadge.textContent = r.verdict === 'GRANTED' ? 'ACCESS GRANTED' : 'ACCESS DENIED';
  el.verdictScore.textContent = `${r.score.toFixed(1)}%`;
  el.verdictReason.textContent = r.reason;

  el.subDwellVal.textContent = `${r.dwellScore.toFixed(1)}%`;
  el.subDwellBar.style.width = `${clamp(r.dwellScore, 0, 100)}%`;
  el.subFlightVal.textContent = `${r.flightScore.toFixed(1)}%`;
  el.subFlightBar.style.width = `${clamp(r.flightScore, 0, 100)}%`;
  el.subRhythmVal.textContent = `${r.rhythmScore.toFixed(1)}%`;
  el.subRhythmBar.style.width = `${clamp(r.rhythmScore, 0, 100)}%`;

  el.badgeTextMatch.className = r.textMatch ? 'sw-badge sw-badge--ok' : 'sw-badge sw-badge--err';
  el.badgeTextMatch.textContent = r.textMatch ? 'TEXT: MATCH' : 'TEXT: MISMATCH';

  el.badgeLenMatch.className = r.lengthMatch ? 'sw-badge sw-badge--ok' : 'sw-badge sw-badge--err';
  el.badgeLenMatch.textContent = r.lengthMatch ? 'LENGTH: MATCH' : 'LENGTH: MISMATCH';

  el.badgeDuration.className = 'sw-badge';
  el.badgeDuration.textContent = `DUR: ${Math.round(r.totalDurationMs)} / ${Math.round(r.enrolledDurationMs)} ms`;
}

function renderProfileSummary() {
  if (!state.profile) {
    el.statTotalDur.textContent = '—';
    el.statAvgDwell.textContent = '—';
    el.statAvgFlight.textContent = '—';
    el.statConsistency.textContent = '—';
    return;
  }
  const p = state.profile;
  el.statTotalDur.textContent = `${Math.round(p.totalDuration.mean)} ± ${Math.round(p.totalDuration.std)} ms`;
  el.statAvgDwell.textContent = `${round(mean(p.dwell.mean), 1)} ms`;
  el.statAvgFlight.textContent = `${round(mean(p.flight.mean), 1)} ms`;
  el.statConsistency.textContent = `${round(p.consistency, 1)}%`;
}

function renderHistory() {
  if (state.history.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.className = 'cl-empty';
    td.textContent = 'No verification attempts yet.';
    tr.appendChild(td);
    el.historyTbody.replaceChildren(tr);
    return;
  }

  const frag = document.createDocumentFragment();
  state.history.forEach((item, idx) => {
    const tr = document.createElement('tr');
    tr.className = 'is-clickable';
    if (state.activeAttempt && state.activeAttempt.evaluatedAt === item.evaluatedAt) {
      tr.classList.add('is-selected');
    }

    const cells = [
      formatTime(item.evaluatedAt),
      null,
      `${item.score.toFixed(1)}%`,
      `${item.threshold.toFixed(0)}%`,
      `${item.dwellScore.toFixed(0)}%`,
      `${item.flightScore.toFixed(0)}%`,
      `${item.rhythmScore.toFixed(0)}%`,
      item.textMatch ? 'MATCH' : 'MISS',
      `${Math.round(item.totalDurationMs)} ms`,
    ];

    cells.forEach((val, colIdx) => {
      const td = document.createElement('td');
      if (colIdx === 1) {
        const b = document.createElement('span');
        b.className = item.verdict === 'GRANTED' ? 'sw-badge sw-badge--ok' : 'sw-badge sw-badge--err';
        b.textContent = item.verdict;
        td.appendChild(b);
      } else {
        td.textContent = val;
        if (colIdx === 7) {
          td.style.color = item.textMatch ? 'var(--status-ok)' : 'var(--status-err)';
        }
      }
      tr.appendChild(td);
    });

    tr.addEventListener('click', () => {
      state.activeAttempt = reevaluateVerdict(state.history[idx], state.threshold);
      renderVerdict();
      renderDetails();
      renderHistory();
      drawChart();
      renderWorkflowUI();
    });

    frag.appendChild(tr);
  });
  el.historyTbody.replaceChildren(frag);
}

function renderDetails() {
  if (!state.activeAttempt || !Array.isArray(state.activeAttempt.details) || state.activeAttempt.details.length === 0) {
    el.detailSummary.textContent = 'MAE: —';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.className = 'cl-empty';
    td.textContent = state.profile
      ? 'Submit a verification attempt to inspect per-key timing vectors.'
      : 'Enroll and verify a sample to inspect per-key timing vectors.';
    tr.appendChild(td);
    el.detailTbody.replaceChildren(tr);
    return;
  }

  const m = state.activeAttempt.metrics || {};
  el.detailSummary.textContent = `MAE: Dwell ${round(m.dwellMAE, 1)}ms · Flight ${round(m.flightMAE, 1)}ms`;

  const zColor = (z) => {
    if (z === null || z === undefined) return 'var(--text-muted)';
    if (z <= 1) return 'var(--status-ok)';
    if (z <= 2) return 'var(--status-warn)';
    return 'var(--status-err)';
  };

  const frag = document.createDocumentFragment();
  state.activeAttempt.details.forEach((d) => {
    const tr = document.createElement('tr');
    const f = d.flight;

    const values = [
      String(d.index + 1),
      formatChar(d.char),
      `${round(d.dwell.mean, 0)}±${round(d.dwell.std, 0)}`,
      d.dwell.candidate !== null ? `${round(d.dwell.candidate, 0)} ms` : '—',
      d.dwell.zScore !== null ? `${d.dwell.zScore.toFixed(2)}σ` : '—',
      f ? `${formatChar(d.char)}→${formatChar(state.profile.passphrase[d.index + 1] ?? '')}` : '—',
      f ? `${round(f.mean, 0)}±${round(f.std, 0)}` : '—',
      f && f.candidate !== null ? `${round(f.candidate, 0)} ms` : '—',
      f && f.zScore !== null ? `${f.zScore.toFixed(2)}σ` : '—',
    ];

    values.forEach((text, idx) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (idx === 1 && !d.charMatch) td.style.color = 'var(--status-err)';
      if (idx === 4) td.style.color = zColor(d.dwell.zScore);
      if (idx === 8 && f) td.style.color = zColor(f.zScore);
      tr.appendChild(td);
    });

    frag.appendChild(tr);
  });
  el.detailTbody.replaceChildren(frag);
}

/* ---------- DPR-Aware Canvas Match Visualizer ---------- */

function drawMetricSeries(ctx, region, config, colors) {
  const { x, y, w, h } = region;
  const { title, labels, means, stds, candidates, zScores, sims, metricName } = config;
  const padL = 44;
  const padR = 14;
  const padT = 22;
  const padB = 26;
  const plotX = x + padL;
  const plotY = y + padT;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);
  const count = means.length;

  ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = colors.textSecondary;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(title, x + 8, y + 4);

  if (count === 0) {
    ctx.fillStyle = colors.textMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No intervals available for this metric.', plotX + plotW / 2, plotY + plotH / 2);
    return [];
  }

  let maxVal = 120;
  for (let i = 0; i < count; i += 1) {
    const upper = means[i] + Math.max(stds[i], metricName === 'Dwell' ? 18 : 28);
    if (upper > maxVal) maxVal = upper;
    if (candidates && candidates[i] !== null && candidates[i] > maxVal) {
      maxVal = candidates[i];
    }
  }
  maxVal = Math.ceil((maxVal * 1.15) / 25) * 25;

  const yOf = (val) => plotY + plotH - clamp(val / maxVal, 0, 1) * plotH;
  const stepX = plotW / count;
  const xCenter = (i) => plotX + stepX * (i + 0.5);

  // Horizontal gridlines
  const gridSteps = 3;
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.borderSubtle;
  ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = colors.textMuted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let g = 0; g <= gridSteps; g += 1) {
    const val = (maxVal * g) / gridSteps;
    const gy = Math.round(yOf(val)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();
    ctx.fillText(`${Math.round(val)}`, plotX - 6, gy);
  }

  // Enrolled mean ± σ band (use minimum visible band equal to scoring floor for clarity)
  const floorBand = metricName === 'Dwell' ? 18 : 28;
  const bandUpper = means.map((m, i) => m + Math.max(stds[i], floorBand));
  const bandLower = means.map((m, i) => Math.max(0, m - Math.max(stds[i], floorBand)));

  ctx.beginPath();
  for (let i = 0; i < count; i += 1) {
    const px = i === 0 ? plotX : xCenter(i);
    const py = yOf(bandUpper[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineTo(plotX + plotW, yOf(bandUpper[count - 1]));
  ctx.lineTo(plotX + plotW, yOf(bandLower[count - 1]));
  for (let i = count - 1; i >= 0; i -= 1) {
    const px = i === 0 ? plotX : xCenter(i);
    ctx.lineTo(px, yOf(bandLower[i]));
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(167, 139, 250, 0.16)';
  ctx.fill();

  // Band edges
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < count; i += 1) {
    const px = xCenter(i);
    const py = yOf(bandUpper[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < count; i += 1) {
    const px = xCenter(i);
    const py = yOf(bandLower[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  // Candidate bars
  const hitBoxes = [];
  const barW = Math.max(6, Math.min(28, stepX * 0.56));
  for (let i = 0; i < count; i += 1) {
    const cx = xCenter(i);
    const cand = candidates ? candidates[i] : null;
    const z = zScores ? zScores[i] : null;
    const sim = sims ? sims[i] : null;

    if (cand !== null && cand !== undefined) {
      const by = yOf(cand);
      const bh = Math.max(2, plotY + plotH - by);
      let fill = colors.ok;
      if (z !== null && z > 2) fill = colors.err;
      else if (z !== null && z > 1) fill = colors.warn;

      ctx.fillStyle = fill;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      const r = Math.min(3, barW / 2, bh / 2);
      ctx.moveTo(cx - barW / 2, plotY + plotH);
      ctx.lineTo(cx - barW / 2, by + r);
      ctx.quadraticCurveTo(cx - barW / 2, by, cx - barW / 2 + r, by);
      ctx.lineTo(cx + barW / 2 - r, by);
      ctx.quadraticCurveTo(cx + barW / 2, by, cx + barW / 2, by + r);
      ctx.lineTo(cx + barW / 2, plotY + plotH);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // X-axis label
    ctx.fillStyle = colors.textSecondary;
    ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const shouldShowLabel = count <= 22 || i % 2 === 0;
    if (shouldShowLabel) {
      ctx.fillText(labels[i], cx, plotY + plotH + 6);
    }

    hitBoxes.push({
      x: plotX + stepX * i,
      y: plotY,
      w: stepX,
      h: plotH,
      metricName,
      label: labels[i],
      mean: means[i],
      std: stds[i],
      candidate: cand,
      zScore: z,
      similarity: sim,
    });
  }

  // Enrolled mean dashed polyline on top for clear readability
  ctx.save();
  ctx.strokeStyle = colors.accentViolet;
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  for (let i = 0; i < count; i += 1) {
    const px = xCenter(i);
    const py = yOf(means[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();

  // Mean dots
  ctx.fillStyle = colors.accentViolet;
  for (let i = 0; i < count; i += 1) {
    ctx.beginPath();
    ctx.arc(xCenter(i), yOf(means[i]), 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  return hitBoxes;
}

function drawChart() {
  const rect = el.chartWrap.getBoundingClientRect();
  const width = Math.max(200, Math.floor(rect.width));
  const height = Math.max(180, Math.floor(rect.height));
  const dpr = window.devicePixelRatio || 1;

  if (el.canvas.width !== Math.floor(width * dpr) || el.canvas.height !== Math.floor(height * dpr)) {
    el.canvas.width = Math.floor(width * dpr);
    el.canvas.height = Math.floor(height * dpr);
  }

  const ctx = el.canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const colors = getColors();

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = colors.bgInput;
  ctx.fillRect(0, 0, width, height);

  state.hitBoxes = [];

  if (!state.profile) {
    // Clean enrollment preview state
    ctx.strokeStyle = colors.borderSubtle;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(18, 18, width - 36, height - 36);
    ctx.setLineDash([]);

    ctx.fillStyle = colors.textSecondary;
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `Enrolling Profile (${state.enrollmentSamples.length}/${REQUIRED_ENROLLMENT_SAMPLES} samples captured)`,
      width / 2,
      height / 2 - 12
    );
    ctx.fillStyle = colors.textMuted;
    ctx.font = '500 11.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(
      'Mean ± σ rhythm band & candidate bars will render after enrollment completes.',
      width / 2,
      height / 2 + 12
    );
    return;
  }

  const p = state.profile;
  const details = state.activeAttempt?.details || [];

  const dwellConfig = {
    title: 'DWELL TIME — Key Hold Duration (ms)',
    metricName: 'Dwell',
    labels: Array.from(p.passphrase).map((c) => formatChar(c)),
    means: p.dwell.mean,
    stds: p.dwell.std,
    candidates: details.length ? details.map((d) => d.dwell.candidate) : null,
    zScores: details.length ? details.map((d) => d.dwell.zScore) : null,
    sims: details.length ? details.map((d) => d.dwell.similarity) : null,
  };

  const flightConfig = {
    title: 'FLIGHT TIME — Inter-Key Latency DD (ms)',
    metricName: 'Flight',
    labels: Array.from({ length: Math.max(0, p.passphrase.length - 1) }, (_, i) =>
      `${formatChar(p.passphrase[i])}→${formatChar(p.passphrase[i + 1])}`
    ),
    means: p.flight.mean,
    stds: p.flight.std,
    candidates: details.length ? details.slice(0, p.flight.mean.length).map((d) => d.flight?.candidate ?? null) : null,
    zScores: details.length ? details.slice(0, p.flight.mean.length).map((d) => d.flight?.zScore ?? null) : null,
    sims: details.length ? details.slice(0, p.flight.mean.length).map((d) => d.flight?.similarity ?? null) : null,
  };

  const pad = 8;
  if (state.chartMode === 'both') {
    const halfH = (height - pad * 3) / 2;
    state.hitBoxes.push(
      ...drawMetricSeries(ctx, { x: pad, y: pad, w: width - pad * 2, h: halfH }, dwellConfig, colors),
      ...drawMetricSeries(
        ctx,
        { x: pad, y: pad * 2 + halfH, w: width - pad * 2, h: halfH },
        flightConfig,
        colors
      )
    );
  } else if (state.chartMode === 'dwell') {
    state.hitBoxes.push(
      ...drawMetricSeries(ctx, { x: pad, y: pad, w: width - pad * 2, h: height - pad * 2 }, dwellConfig, colors)
    );
  } else {
    state.hitBoxes.push(
      ...drawMetricSeries(ctx, { x: pad, y: pad, w: width - pad * 2, h: height - pad * 2 }, flightConfig, colors)
    );
  }
}

function renderAll() {
  renderDiagnostics();
  renderLiveReadouts();
  renderPassphraseGuide();
  renderWorkflowUI();
  renderThresholdControls();
  renderVerdict();
  renderProfileSummary();
  renderHistory();
  renderDetails();
  drawChart();
}

/* ---------- Actions ---------- */

function clearActiveBuffer(keepAlert = false) {
  resetRecorder(state.recorder, true);
  el.timingInput.value = '';
  if (!keepAlert) {
    el.securityAlert.hidden = true;
  }
  renderPassphraseGuide();
  renderLiveReadouts();
  renderDiagnostics();
}

function submitCurrentSample() {
  const sample = finalizeSample(state.recorder, performance.now());

  if (state.mode === 'enroll' || !state.profile) {
    if (sample.text.length === 0) {
      showAlert('Cannot record an empty sample. Type the target passphrase first.', 'warn');
      flashInputError();
      return;
    }
    if (sample.text !== state.passphrase) {
      showAlert(
        `Enrollment sample mismatch: typed "${sample.text}" instead of "${state.passphrase}". Sample discarded.`,
        'err'
      );
      flashInputError();
      clearActiveBuffer(true);
      el.timingInput.focus();
      return;
    }

    state.enrollmentSamples.push(sample);
    clearActiveBuffer(true);

    if (state.enrollmentSamples.length >= REQUIRED_ENROLLMENT_SAMPLES) {
      try {
        state.profile = buildProfile(state.passphrase, state.enrollmentSamples);
        state.mode = 'verify';
        state.activeAttempt = null;
        showAlert(
          `Enrollment complete (${state.profile.sampleCount}/${REQUIRED_ENROLLMENT_SAMPLES} samples). Profile saved — ready for verification.`,
          'ok',
          5000
        );
      } catch (err) {
        showAlert(`Failed to build profile: ${err.message}`, 'err');
      }
    } else {
      const rem = REQUIRED_ENROLLMENT_SAMPLES - state.enrollmentSamples.length;
      showAlert(
        `Recorded sample ${state.enrollmentSamples.length}/${REQUIRED_ENROLLMENT_SAMPLES} (${Math.round(sample.totalDuration)} ms). ${rem} more needed.`,
        'ok',
        2600
      );
    }

    saveToStorage();
    renderAll();
    el.timingInput.focus();
    return;
  }

  // Verification mode
  if (sample.text.length === 0) {
    showAlert('Type the passphrase before verifying.', 'warn');
    flashInputError();
    return;
  }

  const result = scoreSample(state.profile, sample, state.threshold);
  state.activeAttempt = result;
  state.history.unshift(result);
  if (state.history.length > MAX_HISTORY_ITEMS) {
    state.history.length = MAX_HISTORY_ITEMS;
  }

  clearActiveBuffer(true);
  saveToStorage();
  renderAll();
  el.timingInput.focus();
}

function applyPassphraseChange(nextRaw) {
  const next = typeof nextRaw === 'string' ? nextRaw.trim() : '';
  if (next.length < 4) {
    showAlert('Passphrase must be at least 4 characters long.', 'warn');
    return;
  }
  state.passphrase = next;
  state.enrollmentSamples = [];
  clearActiveBuffer(true);
  saveToStorage();
  renderAll();
  el.timingInput.focus();
}

function exportProfile() {
  if (!state.profile) return;
  try {
    const json = serializeProfile(state.profile);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cadencelock-profile-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showAlert('Exported enrolled rhythm profile as JSON.', 'ok', 3000);
  } catch (err) {
    showAlert(`Export failed: ${err.message}`, 'err');
  }
}

function importProfileFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseProfileJSON(String(reader.result || ''));
    if (!parsed.valid) {
      showAlert(`Invalid profile JSON: ${parsed.errors[0]}`, 'err', 6000);
      return;
    }
    state.profile = parsed.profile;
    state.passphrase = parsed.profile.passphrase;
    state.enrollmentSamples = [];
    state.activeAttempt = null;
    state.mode = 'verify';
    clearActiveBuffer(true);
    saveToStorage();
    renderAll();
    showAlert(
      `Imported profile for "${state.profile.passphrase}" (${state.profile.sampleCount} enrolled samples).`,
      'ok',
      4500
    );
  };
  reader.onerror = () => {
    showAlert('Could not read the selected JSON file.', 'err');
  };
  reader.readAsText(file);
}

function resetAll() {
  state.profile = null;
  state.enrollmentSamples = [];
  state.history = [];
  state.activeAttempt = null;
  state.mode = 'enroll';
  resetRecorder(state.recorder, false);
  el.timingInput.value = '';
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  showAlert('Profile, enrollment samples, and history cleared.', 'warn', 3500);
  renderAll();
  el.timingInput.focus();
}

/* ---------- Event Wiring ---------- */

function bindEvents() {
  // Security alert dismiss
  el.securityAlertDismiss.addEventListener('click', () => {
    el.securityAlert.hidden = true;
  });

  // High-resolution keydown capture
  el.timingInput.addEventListener('keydown', (evt) => {
    const result = recordKeyDown(state.recorder, {
      key: evt.key,
      code: evt.code,
      time: performance.now(),
      repeat: evt.repeat,
      ctrlKey: evt.ctrlKey,
      metaKey: evt.metaKey,
      altKey: evt.altKey,
      selectionStart: el.timingInput.selectionStart,
      selectionEnd: el.timingInput.selectionEnd,
      currentValue: el.timingInput.value,
    });

    if (evt.key === 'Enter' && !evt.repeat) {
      evt.preventDefault();
      submitCurrentSample();
      return;
    }

    if (result.reason === 'repeat') {
      evt.preventDefault();
      showAlert('Key repeat blocked: hold-down auto-repeat events are rejected to protect timing fidelity.', 'warn', 3000);
      renderDiagnostics();
      return;
    }

    if (result.action === 'reset') {
      evt.preventDefault();
      el.timingInput.value = '';
      flashInputError();
      showAlert(
        'Mid-string or selection edit detected — timing buffer cleanly reset so keystroke arrays stay aligned.',
        'warn',
        4200
      );
      renderPassphraseGuide();
      renderLiveReadouts();
      renderDiagnostics();
      return;
    }

    renderDiagnostics();
    renderLiveReadouts();
  });

  // High-resolution keyup capture
  el.timingInput.addEventListener('keyup', (evt) => {
    recordKeyUp(state.recorder, {
      key: evt.key,
      code: evt.code,
      time: performance.now(),
      repeat: evt.repeat,
    });
    renderDiagnostics();
    renderLiveReadouts();
  });

  // Input reconciliation guard (catches IME, autofill, mobile backspace, context menu edits)
  el.timingInput.addEventListener('input', () => {
    const sync = syncInputValue(state.recorder, el.timingInput.value);
    if (sync.action === 'reset') {
      el.timingInput.value = '';
      flashInputError();
      showAlert(
        'Unexpected input mutation detected (autofill/IME/edit) — timing buffer reset to prevent desync.',
        'warn',
        4200
      );
    }
    renderPassphraseGuide();
    renderLiveReadouts();
    renderDiagnostics();
  });

  // Strict Paste protection
  el.timingInput.addEventListener('paste', (evt) => {
    evt.preventDefault();
    evt.stopPropagation();
    recordSecurityBlock(state.recorder, 'paste');
    flashInputError();
    showAlert('Paste blocked! CadenceLock requires live individual keystrokes for authentication.', 'err', 4000);
    renderDiagnostics();
  });

  // Strict Drag-and-Drop protection
  el.timingInput.addEventListener('drop', (evt) => {
    evt.preventDefault();
    evt.stopPropagation();
    recordSecurityBlock(state.recorder, 'drop');
    flashInputError();
    showAlert('Drop blocked! Dragging text into the timing field is forbidden.', 'err', 4000);
    renderDiagnostics();
  });

  el.timingInput.addEventListener('dragover', (evt) => {
    evt.preventDefault();
  });

  // Submit & Clear
  el.btnSubmit.addEventListener('click', submitCurrentSample);
  el.btnClearSample.addEventListener('click', () => {
    clearActiveBuffer(false);
    el.timingInput.focus();
  });

  // Switch between Verify and Re-Enroll
  el.btnSwitchMode.addEventListener('click', () => {
    if (state.mode === 'verify') {
      state.mode = 'enroll';
      state.enrollmentSamples = [];
      clearActiveBuffer(true);
    } else if (state.profile) {
      state.mode = 'verify';
      clearActiveBuffer(true);
    }
    renderAll();
    el.timingInput.focus();
  });

  // Passphrase configuration
  el.btnApplyPassphrase.addEventListener('click', () => {
    applyPassphraseChange(el.passphraseInput.value);
  });

  el.passphraseInput.addEventListener('keydown', (evt) => {
    if (evt.key === 'Enter') {
      evt.preventDefault();
      applyPassphraseChange(el.passphraseInput.value);
    }
  });

  for (const btn of el.presetBtns) {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      applyPassphraseChange(btn.dataset.passphrase);
    });
  }

  // Tolerance threshold slider — LIVE re-evaluation of latest attempt!
  const applyThreshold = (rawVal) => {
    state.threshold = clamp(Math.round(Number(rawVal)), MIN_THRESHOLD, MAX_THRESHOLD);
    if (state.activeAttempt) {
      state.activeAttempt = reevaluateVerdict(state.activeAttempt, state.threshold);
    }
    renderThresholdControls();
    renderVerdict();
    renderWorkflowUI();
    renderHistory();
    saveToStorage();
  };

  el.thresholdSlider.addEventListener('input', (evt) => applyThreshold(evt.target.value));
  for (const btn of el.thresholdPresets) {
    btn.addEventListener('click', () => applyThreshold(btn.dataset.threshold));
  }

  // Profile Export / Import / Reset
  el.btnExportProfile.addEventListener('click', exportProfile);
  el.btnImportProfile.addEventListener('click', () => el.importFileInput.click());
  el.importFileInput.addEventListener('change', (evt) => {
    const file = evt.target.files?.[0];
    importProfileFile(file);
    el.importFileInput.value = '';
  });
  el.btnResetProfile.addEventListener('click', resetAll);

  // Clear history
  el.btnClearHistory.addEventListener('click', () => {
    state.history = [];
    state.activeAttempt = null;
    saveToStorage();
    renderAll();
  });

  // Chart metric mode tabs
  for (const tab of el.chartTabs) {
    tab.addEventListener('click', () => {
      const mode = tab.dataset.chartMode;
      state.chartMode = mode;
      for (const t of el.chartTabs) {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      }
      saveToStorage();
      drawChart();
    });
  }

  // Sync initial tab visual state
  for (const t of el.chartTabs) {
    const active = t.dataset.chartMode === state.chartMode;
    t.classList.toggle('is-active', active);
    t.setAttribute('aria-selected', String(active));
  }

  // Interactive Canvas Tooltip
  el.canvas.addEventListener('pointermove', (evt) => {
    const rect = el.canvas.getBoundingClientRect();
    const mx = evt.clientX - rect.left;
    const my = evt.clientY - rect.top;

    const hit = state.hitBoxes.find((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h);
    if (!hit) {
      el.tooltip.hidden = true;
      return;
    }

    const lines = [
      `${hit.metricName}: "${hit.label}"`,
      `Enrolled: ${round(hit.mean, 1)} ± ${round(hit.std, 1)} ms`,
    ];
    if (hit.candidate !== null && hit.candidate !== undefined) {
      const delta = round(hit.candidate - hit.mean, 1);
      lines.push(`Candidate: ${round(hit.candidate, 1)} ms (${delta >= 0 ? '+' : ''}${delta})`);
      lines.push(`Z-Score: ${hit.zScore?.toFixed(2) ?? '0.00'}σ · Sim ${hit.similarity?.toFixed(1) ?? '0.0'}%`);
    } else {
      lines.push('Candidate: —');
    }

    el.tooltip.textContent = '';
    lines.forEach((line, idx) => {
      const div = document.createElement('div');
      div.textContent = line;
      if (idx === 0) div.style.color = 'var(--accent-cyan)';
      el.tooltip.appendChild(div);
    });

    el.tooltip.hidden = false;
    const tipW = el.tooltip.offsetWidth || 170;
    const tipH = el.tooltip.offsetHeight || 72;
    let left = mx + 12;
    let top = my - tipH / 2;
    if (left + tipW > rect.width - 8) left = mx - tipW - 12;
    if (top < 6) top = 6;
    if (top + tipH > rect.height - 6) top = rect.height - tipH - 6;
    el.tooltip.style.left = `${left}px`;
    el.tooltip.style.top = `${top}px`;
  });

  el.canvas.addEventListener('pointerleave', () => {
    el.tooltip.hidden = true;
  });

  // Responsive canvas redraw
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => drawChart());
    ro.observe(el.chartWrap);
  } else {
    window.addEventListener('resize', drawChart);
  }
}

function mountSuiteNav(activeId) {
  const mount = document.getElementById('sw-nav');
  if (!mount) return;
  const inSuite = /\/challenge-[1-5](\/|$)/.test(window.location.pathname || '');
  if (!inSuite) {
    document.documentElement.style.setProperty('--nav-height', '0px');
    mount.remove();
    return;
  }
  const items = [
    { id: 'home', label: 'Dashboard', href: '../index.html', pts: '' },
    { id: '5', label: 'GateCraft', href: '../challenge-5/index.html', pts: '400' },
    { id: '4', label: 'LogStream', href: '../challenge-4/index.html', pts: '200' },
    { id: '3', label: 'PortalTab', href: '../challenge-3/index.html', pts: '200' },
    { id: '1', label: 'CadenceLock', href: '../challenge-1/index.html', pts: '100' },
    { id: '2', label: 'PixelReplay', href: '../challenge-2/index.html', pts: '100' },
  ];
  const nav = document.createElement('nav');
  nav.className = 'sw-nav';
  nav.setAttribute('aria-label', 'Script Wars 2026 Navigation');
  const brand = document.createElement('a');
  brand.className = 'sw-nav__brand';
  brand.href = '../index.html';
  const mark = document.createElement('span');
  mark.className = 'sw-nav__mark';
  mark.textContent = 'SW';
  const brandText = document.createElement('span');
  brandText.textContent = 'Script Wars 2026';
  brand.append(mark, brandText);
  const links = document.createElement('div');
  links.className = 'sw-nav__links';
  for (const item of items) {
    const a = document.createElement('a');
    a.className = 'sw-nav__link' + (activeId === item.id ? ' is-active' : '');
    a.href = item.href;
    if (activeId === item.id) a.setAttribute('aria-current', 'page');
    const lbl = document.createElement('span');
    lbl.textContent = item.label;
    a.appendChild(lbl);
    if (item.pts) {
      const pts = document.createElement('span');
      pts.className = 'sw-nav__pts';
      pts.textContent = item.pts;
      a.appendChild(pts);
    }
    links.appendChild(a);
  }
  const meta = document.createElement('div');
  meta.className = 'sw-nav__meta';
  const dot = document.createElement('span');
  dot.className = 'sw-nav__dot';
  dot.setAttribute('aria-hidden', 'true');
  const txt = document.createElement('span');
  txt.textContent = '1000 PTS SUITE';
  meta.append(dot, txt);
  nav.append(brand, links, meta);
  mount.replaceWith(nav);
}

/* ---------- Bootstrap ---------- */
mountSuiteNav('1');
loadFromStorage();
bindEvents();
renderAll();
