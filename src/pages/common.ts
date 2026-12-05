import { SHEET } from '../physics';

/** 俯视 2D 冰道(回放页用):x 横向,z 纵向 */
export function drawSheetTopDown(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): { px: (x: number) => number; pz: (z: number) => number } {
  const margin = 14;
  const scale = Math.min((w - margin * 2) / SHEET.width, (h - margin * 2) / SHEET.length);
  const ox = w / 2;
  const oy = margin;
  const px = (x: number) => ox + x * scale;
  const pz = (z: number) => oy + z * scale;

  ctx.fillStyle = '#d7ecf7';
  ctx.fillRect(px(-SHEET.width / 2), pz(0), SHEET.width * scale, SHEET.length * scale);

  const rings: [number, string][] = [
    [SHEET.houseRadius, '#2f6fb2'],
    [1.22, '#eef6fb'],
    [0.61, '#c23b3b'],
    [0.15, '#eef6fb'],
  ];
  for (const [r, c] of rings) {
    ctx.beginPath();
    ctx.arc(px(0), pz(SHEET.teeZ), r * scale, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  }
  ctx.fillStyle = '#c23b3b';
  ctx.fillRect(px(-SHEET.width / 2), pz(SHEET.hogZ) - 2, SHEET.width * scale, 4);
  ctx.strokeStyle = 'rgba(60,90,110,0.7)';
  ctx.beginPath();
  ctx.moveTo(px(0), pz(0));
  ctx.lineTo(px(0), pz(SHEET.length));
  ctx.stroke();
  return { px, pz };
}

/** 侧视条带(刷冰页用):z 横向 0..length */
export function drawSheetSide(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): { pz: (z: number) => number; zAt: (px: number) => number } {
  const margin = 20;
  const pz = (z: number) => margin + (z / SHEET.length) * (w - margin * 2);
  const zAt = (pix: number) => ((pix - margin) / (w - margin * 2)) * SHEET.length;

  ctx.fillStyle = '#d7ecf7';
  ctx.fillRect(margin, h * 0.3, w - margin * 2, h * 0.4);
  ctx.strokeStyle = '#23405a';
  ctx.strokeRect(margin, h * 0.3, w - margin * 2, h * 0.4);
  // 刻度
  ctx.fillStyle = '#5b7a90';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  for (let z = 0; z <= SHEET.length; z += 4) {
    ctx.fillRect(pz(z), h * 0.3 - 4, 1, 4);
    ctx.fillText(`${z}m`, pz(z), h * 0.3 - 8);
  }
  // 标记起踏线/圆心
  ctx.fillStyle = '#c23b3b';
  ctx.fillRect(pz(SHEET.hogZ) - 1, h * 0.3, 2, h * 0.4);
  ctx.fillStyle = '#2f6fb2';
  ctx.beginPath();
  ctx.arc(pz(SHEET.teeZ), h * 0.5, 6, 0, Math.PI * 2);
  ctx.fill();
  return { pz, zAt };
}
