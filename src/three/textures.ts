/** 程序化生成的 canvas 纹理：冰面（含点冰颗粒状态）、花岗岩壶身、文字标签 */
import * as THREE from 'three';
import type { IceCondition } from '../sim/types';

/** 冰面纹理：底色随冰温微调，点冰颗粒数量/大小随冰况变化 */
export function makeIceTexture(ice: IceCondition): THREE.CanvasTexture {
  const W = 512;
  const H = 2048; // 对应冰面 4.75m × 45.72m，纵向更高分辨率
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // 冰温色调：越冷越偏蓝白，越暖越偏灰白
  const warm = clamp01((ice.tempC + 12) / 10); // -12 -> 0, -2 -> 1
  const top = mixColor([236, 244, 252], [232, 231, 226], warm);
  const bottom = mixColor([226, 238, 250], [224, 223, 218], warm);
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, `rgb(${top.join(',')})`);
  grad.addColorStop(1, `rgb(${bottom.join(',')})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 冰面纵向机刷细纹（resurfacer 痕迹）
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * W;
    ctx.strokeStyle = i % 2 ? '#9fb8d8' : '#ffffff';
    ctx.lineWidth = 1 + Math.random() * 2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + (Math.random() - 0.5) * 20, H);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 点冰颗粒：密度控制数量，大小控制半径（视觉上适度夸张以便训练观察）
  const count = Math.floor(900 + ice.pebbleDensity * 3200);
  const baseR = 0.7 + ice.pebbleSize * 2.1;
  for (let i = 0; i < count; i++) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    const r = baseR * (0.5 + Math.random() * 0.9);
    const light = Math.random() < 0.5;
    ctx.fillStyle = light
      ? `rgba(255,255,255,${0.10 + Math.random() * 0.16})`
      : `rgba(110,140,180,${0.06 + Math.random() * 0.14})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 少量冰面反光斑
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    const r = 20 + Math.random() * 60;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.05)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 花岗岩壶身纹理（灰底 + 黑白矿物斑点） */
export function makeGraniteTexture(): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#8b909a';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 5200; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const r = Math.random() * 1.6 + 0.3;
    const v = Math.random();
    ctx.fillStyle =
      v < 0.33 ? `rgba(40,44,52,${0.25 + Math.random() * 0.4})`
      : v < 0.66 ? `rgba(200,205,214,${0.2 + Math.random() * 0.35})`
      : `rgba(120,126,138,${0.3 + Math.random() * 0.3})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  return tex;
}

/** 文字标签精灵（场地标线标注） */
export function makeTextSprite(text: string, color = '#dbeafe', scale = 1): THREE.Sprite {
  const W = 512;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  ctx.font = 'bold 56px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(8,15,30,0.85)';
  ctx.strokeText(text, W / 2, H / 2 + 4);
  ctx.fillStyle = color;
  ctx.fillText(text, W / 2, H / 2 + 4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.6 * scale, 0.65 * scale, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function mixColor(a: number[], b: number[], t: number): number[] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}
