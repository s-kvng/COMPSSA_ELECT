'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAuthActions } from '@convex-dev/auth/react';
import { useMutation } from 'convex/react';
import { useRouter } from 'next/navigation';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Alert01Icon,
  Camera01Icon,
  Cancel01Icon,
  CheckmarkCircle01Icon,
  Loading03Icon,
} from '@hugeicons/core-free-icons';
import { api } from '../../../../convex/_generated/api';
import { encodeStudentIdPayload, looksLikeStudentId, normalizeStudentId } from '@/lib/studentIdPayload';

type ScanStatus = 'idle' | 'starting' | 'scanning' | 'validating' | 'signing_in' | 'error';

type ValidationResult = {
  ok: true;
  studentIdMasked: string;
  name: string;
  role: 'student' | 'candidate';
  alreadyLoggedInBefore: boolean;
};

type ScannerControls = {
  stop: () => void;
};

function isOverconstrainedError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'OverconstrainedError';
}

function cameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'Camera permission was denied. Enable camera access in your browser settings, or use email + password.';
  }
  if (error instanceof DOMException && error.name === 'NotFoundError') {
    return 'No camera was found on this device. Use email + password instead.';
  }
  if (
    error instanceof Error &&
    /secure context|https/i.test(error.message)
  ) {
    return 'Camera scanning requires HTTPS or localhost. Open the site over HTTPS, or use email + password.';
  }
  return error instanceof Error && error.message
    ? `${error.message} If the camera is unavailable, use email + password.`
    : 'Could not start the camera scanner. Use email + password instead.';
}

