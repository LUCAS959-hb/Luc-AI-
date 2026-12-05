import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Captions,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import {
  float32ToPcm16Base64,
  LiveAudioPlayer,
  ttsAudio,
} from '../lib/audioService';
import type { CategoryId, GeminiVoiceName, PreferredLanguage } from '../types/luc';
import { LucLogo } from './LucLogo';

interface VoiceConversationPanelProps {
  user: User;
  categoryId: CategoryId;
  categoryTitle: string;
  preferredLanguage: PreferredLanguage;
  voiceName?: GeminiVoiceName;
  speechRate?: number;
  recentContext: string;
  onSaveVoiceTurn: (userText: string, modelText: string) => Promise<void>;
  onContinueByText: () => void;
  onClose: () => void;
}

type VoiceEngineMode = 'connecting' | 'live' | 'fallback' | 'error';
type VoicePhase =
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'muted'
  | 'error';

interface VoiceTranscriptItem {
  id: string;
  role: 'user' | 'model';
  text: string;
}

function downsampleBuffer(
  buffer: Float32Array,
  sampleRate: number,
  targetRate: number
): Float32Array {
  if (sampleRate === targetRate || sampleRate < targetRate) {
    return buffer;
  }
  const ratio = sampleRate / targetRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function VoiceConversationPanel({
  user,
  categoryId,
  categoryTitle,
  preferredLanguage,
  voiceName = 'Kore',
  speechRate = 1.0,
  recentContext,
  onSaveVoiceTurn,
  onContinueByText,
  onClose,
}: VoiceConversationPanelProps) {
  const [engineMode, setEngineMode] = useState<VoiceEngineMode>('connecting');
  const [voicePhase, setVoicePhase] = useState<VoicePhase>('connecting');
  const [statusLabel, setStatusLabel] = useState('A ligar ao modo de voz...');
  const [isMuted, setIsMuted] = useState(false);
  const [userTranscript, setUserTranscript] = useState('');
  const [modelTranscript, setModelTranscript] = useState('');
  const [transcriptHistory, setTranscriptHistory] = useState<VoiceTranscriptItem[]>([]);
  const [showTranscript, setShowTranscript] = useState(true);
  const [lastModelText, setLastModelText] = useState('');
  const [fallbackListening, setFallbackListening] = useState(false);
  const [fallbackBusy, setFallbackBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sessionNonce, setSessionNonce] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const livePlayerRef = useRef<LiveAudioPlayer | null>(null);

  const isMutedRef = useRef(false);
  const voicePhaseRef = useRef<VoicePhase>('connecting');
  const engineModeRef = useRef<VoiceEngineMode>('connecting');
  const mountedRef = useRef(true);
  const intentionalCloseRef = useRef(false);
  const autoReconnectAttemptedRef = useRef(false);

  const userTranscriptRef = useRef('');
  const modelTranscriptRef = useRef('');
  const turnAudioActiveRef = useRef(false);
  const turnCompleteReceivedRef = useRef(false);
  const userSpokeThisTurnRef = useRef(false);
  const lastSpeechAtRef = useRef(0);
  const inputLevelRef = useRef(0);
  const smoothLevelRef = useRef(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const onSaveVoiceTurnRef = useRef(onSaveVoiceTurn);
  const recentContextRef = useRef(recentContext);

  useEffect(() => {
    engineModeRef.current = engineMode;
  }, [engineMode]);

  useEffect(() => {
    voicePhaseRef.current = voicePhase;
  }, [voicePhase]);

  useEffect(() => {
    onSaveVoiceTurnRef.current = onSaveVoiceTurn;
  }, [onSaveVoiceTurn]);

  useEffect(() => {
    recentContextRef.current = recentContext;
  }, [recentContext]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    if (showTranscript) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [transcriptHistory.length, userTranscript, modelTranscript, showTranscript]);

  const stopLiveResources = useCallback(() => {
    inputLevelRef.current = 0;

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }

    if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== 'closed') {
      void inputAudioCtxRef.current.close().catch(() => {});
    }
    inputAudioCtxRef.current = null;

    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'close' }));
        }
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }

    if (livePlayerRef.current) {
      livePlayerRef.current.close();
      livePlayerRef.current = null;
    }
  }, []);

  const flushPendingVoiceTurn = useCallback(() => {
    const uText = userTranscriptRef.current.trim();
    const mText = modelTranscriptRef.current.trim();
    userTranscriptRef.current = '';
    modelTranscriptRef.current = '';

    if (mountedRef.current) {
      setUserTranscript('');
      setModelTranscript('');
      if (mText) {
        setLastModelText(mText);
      }
      if (uText || mText) {
        setTranscriptHistory((prev) => {
          const next = [...prev];
          if (uText) {
            next.push({ id: `u_${Date.now()}_${Math.random()}`, role: 'user', text: uText });
          }
          if (mText) {
            next.push({ id: `m_${Date.now()}_${Math.random()}`, role: 'model', text: mText });
          }
          return next.slice(-20);
        });
      }
    }

    if (uText || mText) {
      void onSaveVoiceTurnRef.current(
        uText || '(Mensagem por voz)',
        mText || '(Resposta em áudio)'
      );
    }
  }, []);

  // 60fps Dynamic Circular Audio-Reactive Orb Visualizer
  useEffect(() => {
    let rafId = 0;
    let phaseAngle = 0;

    const renderOrb = () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = window.requestAnimationFrame(renderOrb);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssSize = canvas.clientWidth || 240;
      const targetSize = Math.round(cssSize * dpr);
      if (canvas.width !== targetSize || canvas.height !== targetSize) {
        canvas.width = targetSize;
        canvas.height = targetSize;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = window.requestAnimationFrame(renderOrb);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const cx = cssSize / 2;
      const cy = cssSize / 2;
      const currentPhase = voicePhaseRef.current;

      const liveOutputLevel = livePlayerRef.current?.getOutputLevel() ?? 0;
      const fallbackOutputPulse =
        currentPhase === 'speaking' && engineModeRef.current === 'fallback'
          ? 0.32 + Math.sin(phaseAngle * 4) * 0.14
          : 0;

      const rawTargetLevel =
        currentPhase === 'speaking'
          ? Math.max(liveOutputLevel, fallbackOutputPulse)
          : currentPhase === 'listening'
            ? inputLevelRef.current
            : currentPhase === 'thinking'
              ? 0.22 + Math.sin(phaseAngle * 2.5) * 0.08
              : currentPhase === 'connecting'
                ? 0.14
                : 0.03;

      smoothLevelRef.current += (rawTargetLevel - smoothLevelRef.current) * 0.24;
      const level = smoothLevelRef.current;
      phaseAngle += currentPhase === 'thinking' ? 0.045 : 0.022 + level * 0.04;

      const baseRadius = cssSize * 0.28;
      const dynamicRadius = baseRadius * (1 + level * 0.26);

      // Color palette strictly following LUC AI identity (Navy, Violet, Turquoise, Sky Blue)
      const primaryColor =
        currentPhase === 'speaking'
          ? '139, 92, 246' // Violet #8B5CF6
          : currentPhase === 'thinking'
            ? '167, 139, 250' // Soft Violet
            : currentPhase === 'error'
              ? '244, 63, 94' // Rose
              : currentPhase === 'muted'
                ? '148, 163, 184' // Slate
                : '45, 212, 191'; // Turquoise #2DD4BF

      const secondaryColor =
        currentPhase === 'speaking'
          ? '45, 212, 191' // Turquoise #2DD4BF
          : currentPhase === 'error'
            ? '251, 113, 133'
            : '56, 189, 248'; // Sky Blue #38BDF8

      // Outer ambient halo
      const haloGrad = ctx.createRadialGradient(
        cx,
        cy,
        baseRadius * 0.5,
        cx,
        cy,
        cssSize * 0.49
      );
      haloGrad.addColorStop(0, `rgba(${primaryColor}, ${0.28 + level * 0.34})`);
      haloGrad.addColorStop(0.55, `rgba(${secondaryColor}, ${0.12 + level * 0.16})`);
      haloGrad.addColorStop(1, 'rgba(5, 8, 20, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, cssSize * 0.49, 0, Math.PI * 2);
      ctx.fill();

      // Outer expanding wave rings
      for (let ring = 0; ring < 3; ring++) {
        const ringPhase = (phaseAngle * 0.45 + ring * 0.33) % 1;
        const ringRadius =
          dynamicRadius + 8 + ringPhase * (22 + level * 26);
        const alpha = (1 - ringPhase) * (0.2 + level * 0.45);
        ctx.strokeStyle =
          ring % 2 === 0
            ? `rgba(${primaryColor}, ${alpha})`
            : `rgba(${secondaryColor}, ${alpha})`;
        ctx.lineWidth = 1.5 + level * 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Organic circular acoustic contour
      const points = 72;
      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const theta = (i / points) * Math.PI * 2;
        const harmonic1 = Math.sin(theta * 3 + phaseAngle * 2.2) * (1.5 + level * 12);
        const harmonic2 = Math.cos(theta * 5 - phaseAngle * 1.6) * (1 + level * 7);
        const r = dynamicRadius + harmonic1 + harmonic2;
        const x = cx + Math.cos(theta) * r;
        const y = cy + Math.sin(theta) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();

      const orbGrad = ctx.createLinearGradient(
        cx - dynamicRadius,
        cy - dynamicRadius,
        cx + dynamicRadius,
        cy + dynamicRadius
      );
      if (currentPhase === 'speaking') {
        orbGrad.addColorStop(0, '#7C3AED');
        orbGrad.addColorStop(0.55, '#6D28D9');
        orbGrad.addColorStop(1, '#2DD4BF');
      } else if (currentPhase === 'thinking') {
        orbGrad.addColorStop(0, '#4C1D95');
        orbGrad.addColorStop(0.5, '#7C3AED');
        orbGrad.addColorStop(1, '#38BDF8');
      } else if (currentPhase === 'error') {
        orbGrad.addColorStop(0, '#9F1239');
        orbGrad.addColorStop(1, '#E11D48');
      } else if (currentPhase === 'muted') {
        orbGrad.addColorStop(0, '#1E293B');
        orbGrad.addColorStop(1, '#334155');
      } else {
        orbGrad.addColorStop(0, '#0D9488');
        orbGrad.addColorStop(0.55, '#2DD4BF');
        orbGrad.addColorStop(1, '#7C3AED');
      }

      ctx.fillStyle = orbGrad;
      ctx.fill();

      ctx.lineWidth = 2;
      ctx.strokeStyle = `rgba(${secondaryColor}, ${0.55 + level * 0.4})`;
      ctx.stroke();

      // Inner bright core specular highlight
      const coreGrad = ctx.createRadialGradient(
        cx - dynamicRadius * 0.25,
        cy - dynamicRadius * 0.25,
        2,
        cx,
        cy,
        dynamicRadius * 0.9
      );
      coreGrad.addColorStop(0, `rgba(255, 255, 255, ${0.26 + level * 0.22})`);
      coreGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.05)');
      coreGrad.addColorStop(1, 'rgba(5, 8, 20, 0.18)');
      ctx.fillStyle = coreGrad;
      ctx.fill();

      // Thinking orbital arc indicator
      if (currentPhase === 'thinking' || currentPhase === 'connecting') {
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.85)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(
          cx,
          cy,
          dynamicRadius + 10,
          phaseAngle * 1.8,
          phaseAngle * 1.8 + Math.PI * 0.75
        );
        ctx.stroke();
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(renderOrb);
    };

    rafId = window.requestAnimationFrame(renderOrb);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Manage real-time Gemini Live WebSocket + 16kHz PCM audio streaming
  useEffect(() => {
    mountedRef.current = true;
    intentionalCloseRef.current = false;

    const player = new LiveAudioPlayer();
    livePlayerRef.current = player;

    player.setOnPlaybackIdle(() => {
      if (!mountedRef.current) return;
      if (
        engineModeRef.current === 'live' &&
        turnCompleteReceivedRef.current &&
        !player.isPlaying()
      ) {
        turnAudioActiveRef.current = false;
        userSpokeThisTurnRef.current = false;
        if (isMutedRef.current) {
          setVoicePhase('muted');
          setStatusLabel('Microfone silenciado');
        } else {
          setVoicePhase('listening');
          setStatusLabel('A ouvir — fala naturalmente');
        }
      }
    });

    let cancelled = false;

    const switchToFallback = (reason: string) => {
      if (cancelled || !mountedRef.current) return;
      stopLiveResources();
      setNotice(reason);
      setEngineMode('fallback');
      setVoicePhase('listening');
      setStatusLabel('Modo de voz alternativo pronto');
    };

    const startLiveSession = async () => {
      setEngineMode('connecting');
      setVoicePhase('connecting');
      setStatusLabel('A ligar ao modo de voz...');

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          switchToFallback('O microfone não está acessível neste navegador.');
          return;
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;

        await player.unlock();
        const idToken = await user.getIdToken();
        if (cancelled) return;

        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${wsProto}//${window.location.host}/ws/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'init',
              token: idToken,
              categoryId,
              preferredLanguage,
              voiceName,
              recentContext: recentContextRef.current,
            })
          );
        };

        ws.onmessage = async (event) => {
          if (cancelled || !mountedRef.current) return;
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              data?: string;
              text?: string;
              message?: string;
              fallbackRecommended?: boolean;
            };

            if (msg.type === 'ready') {
              autoReconnectAttemptedRef.current = false;
              turnAudioActiveRef.current = false;
              turnCompleteReceivedRef.current = false;
              userSpokeThisTurnRef.current = false;

              setEngineMode('live');
              setNotice(null);
              if (isMutedRef.current) {
                setVoicePhase('muted');
                setStatusLabel('Microfone silenciado');
              } else {
                setVoicePhase('listening');
                setStatusLabel('A ouvir — fala naturalmente');
              }

              const AudioCtx =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext: typeof AudioContext })
                  .webkitAudioContext;
              let inputCtx: AudioContext;
              try {
                inputCtx = new AudioCtx({ sampleRate: 16000 });
              } catch {
                inputCtx = new AudioCtx();
              }
              if (inputCtx.state === 'suspended') {
                await inputCtx.resume().catch(() => {});
              }
              inputAudioCtxRef.current = inputCtx;

              const source = inputCtx.createMediaStreamSource(stream);
              const processor = inputCtx.createScriptProcessor(2048, 1, 1);
              const silentGain = inputCtx.createGain();
              silentGain.gain.value = 0;
              processorRef.current = processor;

              source.connect(processor);
              processor.connect(silentGain);
              silentGain.connect(inputCtx.destination);

              processor.onaudioprocess = (e) => {
                if (
                  isMutedRef.current ||
                  !wsRef.current ||
                  wsRef.current.readyState !== WebSocket.OPEN
                ) {
                  inputLevelRef.current = 0;
                  return;
                }

                const channel = e.inputBuffer.getChannelData(0);

                // Compute normalized RMS level for reactive orb & speech detection
                let sumSq = 0;
                for (let i = 0; i < channel.length; i += 2) {
                  sumSq += channel[i] * channel[i];
                }
                const rms = Math.sqrt(sumSq / Math.max(1, channel.length / 2));
                const normalized = Math.min(1, rms * 5.5);
                inputLevelRef.current = normalized;

                const now = performance.now();
                if (rms > 0.016) {
                  lastSpeechAtRef.current = now;
                  userSpokeThisTurnRef.current = true;
                  if (voicePhaseRef.current === 'listening') {
                    setStatusLabel('A ouvir a tua voz...');
                  }
                } else if (
                  userSpokeThisTurnRef.current &&
                  !turnAudioActiveRef.current &&
                  voicePhaseRef.current === 'listening' &&
                  now - lastSpeechAtRef.current > 480
                ) {
                  setVoicePhase('thinking');
                  setStatusLabel('A pensar...');
                }

                const pcm16k = downsampleBuffer(channel, inputCtx.sampleRate, 16000);
                const base64 = float32ToPcm16Base64(pcm16k);
                wsRef.current.send(JSON.stringify({ type: 'audio', data: base64 }));
              };
            } else if (msg.type === 'audio' && msg.data) {
              if (!turnAudioActiveRef.current) {
                turnAudioActiveRef.current = true;
                turnCompleteReceivedRef.current = false;
                userSpokeThisTurnRef.current = false;
                player.clearRecordedTurn();
              }
              player.enqueuePcmBase64(msg.data, true);
              if (voicePhaseRef.current !== 'speaking') {
                setVoicePhase('speaking');
                setStatusLabel('LUC AI a falar');
              }
            } else if (msg.type === 'inputTranscript' && msg.text) {
              userTranscriptRef.current += msg.text;
              setUserTranscript(userTranscriptRef.current);
              userSpokeThisTurnRef.current = true;
              lastSpeechAtRef.current = performance.now();
            } else if (msg.type === 'outputTranscript' && msg.text) {
              modelTranscriptRef.current += msg.text;
              setModelTranscript(modelTranscriptRef.current);
            } else if (msg.type === 'interrupted') {
              turnAudioActiveRef.current = false;
              turnCompleteReceivedRef.current = false;
              userSpokeThisTurnRef.current = true;
              player.interrupt();
              flushPendingVoiceTurn();
              setVoicePhase(isMutedRef.current ? 'muted' : 'listening');
              setStatusLabel(
                isMutedRef.current
                  ? 'Microfone silenciado'
                  : 'Resposta interrompida — a ouvir'
              );
            } else if (msg.type === 'turnComplete') {
              turnCompleteReceivedRef.current = true;
              flushPendingVoiceTurn();
              if (!player.isPlaying()) {
                turnAudioActiveRef.current = false;
                userSpokeThisTurnRef.current = false;
                setVoicePhase(isMutedRef.current ? 'muted' : 'listening');
                setStatusLabel(
                  isMutedRef.current
                    ? 'Microfone silenciado'
                    : 'A ouvir — fala naturalmente'
                );
              }
            } else if (msg.type === 'reconnectRequired') {
              if (!intentionalCloseRef.current && mountedRef.current) {
                setNotice('A renovar ligação de voz contínua...');
                stopLiveResources();
                setSessionNonce((n) => n + 1);
              }
            } else if (msg.type === 'error') {
              if (msg.fallbackRecommended) {
                switchToFallback(
                  msg.message ||
                    'Ligação em tempo real indisponível neste momento; modo alternativo ativo.'
                );
              } else {
                setEngineMode('error');
                setVoicePhase('error');
                setStatusLabel(msg.message || 'Erro na sessão de voz.');
              }
            }
          } catch {
            // Ignore malformed socket frames
          }
        };

        ws.onerror = () => {
          if (intentionalCloseRef.current) return;
          if (engineModeRef.current === 'live' && !autoReconnectAttemptedRef.current) {
            autoReconnectAttemptedRef.current = true;
            stopLiveResources();
            setNotice('Ligação instável — a tentar reconectar automaticamente...');
            setSessionNonce((n) => n + 1);
            return;
          }
          switchToFallback(
            'Não foi possível manter a ligação Live em tempo real; modo alternativo ativo.'
          );
        };

        ws.onclose = () => {
          if (cancelled || !mountedRef.current || intentionalCloseRef.current) return;
          if (engineModeRef.current === 'connecting') {
            switchToFallback(
              'Ligação em tempo real indisponível neste momento; modo alternativo pronto.'
            );
          } else if (engineModeRef.current === 'live') {
            if (!autoReconnectAttemptedRef.current) {
              autoReconnectAttemptedRef.current = true;
              stopLiveResources();
              setNotice('A restabelecer conversação por voz em tempo real...');
              setSessionNonce((n) => n + 1);
            } else {
              stopLiveResources();
              setEngineMode('error');
              setVoicePhase('error');
              setStatusLabel('A ligação de voz foi encerrada. Podes reconectar.');
            }
          }
        };
      } catch (err) {
        const message =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Permissão de microfone recusada. Autoriza o microfone nas definições do navegador e tenta novamente.'
            : 'Não foi possível aceder ao microfone ou iniciar o modo de voz.';
        setEngineMode('error');
        setVoicePhase('error');
        setStatusLabel(message);
      }
    };

    void startLiveSession();

    return () => {
      cancelled = true;
      intentionalCloseRef.current = true;
      mountedRef.current = false;
      flushPendingVoiceTurn();
      stopLiveResources();
      ttsAudio.stop();
    };
  }, [user, categoryId, preferredLanguage, voiceName, sessionNonce, flushPendingVoiceTurn, stopLiveResources]);

  const handleInterrupt = () => {
    if (engineMode === 'live') {
      turnAudioActiveRef.current = false;
      turnCompleteReceivedRef.current = true;
      livePlayerRef.current?.interrupt();
      setVoicePhase(isMutedRef.current ? 'muted' : 'listening');
      setStatusLabel(
        isMutedRef.current ? 'Microfone silenciado' : 'Resposta interrompida — a ouvir'
      );
    } else {
      ttsAudio.stop();
      setVoicePhase(isMutedRef.current ? 'muted' : 'listening');
      setStatusLabel('Áudio interrompido');
    }
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    isMutedRef.current = next;
    if (next) {
      inputLevelRef.current = 0;
      if (voicePhase !== 'speaking') {
        setVoicePhase('muted');
        setStatusLabel('Microfone silenciado');
      }
    } else if (voicePhase !== 'speaking') {
      setVoicePhase('listening');
      setStatusLabel('A ouvir — fala naturalmente');
    }
  };

  const handleReconnect = () => {
    autoReconnectAttemptedRef.current = false;
    setNotice(null);
    stopLiveResources();
    setSessionNonce((n) => n + 1);
  };

  const handleReplay = async () => {
    if (engineMode === 'live' && livePlayerRef.current?.hasReplayableAudio()) {
      setVoicePhase('speaking');
      setStatusLabel('A repetir resposta...');
      turnCompleteReceivedRef.current = true;
      livePlayerRef.current.replayLastTurn();
      return;
    }

    if (lastModelText) {
      const token = await user.getIdToken();
      await ttsAudio.speak(
        lastModelText,
        token,
        preferredLanguage,
        {
          onStart: () => {
            setVoicePhase('speaking');
            setStatusLabel('LUC AI a falar');
          },
          onEnd: () => {
            setVoicePhase(isMutedRef.current ? 'muted' : 'listening');
            setStatusLabel('Modo de voz alternativo pronto');
          },
        },
        { voiceName, speechRate }
      );
    }
  };

  const handleEndConversation = () => {
    intentionalCloseRef.current = true;
    flushPendingVoiceTurn();
    stopLiveResources();
    ttsAudio.stop();
    onClose();
  };

  const handleSwitchToText = () => {
    intentionalCloseRef.current = true;
    flushPendingVoiceTurn();
    stopLiveResources();
    ttsAudio.stop();
    onContinueByText();
  };

  // Fallback push-to-talk recorder using Gemini Transcribe + Chat + TTS
  const handleFallbackStartRecording = async () => {
    if (fallbackBusy || fallbackListening) return;
    handleInterrupt();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 400) {
          setFallbackListening(false);
          setVoicePhase('listening');
          setStatusLabel('Áudio muito curto. Tenta falar novamente.');
          return;
        }

        setFallbackListening(false);
        setFallbackBusy(true);
        setVoicePhase('thinking');
        setStatusLabel('A transcrever e pensar...');

        try {
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const base64 = btoa(binary);
          const token = await user.getIdToken();

          const transRes = await fetch('/api/transcribe', {
            method: 'POST',
            signal: AbortSignal.timeout(12_000),
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: blob.type || 'audio/webm',
              preferredLanguage,
            }),
          });
          const transData = (await transRes.json()) as { text?: string; error?: string };
          if (!transRes.ok || !transData.text?.trim()) {
            throw new Error(transData.error || 'Não foi possível compreender o áudio.');
          }

          const spokenPrompt = transData.text.trim();
          setUserTranscript(spokenPrompt);
          setStatusLabel('A pensar na resposta...');

          const chatRes = await fetch('/api/chat', {
            method: 'POST',
            signal: AbortSignal.timeout(14_000),
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              messages: [{ role: 'user', content: spokenPrompt }],
              categoryId,
              preferredLanguage,
            }),
          });

          if (!chatRes.ok || !chatRes.body) {
            throw new Error('Estamos a fazer uma pequena pausa técnica no servidor de voz. Tenta novamente em instantes.');
          }

          const reader = chatRes.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let fullReply = '';

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() ?? '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const jsonStr = trimmed.slice(5).trim();
              if (!jsonStr) continue;
              const parsed = JSON.parse(jsonStr) as { text?: string; error?: string };
              if (parsed.error) throw new Error(parsed.error);
              if (parsed.text) {
                fullReply += parsed.text;
                setModelTranscript(fullReply);
              }
            }
          }

          const finalText = fullReply.trim();
          if (finalText) {
            setLastModelText(finalText);
            setUserTranscript('');
            setModelTranscript('');
            setTranscriptHistory((prev) =>
              [
                ...prev,
                { id: `fu_${Date.now()}`, role: 'user' as const, text: spokenPrompt },
                { id: `fm_${Date.now()}`, role: 'model' as const, text: finalText },
              ].slice(-20)
            );
            void onSaveVoiceTurnRef.current(spokenPrompt, finalText).catch(() => {});
            await ttsAudio.speak(
              finalText,
              token,
              preferredLanguage,
              {
                onStart: () => {
                  setVoicePhase('speaking');
                  setStatusLabel('LUC AI a falar');
                },
                onEnd: () => {
                  setVoicePhase('listening');
                  setStatusLabel('Modo de voz alternativo pronto');
                },
              },
              { voiceName, speechRate }
            );
          } else {
            setVoicePhase('listening');
            setStatusLabel('Modo de voz alternativo pronto');
          }
        } catch (err) {
          setVoicePhase('error');
          setStatusLabel(
            err instanceof Error ? err.message : 'Erro ao processar áudio.'
          );
        } finally {
          setFallbackBusy(false);
        }
      };

      recorder.start();
      setFallbackListening(true);
      setVoicePhase('listening');
      setStatusLabel('A gravar... Toca em "Enviar voz" quando terminares');
    } catch {
      setVoicePhase('error');
      setStatusLabel('Permissão de microfone necessária para gravar voz.');
    }
  };

  const handleFallbackStopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const isSpeaking = voicePhase === 'speaking';
  const hasLiveTranscriptContent =
    transcriptHistory.length > 0 || userTranscript.trim().length > 0 || modelTranscript.trim().length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modo de voz em tempo real do LUC AI"
      className="fixed inset-0 z-50 h-dvh w-full bg-[#050814] text-slate-100 flex flex-col overflow-hidden"
    >
      {/* Subtle LUC AI atmospheric glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(45,212,191,0.12),transparent_48%),radial-gradient(circle_at_50%_62%,rgba(124,58,237,0.14),transparent_55%)]"
      />

      {/* Top Navigation Bar */}
      <header className="relative z-10 shrink-0 px-4 sm:px-6 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2 border-b border-white/8 bg-[#050814]/80 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <LucLogo size={28} className="shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-sm sm:text-base font-bold text-white tracking-tight">
                LUC AI Voz
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  engineMode === 'live'
                    ? 'bg-teal-500/15 border-teal-400/35 text-teal-300'
                    : engineMode === 'connecting'
                      ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                      : engineMode === 'fallback'
                        ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                        : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    engineMode === 'live'
                      ? 'bg-teal-400 animate-pulse'
                      : engineMode === 'connecting'
                        ? 'bg-sky-400 animate-pulse'
                        : engineMode === 'fallback'
                          ? 'bg-amber-400'
                          : 'bg-rose-400'
                  }`}
                />
                {engineMode === 'live'
                  ? 'Tempo real'
                  : engineMode === 'connecting'
                    ? 'A ligar'
                    : engineMode === 'fallback'
                      ? 'Alternativo'
                      : 'Desligado'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Área: <span className="text-teal-300">{categoryTitle}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowTranscript((prev) => !prev)}
            aria-label={showTranscript ? 'Ocultar transcrição' : 'Mostrar transcrição'}
            className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              showTranscript
                ? 'bg-violet-500/20 border-violet-400/40 text-violet-200'
                : 'bg-[#0C1226] border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Captions className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Transcrição</span>
          </button>

          <button
            type="button"
            onClick={handleEndConversation}
            aria-label="Sair do modo de voz"
            className="min-w-[38px] min-h-[38px] rounded-xl bg-[#0C1226] hover:bg-[#141D3B] border border-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Center Stage: Dynamic Voice Orb + Live Status + Transcript */}
      <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-between px-4 sm:px-6 py-4 overflow-y-auto">
        {notice ? (
          <div className="w-full max-w-lg rounded-2xl bg-amber-500/10 border border-amber-400/30 px-3.5 py-2 text-xs text-amber-100 text-center">
            {notice}
          </div>
        ) : (
          <div className="h-2 shrink-0" />
        )}

        {/* Center Orb & State Indicator */}
        <div className="flex flex-col items-center justify-center my-auto py-3 select-none">
          <button
            type="button"
            onClick={() => {
              if (isSpeaking) {
                handleInterrupt();
              } else if (engineMode === 'error') {
                handleReconnect();
              }
            }}
            aria-label={
              isSpeaking
                ? 'Toca para interromper o LUC AI'
                : 'Animação de voz do LUC AI'
            }
            className="relative flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400/70"
          >
            <canvas
              ref={canvasRef}
              className="w-[210px] h-[210px] sm:w-[250px] sm:h-[250px] block"
            />
            {voicePhase === 'connecting' && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <Loader2 className="w-9 h-9 text-white/90 animate-spin" />
              </div>
            )}
            {voicePhase === 'muted' && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <MicOff className="w-9 h-9 text-slate-200/90" />
              </div>
            )}
          </button>

          <div className="mt-3 text-center space-y-1.5 max-w-md px-2">
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#0D142B]/90 border border-white/10">
              <span
                className={`w-2 h-2 rounded-full ${
                  voicePhase === 'speaking'
                    ? 'bg-violet-400 animate-ping'
                    : voicePhase === 'thinking'
                      ? 'bg-sky-400 animate-pulse'
                      : voicePhase === 'listening'
                        ? 'bg-teal-400 animate-pulse'
                        : voicePhase === 'error'
                          ? 'bg-rose-400'
                          : 'bg-slate-400'
                }`}
              />
              <span className="text-sm sm:text-base font-display font-semibold text-white">
                {statusLabel}
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {isSpeaking
                ? 'Fala a qualquer momento ou toca no círculo para interromper.'
                : engineMode === 'live'
                  ? 'Conversa contínua · Português (Angola / Portugal), Inglês, Francês e mais.'
                  : engineMode === 'error'
                    ? 'Verifica o microfone ou a ligação e tenta reconectar.'
                    : 'Modo alternativo ativo · Podes gravar áudio ou tentar reconectar em tempo real.'}
            </p>
          </div>
        </div>

        {/* Live Transcription Panel */}
        {showTranscript && (
          <div className="w-full max-w-2xl shrink-0">
            <div className="rounded-2xl bg-[#0B1124]/90 border border-white/10 backdrop-blur-md p-3.5 max-h-[168px] sm:max-h-[200px] overflow-y-auto space-y-2 shadow-xl shadow-black/40">
              {!hasLiveTranscriptContent ? (
                <p className="text-xs text-slate-400 text-center py-2">
                  A transcrição em tempo real das mensagens faladas aparece aqui e fica guardada na conversa.
                </p>
              ) : (
                <>
                  {transcriptHistory.map((item) => (
                    <div
                      key={item.id}
                      className={`text-xs sm:text-[13px] leading-relaxed ${
                        item.role === 'user' ? 'text-violet-200' : 'text-slate-200'
                      }`}
                    >
                      <span
                        className={`font-semibold mr-1.5 ${
                          item.role === 'user' ? 'text-violet-400' : 'text-teal-300'
                        }`}
                      >
                        {item.role === 'user' ? 'Tu:' : 'LUC AI:'}
                      </span>
                      <span>{item.text}</span>
                    </div>
                  ))}
                  {userTranscript && (
                    <div className="text-xs sm:text-[13px] leading-relaxed text-violet-200">
                      <span className="font-semibold text-violet-400 mr-1.5">Tu:</span>
                      <span>{userTranscript}</span>
                    </div>
                  )}
                  {modelTranscript && (
                    <div className="text-xs sm:text-[13px] leading-relaxed text-slate-200">
                      <span className="font-semibold text-teal-300 mr-1.5">LUC AI:</span>
                      <span>{modelTranscript}</span>
                    </div>
                  )}
                </>
              )}
              <div ref={transcriptEndRef} />
            </div>
          </div>
        )}
      </main>

      {/* Bottom ChatGPT-Style Voice Control Bar */}
      <footer className="relative z-10 shrink-0 px-4 sm:px-6 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-[#050814] via-[#050814]/95 to-transparent">
        <div className="max-w-xl mx-auto flex flex-wrap items-center justify-center gap-3 sm:gap-4">
          {/* Mute / Unmute Mic Button */}
          {engineMode === 'live' && (
            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={isMuted ? 'Ativar microfone' : 'Silenciar microfone'}
              className={`min-h-[52px] px-4 rounded-full border flex items-center gap-2 text-xs sm:text-sm font-medium transition-all active:scale-95 ${
                isMuted
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-[#0E1630] hover:bg-[#162146] border-white/14 text-slate-100'
              }`}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5 text-teal-300" />}
              <span>{isMuted ? 'Sem som' : 'Silenciar'}</span>
            </button>
          )}

          {/* Fallback Push-to-Talk Button */}
          {engineMode === 'fallback' && (
            <button
              type="button"
              disabled={fallbackBusy}
              onClick={() =>
                fallbackListening
                  ? handleFallbackStopRecording()
                  : void handleFallbackStartRecording()
              }
              className={`min-h-[52px] px-5 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-all disabled:opacity-50 ${
                fallbackListening
                  ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-900/40'
                  : 'bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white shadow-lg shadow-violet-950/50'
              }`}
            >
              <Mic className="w-5 h-5" />
              <span>{fallbackListening ? 'Enviar voz' : 'Falar agora'}</span>
            </button>
          )}

          {/* Interrupt Speaking Button */}
          {isSpeaking && (
            <button
              type="button"
              onClick={handleInterrupt}
              aria-label="Interromper resposta do LUC AI"
              className="min-h-[52px] px-4 rounded-full bg-violet-600/25 hover:bg-violet-600/35 border border-violet-400/45 text-xs sm:text-sm font-medium text-violet-100 inline-flex items-center gap-2 transition-all active:scale-95"
            >
              <Square className="w-4 h-4 fill-current" />
              <span>Interromper</span>
            </button>
          )}

          {/* Reconnect Live Voice Button */}
          {(engineMode === 'error' || engineMode === 'fallback') && (
            <button
              type="button"
              onClick={handleReconnect}
              aria-label="Reconectar modo de voz em tempo real"
              className="min-h-[52px] px-4 rounded-full bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/40 text-xs sm:text-sm font-medium text-teal-200 inline-flex items-center gap-2 transition-all active:scale-95"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reconectar</span>
            </button>
          )}

          {/* Replay Last Turn Audio */}
          {(lastModelText || livePlayerRef.current?.hasReplayableAudio()) &&
            !isSpeaking &&
            engineMode !== 'connecting' && (
              <button
                type="button"
                onClick={() => void handleReplay()}
                aria-label="Repetir última resposta em áudio"
                className="min-h-[52px] px-4 rounded-full bg-[#0E1630] hover:bg-[#162146] border border-white/14 text-xs sm:text-sm font-medium text-slate-200 inline-flex items-center gap-2 transition-all"
              >
                <RotateCcw className="w-4 h-4 text-teal-300" />
                <span className="hidden sm:inline">Repetir</span>
              </button>
            )}

          {/* Continue by Text Button */}
          <button
            type="button"
            onClick={handleSwitchToText}
            aria-label="Continuar conversa por texto"
            className="min-h-[52px] px-4 rounded-full bg-[#0E1630] hover:bg-[#162146] border border-white/14 text-xs sm:text-sm font-medium text-slate-200 inline-flex items-center gap-2 transition-all"
          >
            <MessageSquare className="w-4 h-4 text-violet-300" />
            <span>Texto</span>
          </button>

          {/* End Voice Conversation Button */}
          <button
            type="button"
            onClick={handleEndConversation}
            aria-label="Terminar conversa por voz"
            className="min-h-[52px] px-5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold shadow-lg shadow-rose-950/50 inline-flex items-center gap-2 transition-all active:scale-95"
          >
            <PhoneOff className="w-5 h-5" />
            <span>Terminar</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
