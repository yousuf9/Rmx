import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, CheckCircle2, RotateCcw, Trophy, X } from 'lucide-react';
import { RMX_PLANTS } from '../constants/stations';

interface TargetAchievedCelebrationProps {
  open: boolean;
  replayKey: number;
  onClose: () => void;
  onReplay: () => void;
  completedTrips: number;
  activePlantsCount: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  decay: number;
  color: string;
  gravity: number;
  drag: number;
  kind: 'spark' | 'shard' | 'ribbon';
  angle: number;
  spin: number;
  trail: Array<{ x: number; y: number }>;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
  lineWidth: number;
}

interface OrbitalMote {
  angle: number;
  radiusRatio: number;
  speed: number;
  size: number;
  color: string;
  opacity: number;
}

const CELEBRATION_PALETTE = [
  '#38bdf8', // Electric Cyan
  '#0b74b0', // Adani Cerulean
  '#a855f7', // Violet Plasma
  '#bd3861', // Adani Crimson
  '#f59e0b', // Molten Gold
  '#34d399', // Structural Emerald
  '#e0f2fe', // Ice Highlight
];

export function TargetAchievedCelebration({
  open,
  replayKey,
  onClose,
  onReplay,
  completedTrips,
  activePlantsCount,
}: TargetAchievedCelebrationProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const burstTriggerRef = useRef<((x: number, y: number, intensity?: number) => void) | null>(
    null,
  );

  const [fillPercent, setFillPercent] = useState(0);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  // Animated monolith fill & milestone surge
  useEffect(() => {
    if (!open) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (reduced) {
      setFillPercent(100);
      return;
    }

    setFillPercent(0);
    const startMs = performance.now();
    const durationMs = 2100;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startMs;
      const t = Math.min(1, elapsed / durationMs);
      // Expo-out ease for rapid initial surge and crisp precision lock-in
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      setFillPercent(Math.min(100, Math.round(eased * 100)));
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, replayKey]);

  // High-DPI 60fps Volumetric Particle, Shockwave & Perspective Grid Canvas
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const particles: Particle[] = [];
    const shockwaves: Shockwave[] = [];
    const motes: OrbitalMote[] = Array.from({ length: 48 }, (_, i) => ({
      angle: (Math.PI * 2 * i) / 48 + Math.random() * 0.25,
      radiusRatio: 0.22 + Math.random() * 0.34,
      speed: (0.0012 + Math.random() * 0.0022) * (i % 2 === 0 ? 1 : -1),
      size: 1.2 + Math.random() * 2.2,
      color: CELEBRATION_PALETTE[i % CELEBRATION_PALETTE.length],
      opacity: 0.28 + Math.random() * 0.5,
    }));

    const spawnBurst = (cx: number, cy: number, intensity = 1) => {
      const count = Math.round(52 * intensity);
      shockwaves.push({
        x: cx,
        y: cy,
        radius: 8,
        maxRadius: Math.max(width, height) * (0.28 + 0.14 * intensity),
        alpha: 0.85,
        color: CELEBRATION_PALETTE[Math.floor(Math.random() * CELEBRATION_PALETTE.length)],
        lineWidth: 2.5 * intensity,
      });

      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
        const speed = (2.2 + Math.random() * 7.4) * (0.75 + intensity * 0.35);
        const kindRoll = Math.random();
        const kind: Particle['kind'] =
          kindRoll < 0.55 ? 'spark' : kindRoll < 0.82 ? 'ribbon' : 'shard';
        particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (kind === 'ribbon' ? 1.1 : 0.4),
          size: kind === 'spark' ? 1.8 + Math.random() * 2.4 : 3.5 + Math.random() * 4.5,
          alpha: 1,
          decay: kind === 'ribbon' ? 0.007 + Math.random() * 0.006 : 0.011 + Math.random() * 0.01,
          color: CELEBRATION_PALETTE[Math.floor(Math.random() * CELEBRATION_PALETTE.length)],
          gravity: kind === 'ribbon' ? 0.055 : 0.09,
          drag: kind === 'ribbon' ? 0.975 : 0.962,
          kind,
          angle: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.18,
          trail: [],
        });
      }
    };

    burstTriggerRef.current = spawnBurst;

    // Choreographed multi-stage ignition sequence on page load / replay
    const scheduledTimers: number[] = [];
    if (!reducedMotion) {
      const cx = width * 0.5;
      const cy = height * 0.48;
      spawnBurst(cx, cy, 1.45);

      const waveOffsets = [
        { delay: 240, rx: 0.24, ry: 0.32, power: 0.95 },
        { delay: 460, rx: 0.76, ry: 0.3, power: 0.95 },
        { delay: 780, rx: 0.32, ry: 0.72, power: 0.85 },
        { delay: 1020, rx: 0.68, ry: 0.7, power: 0.85 },
        { delay: 1450, rx: 0.5, ry: 0.24, power: 1.15 },
      ];

      for (const w of waveOffsets) {
        const id = window.setTimeout(() => {
          spawnBurst(width * w.rx, height * w.ry, w.power);
        }, w.delay);
        scheduledTimers.push(id);
      }
    }

    let gridPhase = 0;
    let lastAmbientBurst = performance.now();
    let rafId = 0;

    const renderFrame = (now: number) => {
      ctx.clearRect(0, 0, width, height);

      // 1. Subtle futuristic perspective blueprint floor grid
      gridPhase = (gridPhase + 0.35) % 44;
      const horizonY = height * 0.58;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 1;

      const vanishingX = width * 0.5;
      const numRays = 16;
      for (let i = -numRays; i <= numRays; i += 1) {
        const bottomX = vanishingX + i * (width / 10);
        ctx.beginPath();
        ctx.moveTo(vanishingX, horizonY);
        ctx.lineTo(bottomX, height);
        ctx.stroke();
      }

      for (let row = 0; row < 10; row += 1) {
        const progress = ((row * 44 + gridPhase) / 440) % 1;
        const y = horizonY + Math.pow(progress, 1.85) * (height - horizonY);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
      ctx.restore();

      // 2. Orbital luminous motes around center monolith
      const centerX = width * 0.5;
      const centerY = height * 0.46;
      const minDim = Math.min(width, height);

      for (const m of motes) {
        if (!reducedMotion) {
          m.angle += m.speed;
        }
        const mx = centerX + Math.cos(m.angle) * (minDim * m.radiusRatio * 1.15);
        const my = centerY + Math.sin(m.angle) * (minDim * m.radiusRatio * 0.62);

        let drawX = mx;
        let drawY = my;
        if (pointerRef.current.active) {
          const dx = pointerRef.current.x - mx;
          const dy = pointerRef.current.y - my;
          const dist = Math.hypot(dx, dy);
          if (dist < 180 && dist > 1) {
            const pull = ((180 - dist) / 180) * 18;
            drawX += (dx / dist) * pull;
            drawY += (dy / dist) * pull;
          }
        }

        ctx.save();
        ctx.globalAlpha = m.opacity;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(drawX, drawY, m.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (reducedMotion) {
        return;
      }

      // 3. Periodic subtle celebratory bursts while overlay remains open
      if (now - lastAmbientBurst > 2400 && particles.length < 220) {
        lastAmbientBurst = now;
        const rx = 0.16 + Math.random() * 0.68;
        const ry = 0.18 + Math.random() * 0.45;
        spawnBurst(width * rx, height * ry, 0.72);
      }

      // 4. Expanding holographic shockwaves
      for (let i = shockwaves.length - 1; i >= 0; i -= 1) {
        const sw = shockwaves[i];
        sw.radius += (sw.maxRadius - sw.radius) * 0.08 + 2.5;
        sw.alpha *= 0.945;

        if (sw.alpha <= 0.02 || sw.radius >= sw.maxRadius) {
          shockwaves.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = sw.alpha;
        ctx.strokeStyle = sw.color;
        ctx.lineWidth = sw.lineWidth;
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 5. Kinetic particles, trails & geometric shards
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.trail.push({ x: p.x, y: p.y });
        if (p.trail.length > 5) p.trail.shift();

        p.vx *= p.drag;
        p.vy = p.vy * p.drag + p.gravity;
        p.x += p.vx;
        p.y += p.vy;
        p.angle += p.spin;
        p.alpha -= p.decay;

        if (p.alpha <= 0.02 || p.y > height + 40) {
          particles.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha);

        if (p.kind === 'spark') {
          if (p.trail.length > 1) {
            ctx.strokeStyle = p.color;
            ctx.lineWidth = p.size * 0.7;
            ctx.beginPath();
            ctx.moveTo(p.trail[0].x, p.trail[0].y);
            for (let t = 1; t < p.trail.length; t += 1) {
              ctx.lineTo(p.trail[t].x, p.trail[t].y);
            }
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
          }
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.75, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === 'ribbon') {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.angle);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size, -p.size * 0.35, p.size * 2, p.size * 0.7);
        } else {
          // Futuristic architectural shard diamond
          ctx.translate(p.x, p.y);
          ctx.rotate(p.angle);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(0, -p.size);
          ctx.lineTo(p.size * 0.65, 0);
          ctx.lineTo(0, p.size);
          ctx.lineTo(-p.size * 0.65, 0);
          ctx.closePath();
          ctx.stroke();
        }

        ctx.restore();
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      for (const id of scheduledTimers) {
        window.clearTimeout(id);
      }
      burstTriggerRef.current = null;
    };
  }, [open, replayKey]);

  const plantNodes = useMemo(() => {
    return RMX_PLANTS.slice(0, 11).map((plant, idx) => {
      const angleDeg = -165 + (idx / 10) * 150;
      const rad = (angleDeg * Math.PI) / 180;
      return {
        id: plant.id,
        x: 160 + Math.cos(rad) * 126,
        y: 158 + Math.sin(rad) * 108,
        delay: idx * 0.06,
      };
    });
  }, []);

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    burstTriggerRef.current?.(e.clientX, e.clientY, 1.05);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key={`celebration-${replayKey}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="target-achieved-heading"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          onClick={handleBackdropClick}
          onMouseMove={(e) => {
            pointerRef.current = { x: e.clientX, y: e.clientY, active: true };
          }}
          onMouseLeave={() => {
            pointerRef.current.active = false;
          }}
          className="fixed inset-0 z-50 overflow-y-auto overflow-x-hidden bg-[#040b1a] text-white select-none"
        >
          {/* Deep Atmospheric Radial Vignette */}
          <div
            className="pointer-events-none fixed inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 38%, rgba(11, 116, 176, 0.32) 0%, rgba(117, 71, 156, 0.16) 36%, rgba(4, 11, 26, 0.96) 76%)',
            }}
            aria-hidden="true"
          />

          {/* Interactive Volumetric Canvas */}
          <canvas
            ref={canvasRef}
            className="pointer-events-none fixed inset-0 w-full h-full"
            aria-hidden="true"
          />

          {/* Top Edge Tricolor Laser Horizon */}
          <div className="fixed top-0 left-0 right-0 h-[3px] bg-adani-spectrum z-20" aria-hidden="true" />

          {/* Top Utility Controls */}
          <div className="relative z-20 max-w-6xl mx-auto px-4 sm:px-8 pt-5 sm:pt-7 flex items-center justify-between gap-4">
            <motion.div
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.5, delay: 0.15 }}
              className="flex items-center gap-3"
            >
              <div className="h-9 w-11 bg-white rounded-md overflow-hidden flex items-center justify-center shrink-0 shadow-md">
                <img
                  src="/assets/aistudio/images_ea3c5bd5.jpg"
                  alt="Adani Cement logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="text-left">
                <div className="font-display text-sm sm:text-base font-bold tracking-tight text-white">
                  Adani Cement
                </div>
                <div className="text-[11px] text-sky-200/75 truncate max-w-[200px] sm:max-w-sm">
                  MixFlow Continuous Pour Operations
                </div>
              </div>
            </motion.div>

            <motion.button
              type="button"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4, delay: 0.2 }}
              onClick={onClose}
              aria-label="Close milestone celebration"
              className="w-10 h-10 rounded-md bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center text-white transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </motion.button>
          </div>

          {/* Central Holographic Monolith Stage */}
          <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-8 pt-4 pb-12 sm:py-8 min-h-[calc(100vh-84px)] flex flex-col items-center justify-center text-center">
            {/* Orbital Convergence & 3D Isometric Monolith Core */}
            <motion.div
              initial={{ opacity: 0, scale: 0.82 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
              className="relative w-[270px] h-[220px] sm:w-[320px] sm:h-[245px] flex items-center justify-center mb-3 sm:mb-4"
            >
              {/* Expanding Pulsed Halo */}
              <div
                className="absolute inset-6 rounded-full border border-sky-400/30 animate-celebration-ring"
                aria-hidden="true"
              />

              {/* Counter-Rotating Precision Orbital Rings */}
              <svg
                viewBox="0 0 320 260"
                className="w-full h-full overflow-visible"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="monolithBeam" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="50%" stopColor="#a855f7" />
                    <stop offset="100%" stopColor="#bd3861" />
                  </linearGradient>
                  <linearGradient id="monolithFaceTop" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#7dd3fc" />
                    <stop offset="100%" stopColor="#0b74b0" />
                  </linearGradient>
                  <linearGradient id="monolithFaceLeft" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#0ea5e9" />
                    <stop offset="100%" stopColor="#071936" />
                  </linearGradient>
                  <linearGradient id="monolithFaceRight" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#75479c" />
                    <stop offset="100%" stopColor="#bd3861" />
                  </linearGradient>
                  <clipPath id="monolithFillClip">
                    <rect
                      x="110"
                      y={192 - (fillPercent / 100) * 114}
                      width="100"
                      height={(fillPercent / 100) * 114 + 4}
                    />
                  </clipPath>
                </defs>

                {/* Outer Segmented Orbital Ring */}
                <g className="origin-[160px_142px] animate-orbit-slow">
                  <circle
                    cx="160"
                    cy="142"
                    r="116"
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.25)"
                    strokeWidth="1.2"
                    strokeDasharray="6 10"
                  />
                  <circle
                    cx="160"
                    cy="142"
                    r="124"
                    fill="none"
                    stroke="url(#monolithBeam)"
                    strokeWidth="2"
                    strokeDasharray="48 190"
                    strokeLinecap="round"
                  />
                </g>

                {/* Inner Counter-Rotating Precision Ring */}
                <g className="origin-[160px_142px] animate-orbit-reverse">
                  <circle
                    cx="160"
                    cy="142"
                    r="94"
                    fill="none"
                    stroke="rgba(168, 85, 247, 0.35)"
                    strokeWidth="1"
                    strokeDasharray="3 7"
                  />
                  <circle
                    cx="160"
                    cy="142"
                    r="86"
                    fill="none"
                    stroke="rgba(245, 158, 11, 0.55)"
                    strokeWidth="1.5"
                    strokeDasharray="28 160"
                    strokeLinecap="round"
                  />
                </g>

                {/* 11 RMX Plant Convergence Beams */}
                {plantNodes.map((node) => (
                  <g key={node.id}>
                    <motion.line
                      x1={node.x}
                      y1={node.y}
                      x2={160}
                      y2={142}
                      stroke="url(#monolithBeam)"
                      strokeWidth="1.4"
                      strokeDasharray="4 4"
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 0.72 }}
                      transition={{ duration: 0.9, delay: 0.25 + node.delay, ease: 'easeOut' }}
                    />
                    <motion.circle
                      cx={node.x}
                      cy={node.y}
                      r="3.2"
                      fill="#38bdf8"
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ duration: 0.35, delay: 0.2 + node.delay }}
                    />
                  </g>
                ))}

                {/* Isometric Monolith Wireframe Outline */}
                <g stroke="rgba(125, 211, 252, 0.45)" strokeWidth="1.2" fill="rgba(7, 25, 54, 0.65)">
                  <polygon points="160,82 204,106 160,130 116,106" />
                  <polygon points="116,106 160,130 160,192 116,168" />
                  <polygon points="204,106 160,130 160,192 204,168" />
                </g>

                {/* Rising Solid Isometric Fill (0% -> 100%) */}
                <g clipPath="url(#monolithFillClip)">
                  <polygon points="160,82 204,106 160,130 116,106" fill="url(#monolithFaceTop)" />
                  <polygon points="116,106 160,130 160,192 116,168" fill="url(#monolithFaceLeft)" />
                  <polygon points="204,106 160,130 160,192 204,168" fill="url(#monolithFaceRight)" />
                </g>

                {/* Glowing Monolith Edge Highlights */}
                <motion.polygon
                  points="160,82 204,106 204,168 160,192 116,168 116,106"
                  fill="none"
                  stroke="#e0f2fe"
                  strokeWidth="1.6"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 0.9 }}
                  transition={{ duration: 1.2, delay: 0.2 }}
                />

                {/* Top Milestone Beacon Crest */}
                <motion.circle
                  cx="160"
                  cy="64"
                  r="14"
                  fill="rgba(245, 158, 11, 0.16)"
                  stroke="#f59e0b"
                  strokeWidth="1.4"
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.45, delay: 0.85, ease: [0.16, 1, 0.3, 1] }}
                />
              </svg>

              {/* Floating Trophy Icon Inside Crest */}
              <motion.div
                initial={{ opacity: 0, y: 8, scale: 0.5 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.5, delay: 0.9, ease: [0.16, 1, 0.3, 1] }}
                className="absolute top-[28px] sm:top-[32px] left-1/2 -translate-x-1/2 text-amber-300"
                aria-hidden="true"
              >
                <Trophy className="w-5 h-5 drop-shadow-[0_0_12px_rgba(245,158,11,0.85)]" />
              </motion.div>

              {/* Percentage Readout Under Monolith */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.35 }}
                className="absolute bottom-0 left-1/2 -translate-x-1/2 font-mono text-xs font-semibold tracking-wider text-sky-300 tabular-nums"
              >
                {fillPercent}% Target Reached
              </motion.div>
            </motion.div>

            {/* Kinetic Headline Reveal */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.65, delay: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-2.5 max-w-3xl"
            >
              <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-emerald-300 tracking-wide">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>Continuous Pour Milestone Complete</span>
                <span className="text-white/35" aria-hidden="true">
                  ·
                </span>
                <span className="text-sky-200">Mission Accomplished</span>
              </div>

              <h1
                id="target-achieved-heading"
                className="font-display text-3xl sm:text-5xl lg:text-[54px] font-extrabold tracking-[-0.03em] leading-[1.06] text-white"
              >
                Congratulations Team —{' '}
                <span className="animate-spectrum-text">Target Achieved</span>
              </h1>
            </motion.div>

            {/* Monumental Animated Milestone Achievement Panel (No Volume Display) */}
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.55, ease: [0.16, 1, 0.3, 1] }}
              className="relative mt-5 sm:mt-6 px-6 sm:px-10 py-5 sm:py-6 rounded-xl bg-[#071936]/80 backdrop-blur-md border border-sky-400/25 shadow-[0_24px_80px_rgba(11,116,176,0.28)] overflow-hidden max-w-3xl w-full"
            >
              {/* Sweeping Holographic Scanline */}
              <div
                className="pointer-events-none absolute inset-y-0 w-28 bg-gradient-to-r from-transparent via-sky-300/15 to-transparent animate-monolith-scan"
                aria-hidden="true"
              />

              <div className="relative z-10 flex flex-col items-center">
                <div className="text-xs text-sky-200/80 font-medium">
                  Continuous Pour Target Status
                </div>
                <div className="mt-1 flex items-baseline justify-center gap-3">
                  <span className="font-mono text-4xl sm:text-6xl lg:text-[64px] font-bold tracking-tight text-white tabular-nums drop-shadow-[0_0_24px_rgba(56,189,248,0.35)]">
                    {fillPercent}%
                  </span>
                  <span className="font-display text-xl sm:text-3xl font-bold text-emerald-300 tracking-tight">
                    Achieved
                  </span>
                </div>

                {/* Synchronized Campaign Metrics Strip (Clean Unboxed Hairline Grid) */}
                <div className="mt-5 pt-4 border-t border-white/15 w-full grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-0 sm:divide-x sm:divide-white/15 text-center">
                  <div className="px-3">
                    <div className="text-[11px] text-sky-200/70">Campaign Status</div>
                    <div className="font-mono text-base sm:text-lg font-bold text-white tabular-nums mt-0.5">
                      100% Accomplished
                    </div>
                  </div>
                  <div className="px-3">
                    <div className="text-[11px] text-sky-200/70">Supply Network</div>
                    <div className="font-mono text-base sm:text-lg font-bold text-emerald-300 tabular-nums mt-0.5">
                      {activePlantsCount > 0 ? activePlantsCount : 11} RMX Plants Synchronized
                    </div>
                  </div>
                  <div className="px-3">
                    <div className="text-[11px] text-sky-200/70">
                      {completedTrips > 0 ? 'Logged Completed Trips' : 'Operations Sync'}
                    </div>
                    <div className="font-mono text-base sm:text-lg font-bold text-amber-300 tabular-nums mt-0.5">
                      {completedTrips > 0
                        ? `${completedTrips.toLocaleString()} Trips Completed`
                        : 'All Teams Synchronized'}
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Tribute Message & Action Controls */}
            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.85 }}
              className="mt-5 text-sm sm:text-[15px] text-blue-100/80 max-w-xl leading-relaxed"
            >
              Every batching plant, transit mixer operator, and unloading point team stayed synchronized round the clock to conquer this milestone safely and on schedule.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 1.0 }}
              className="mt-6 flex flex-wrap items-center justify-center gap-3"
            >
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-6 py-2.5 text-sm font-semibold text-white bg-adani-spectrum hover:brightness-110 rounded-md shadow-[0_10px_30px_rgba(11,116,176,0.45)] transition-all flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Enter Control Workspace</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onReplay}
                className="min-h-[44px] px-5 py-2.5 text-sm font-medium text-sky-100 bg-white/10 hover:bg-white/18 border border-white/20 rounded-md transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Replay Fireworks</span>
              </button>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 1.35 }}
              className="mt-4 text-[11px] text-sky-200/50"
            >
              Tap anywhere on the canvas to launch celebratory bursts
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