export default function StudentIdLoginForm() {
  const { signIn } = useAuthActions();
  const validatePayload = useMutation(api.studentAuth.validateStudentIdPayload);
  const router = useRouter();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<ScannerControls | null>(null);
  const handlingScanRef = useRef(false);

  const [status, setStatus] = useState<ScanStatus>('idle');
  const [error, setError] = useState('');
  const [scannedId, setScannedId] = useState('');
  const [validation, setValidation] = useState<ValidationResult | null>(null);

  const stopScannerInternal = () => {
    if (controlsRef.current) {
      controlsRef.current.stop();
      controlsRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const stopScanner = () => {
    stopScannerInternal();
    handlingScanRef.current = false;
  };

  useEffect(() => {
    return () => {
      stopScanner();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePayload = async (rawValue: string) => {
    if (handlingScanRef.current) return;
    handlingScanRef.current = true;

    const normalized = normalizeStudentId(rawValue);
    if (process.env.NODE_ENV === 'development') {
      console.log('[student-id] scanned raw:', JSON.stringify(rawValue));
      console.log('[student-id] normalized:', JSON.stringify(normalized));
    }
    if (!looksLikeStudentId(normalized)) {
      setError('Scanned code is not a valid student ID.');
      setStatus('error');
      handlingScanRef.current = false;
      return;
    }

    setError('');
    setScannedId(normalized);
    setStatus('validating');
    stopScannerInternal();

    try {
      if (process.env.NODE_ENV === 'development') {
        console.log('[student-id] validating (pre-encode):', JSON.stringify(normalized));
      }
      const payload = encodeStudentIdPayload(normalized);
      const result = await validatePayload({ payload });
      setValidation(result);
      setStatus('idle');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not verify this student ID.';
      setError(message);
      setValidation(null);
      setStatus('error');
    } finally {
      handlingScanRef.current = false;
    }
  };

  const startScanner = async () => {
    setError('');
    setValidation(null);
    setScannedId('');

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera scanning requires HTTPS or localhost in this browser. Use email + password instead.');
      setStatus('error');
      return;
    }

    const video = videoRef.current;
    if (!video) {
      setError('Camera preview is not ready. Use email + password instead.');
      setStatus('error');
      return;
    }

    setStatus('starting');

    try {
      // Loaded on demand: ZXing decodes QR/barcodes in JS, so it does not rely
      // on the browser's native BarcodeDetector API.
      const { BrowserMultiFormatReader, BarcodeFormat } = await import('@zxing/browser');

      const reader = new BrowserMultiFormatReader(undefined, {
        delayBetweenScanAttempts: 150,
        delayBetweenScanSuccess: 1000,
      });
      reader.possibleFormats = [
        BarcodeFormat.QR_CODE,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.ITF,
      ];

      const startWithConstraints = async (constraints: MediaStreamConstraints) => {
        const controls = await reader.decodeFromConstraints(constraints, video, (result) => {
          const text = result?.getText();
          if (text) void handlePayload(text);
        });
        controlsRef.current = controls;
      };

      try {
        await startWithConstraints({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
      } catch (constraintError) {
        if (!isOverconstrainedError(constraintError)) throw constraintError;
        await startWithConstraints({ audio: false, video: true });
      }

      setStatus('scanning');
    } catch (e) {
      stopScanner();
      setError(cameraErrorMessage(e));
      setStatus('error');
    }
  };

  const confirmAndSignIn = async () => {
    if (!scannedId) return;
    setError('');
    setStatus('signing_in');
    try {
      if (process.env.NODE_ENV === 'development') {
        console.log('[student-id] signing in (pre-encode):', JSON.stringify(scannedId));
      }
      const payload = encodeStudentIdPayload(scannedId);
      await signIn('student-id', { payload });
      router.push('/dashboard');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Sign-in failed. Please try again or use email + password.';
      setError(message);
      setStatus('error');
    }
  };

  const reset = () => {
    stopScanner();
    setValidation(null);
    setScannedId('');
    setError('');
    setStatus('idle');
  };

  return (
    <div className="space-y-4">
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-slate-800">Scan student ID QR code</p>
            <p className="text-[11px] text-slate-500 mt-1">
              For level 200+ students (and candidates). Level 100 students should use password sign-in.
            </p>
          </div>
          {status === 'scanning' ? (
            <button
              type="button"
              onClick={() => {
                stopScanner();
                setStatus('idle');
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
            >
              <HugeiconsIcon icon={Cancel01Icon} className="h-3.5 w-3.5" />
              Stop
            </button>
          ) : null}
        </div>

        <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-950/5 aspect-video flex items-center justify-center">
          <video ref={videoRef} className="absolute inset-0 h-full w-full object-cover" muted playsInline />
          {status !== 'scanning' && (
            <div className="relative z-10 text-center px-4">
              <div className="mx-auto mb-2 h-10 w-10 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-500">
                <HugeiconsIcon icon={Camera01Icon} className="h-5 w-5" />
              </div>
              <p className="text-[11px] text-slate-500">
                Use your camera to scan the QR code on the back of your student ID card.
              </p>
            </div>
          )}
          {status === 'scanning' && (
            <div className="absolute inset-0 pointer-events-none border-2 border-blue-500/50 rounded-lg">
              <div className="absolute left-4 right-4 top-1/2 h-0.5 bg-blue-500/70" />
            </div>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void startScanner()}
            disabled={status === 'starting' || status === 'scanning' || status === 'validating' || status === 'signing_in'}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md"
          >
            {status === 'starting' || status === 'scanning' ? (
              <HugeiconsIcon icon={Loading03Icon} className="h-4 w-4 animate-spin" />
            ) : (
              <HugeiconsIcon icon={Camera01Icon} className="h-4 w-4" />
            )}
            <span>{status === 'scanning' ? 'Scanning...' : 'Start camera scan'}</span>
          </button>
          {(validation || error || scannedId) && (
            <button
              type="button"
              onClick={reset}
              className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
            >
              Reset
            </button>
          )}
        </div>

        <p className="text-[10px] text-slate-400">
          No student ID card? Use the Email &amp; Password tab instead.
        </p>
      </div>

      {status === 'validating' && (
        <div className="bg-blue-50 border border-blue-200 text-blue-700 p-3 rounded-lg text-xs flex gap-2 items-center">
          <HugeiconsIcon icon={Loading03Icon} className="h-4 w-4 animate-spin" />
          <span>Verifying student ID...</span>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-lg text-xs flex gap-2 items-start">
          <HugeiconsIcon icon={Alert01Icon} className="h-4.5 w-4.5 text-red-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {validation && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-3">
          <div className="flex gap-2 items-start">
            <HugeiconsIcon icon={CheckmarkCircle01Icon} className="h-4.5 w-4.5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-emerald-900">Student ID verified</p>
              <p className="text-[11px] text-emerald-700 mt-1">
                Name: <span className="font-semibold">{validation.name}</span>
              </p>
              <p className="text-[11px] text-emerald-700">
                ID: <span className="font-mono">{validation.studentIdMasked}</span> • Role: {validation.role}
              </p>
              <p className="text-[11px] text-emerald-700 mt-1">
                {validation.alreadyLoggedInBefore ? 'This account has logged in before.' : 'First-time QR sign-in.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void confirmAndSignIn()}
            disabled={status === 'signing_in'}
            className="w-full inline-flex justify-center items-center gap-2 px-3 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 rounded-md"
          >
            {status === 'signing_in' ? (
              <HugeiconsIcon icon={Loading03Icon} className="h-4 w-4 animate-spin" />
            ) : null}
            <span>{status === 'signing_in' ? 'Signing in...' : 'Confirm and sign in'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
