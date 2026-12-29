// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/stage/PaidSpendModal.tsx
// Explicit Paid-Spend Confirmation Gate dialog for Genie 4 Premium Cloud bursts.

import React, { useRef } from 'react';
import { useStudioModalFocus } from '../../modal-focus.js';

export interface PaidSpendModalProps {
  open: boolean;
  burstDurationSec: number;
  estGenieBurstCost: string;
  onCancel(): void;
  onConfirm(): void;
}

export const PaidSpendModal: React.FC<PaidSpendModalProps> = ({
  open,
  burstDurationSec,
  estGenieBurstCost,
  onCancel,
  onConfirm,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useStudioModalFocus({
    open,
    containerRef: cardRef,
    initialFocusRef: cancelBtnRef,
    onEscape: onCancel,
  });

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div
        ref={cardRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="genie-confirm-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="genie-confirm-modal-title" className="modal-title">
          Confirm Premium Cloud Burst (Genie 4)
        </h2>
        <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>
          Genie 4 bills at <strong>~$0.1008/sec</strong> on your Google AI Studio credits. This{' '}
          <strong>{burstDurationSec}s</strong> burst reserves up to{' '}
          <strong>~${estGenieBurstCost}</strong> (including the +8 frame flush tail) and cuts
          off automatically via Node WS Relay + SpendGuard.
        </p>
        <div className="modal-actions">
          <button ref={cancelBtnRef} type="button" onClick={onCancel}>
            Cancel ($0)
          </button>
          <button type="button" className="primary" onClick={onConfirm}>
            Start Paid Genie 4 Burst (~${estGenieBurstCost})
          </button>
        </div>
      </div>
    </div>
  );
};
