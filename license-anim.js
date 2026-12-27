'use strict';
/**
 * license-anim.js — TATKAL PRO License Gate 3-Second Verification Sequence
 * Companion UI animation script loaded by license.html (CSP script-src 'self').
 */
(function initLicenseVerificationSequence() {
  const DURATION_MS = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 250 : 3000;

  function mountSequenceOverlay() {
    const card = document.querySelector('.card');
    if (!card || document.getElementById('licVerifyOverlay')) return;

    const style = document.createElement('style');
    style.textContent = `
      @keyframes licPulseRing {
        0%, 100% { transform: scale(1); opacity: 0.85; }
        50% { transform: scale(1.08); opacity: 1; }
      }
      @keyframes licBarFill {
        from { width: 0%; }
        to { width: 100%; }
      }
      #licVerifyOverlay {
        position: absolute;
        inset: 0;
        z-index: 40;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 24px;
        background: linear-gradient(165deg, rgba(6, 23, 61, 0.96) 0%, rgba(3, 9, 31, 0.98) 100%);
        backdrop-filter: blur(8px);
        transition: opacity 0.28s ease;
      }
      #licVerifyOverlay.is-done {
        opacity: 0;
        pointer-events: none;
      }
      .lic-seq-shield {
        width: 54px;
        height: 54px;
        border-radius: 16px;
        display: grid;
        place-items: center;
        background: linear-gradient(135deg, #2563eb, #06b6d4);
        box-shadow: 0 0 24px rgba(56, 189, 248, 0.45);
        animation: licPulseRing 1.2s ease-in-out infinite;
      }
      .lic-seq-title {
        font-size: 15px;
        font-weight: 800;
        letter-spacing: 0.04em;
        color: #f8fafc;
      }
      .lic-seq-step {
        font-size: 12px;
        color: #7dd3fc;
        min-height: 18px;
      }
      .lic-seq-track {
        width: 240px;
        height: 7px;
        border-radius: 999px;
        background: rgba(148, 163, 184, 0.25);
        overflow: hidden;
        border: 1px solid rgba(56, 189, 248, 0.35);
      }
      .lic-seq-fill {
        height: 100%;
        width: 0%;
        border-radius: 999px;
        background: linear-gradient(90deg, #38bdf8, #818cf8, #34d399);
        animation: licBarFill ${DURATION_MS}ms linear forwards;
      }
    `;
    document.head.appendChild(style);

    const overlay = document.createElement('div');
    overlay.id = 'licVerifyOverlay';
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML = `
      <div class="lic-seq-shield" aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
          <path d="M12 2L4 5.5V11.5C4 16.8 7.4 21.6 12 23C16.6 21.6 20 16.8 20 11.5V5.5L12 2Z" stroke="#ffffff" stroke-width="2" fill="rgba(255,255,255,0.16)"/>
          <path d="M9 12.2L11 14.2L15.5 9.7" stroke="#fde047" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="lic-seq-title">TATKAL PRO — Security Verification</div>
      <div class="lic-seq-step" id="licSeqStep">Verifying hardware binding…</div>
      <div class="lic-seq-track"><div class="lic-seq-fill"></div></div>
    `;
    card.appendChild(overlay);

    const stepEl = document.getElementById('licSeqStep');
    const t1 = window.setTimeout(() => {
      if (stepEl) stepEl.textContent = 'Checking encrypted safeStorage lease…';
    }, Math.round(DURATION_MS * 0.34));
    const t2 = window.setTimeout(() => {
      if (stepEl) stepEl.textContent = 'License Gate ready.';
    }, Math.round(DURATION_MS * 0.72));
    window.setTimeout(() => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      overlay.classList.add('is-done');
      window.setTimeout(() => {
        overlay.remove();
        document.getElementById('licKey')?.focus();
      }, 280);
    }, DURATION_MS);
  }

  function wireActivateCheckAnimation() {
    const btn = document.getElementById('btnActivate');
    if (!btn || btn.dataset.checkAnimWired === '1') return;
    btn.dataset.checkAnimWired = '1';
    btn.addEventListener('click', () => {
      const statusEl = document.getElementById('status');
      if (statusEl) {
        statusEl.textContent = 'Checking license & hardware binding…';
        statusEl.classList.remove('is-err');
      }
      btn.style.opacity = '0.82';
      window.setTimeout(() => {
        btn.style.opacity = '';
      }, 1500);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      mountSequenceOverlay();
      wireActivateCheckAnimation();
    });
  } else {
    mountSequenceOverlay();
    wireActivateCheckAnimation();
  }
})();
