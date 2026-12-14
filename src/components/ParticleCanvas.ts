import { AnimationEffect } from '../types/studio';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  rotation: number;
  rotSpeed: number;
  kind: 'circle' | 'rect' | 'heart' | 'star' | 'balloon' | 'spark';
}

const CELEBRATION_COLORS = ['#F3D27A', '#EC4899', '#38BDF8', '#A855F7', '#F43F5E', '#34D399', '#FFFFFF'];

export class ParticleCanvasController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private burstParticles: Particle[] = [];
  private rafId: number | null = null;
  private effect: AnimationEffect = 'sparkles';
  private accentColor = '#D4AF37';
  private width = 0;
  private height = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D context unavailable');
    this.ctx = context;
    this.syncSize();
    this.resizeObserver = new ResizeObserver(() => this.syncSize());
    if (canvas.parentElement) {
      this.resizeObserver.observe(canvas.parentElement);
    }
    this.startLoop();
  }

  public setEffect(effect: AnimationEffect, accentColor = '#D4AF37'): void {
    this.effect = effect;
    this.accentColor = accentColor;
    this.particles = [];
  }

  public triggerCelebrationBurst(kind: 'confetti' | 'fireworks' | 'hearts' = 'confetti'): void {
    const cx = this.width * (0.3 + Math.random() * 0.4);
    const cy = this.height * (0.25 + Math.random() * 0.35);
    const count = kind === 'fireworks' ? 75 : 55;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
      const speed = 2.2 + Math.random() * 5.8;
      this.burstParticles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (kind === 'confetti' ? 2.5 : 0.8),
        size: kind === 'hearts' ? 8 + Math.random() * 5 : 4 + Math.random() * 5,
        color: CELEBRATION_COLORS[i % CELEBRATION_COLORS.length],
        alpha: 1,
        life: 0,
        maxLife: 85 + Math.random() * 55,
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.2,
        kind: kind === 'hearts' ? 'heart' : kind === 'fireworks' ? 'spark' : 'rect',
      });
    }
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
  }

  private syncSize(): void {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(100, w);
    this.height = Math.max(100, h);
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private spawnAmbient(): void {
    const maxCount =
      this.effect === 'none'
        ? 0
        : this.effect === 'fireworks'
        ? 38
        : this.effect === 'floatingBalloons'
        ? 14
        : 32;

    if (this.particles.length >= maxCount) return;

    const palette = [this.accentColor, '#F8FAFC', '#F472B6', '#FBBF24', '#60A5FA'];
    const color = palette[Math.floor(Math.random() * palette.length)];

    if (this.effect === 'sparkles' || this.effect === 'particles') {
      this.particles.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        vx: (Math.random() - 0.5) * 0.35,
        vy: -0.25 - Math.random() * 0.4,
        size: 1.5 + Math.random() * 2.5,
        color,
        alpha: 0.2 + Math.random() * 0.65,
        life: 0,
        maxLife: 130 + Math.random() * 120,
        rotation: 0,
        rotSpeed: 0,
        kind: this.effect === 'sparkles' ? 'star' : 'circle',
      });
    } else if (this.effect === 'confetti') {
      this.particles.push({
        x: Math.random() * this.width,
        y: -12,
        vx: (Math.random() - 0.5) * 1.4,
        vy: 1.2 + Math.random() * 1.8,
        size: 5 + Math.random() * 5,
        color: CELEBRATION_COLORS[Math.floor(Math.random() * CELEBRATION_COLORS.length)],
        alpha: 0.85,
        life: 0,
        maxLife: 320,
        rotation: Math.random() * Math.PI,
        rotSpeed: (Math.random() - 0.5) * 0.12,
        kind: 'rect',
      });
    } else if (this.effect === 'fallingHearts') {
      this.particles.push({
        x: Math.random() * this.width,
        y: -16,
        vx: Math.sin(Math.random() * 6) * 0.5,
        vy: 0.9 + Math.random() * 1.1,
        size: 7 + Math.random() * 6,
        color: Math.random() > 0.35 ? '#F43F5E' : '#F472B6',
        alpha: 0.72,
        life: 0,
        maxLife: 340,
        rotation: 0,
        rotSpeed: 0.01,
        kind: 'heart',
      });
    } else if (this.effect === 'floatingBalloons') {
      this.particles.push({
        x: Math.random() * this.width,
        y: this.height + 30,
        vx: (Math.random() - 0.5) * 0.45,
        vy: -0.8 - Math.random() * 0.8,
        size: 14 + Math.random() * 9,
        color: CELEBRATION_COLORS[Math.floor(Math.random() * CELEBRATION_COLORS.length)],
        alpha: 0.55,
        life: 0,
        maxLife: 450,
        rotation: 0,
        rotSpeed: 0,
        kind: 'balloon',
      });
    } else if (this.effect === 'starRain' || this.effect === 'snowfall') {
      this.particles.push({
        x: Math.random() * this.width,
        y: -10,
        vx: this.effect === 'starRain' ? 0.6 : (Math.random() - 0.5) * 0.5,
        vy: this.effect === 'starRain' ? 2.4 + Math.random() * 1.8 : 0.8 + Math.random() * 1.0,
        size: this.effect === 'starRain' ? 3 + Math.random() * 3 : 2 + Math.random() * 3,
        color: this.effect === 'starRain' ? '#FDE68A' : '#FFFFFF',
        alpha: 0.75,
        life: 0,
        maxLife: 280,
        rotation: 0,
        rotSpeed: 0.04,
        kind: this.effect === 'starRain' ? 'star' : 'circle',
      });
    } else if (this.effect === 'fireworks') {
      if (Math.random() < 0.04) {
        this.triggerCelebrationBurst('fireworks');
      }
    }
  }

  private drawParticle(p: Particle, opacityMul = 1): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha * opacityMul));
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation);
    ctx.fillStyle = p.color;

    if (p.kind === 'circle' || p.kind === 'spark') {
      ctx.beginPath();
      ctx.arc(0, 0, p.size, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'rect') {
      ctx.fillRect(-p.size / 2, -p.size * 0.35, p.size, p.size * 0.7);
    } else if (p.kind === 'star') {
      const spikes = 4;
      const outer = p.size * 1.6;
      const inner = p.size * 0.5;
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const a = (i * Math.PI) / spikes;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
    } else if (p.kind === 'heart') {
      const s = p.size * 0.55;
      ctx.beginPath();
      ctx.moveTo(0, s);
      ctx.bezierCurveTo(-s * 2, -s * 0.4, -s, -s * 2.1, 0, -s * 0.7);
      ctx.bezierCurveTo(s, -s * 2.1, s * 2, -s * 0.4, 0, s);
      ctx.fill();
    } else if (p.kind === 'balloon') {
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size * 0.78, p.size, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, p.size);
      ctx.quadraticCurveTo(4, p.size + 14, -2, p.size + 28);
      ctx.stroke();
    }
    ctx.restore();
  }

  private startLoop(): void {
    const tick = () => {
      this.ctx.clearRect(0, 0, this.width, this.height);
      if (this.effect !== 'none') {
        this.spawnAmbient();
      }

      this.particles = this.particles.filter((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.rotSpeed;
        p.life += 1;
        const fade = p.life > p.maxLife * 0.8 ? 1 - (p.life - p.maxLife * 0.8) / (p.maxLife * 0.2) : 1;
        this.drawParticle(p, fade);
        return p.life < p.maxLife && p.y < this.height + 50 && p.y > -60;
      });

      this.burstParticles = this.burstParticles.filter((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.08;
        p.vx *= 0.985;
        p.rotation += p.rotSpeed;
        p.life += 1;
        const fade = 1 - p.life / p.maxLife;
        this.drawParticle(p, fade);
        return p.life < p.maxLife;
      });

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
}
