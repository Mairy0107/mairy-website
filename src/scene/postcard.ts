/** 在本地日历上取日期，避免午夜附近的明信片被标为前一天。 */
function localDate(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

/** 同步复制刚完成后处理的画面，异步编码 PNG，不长期保留 WebGL 绘图缓冲。 */
export async function savePostcard(frame: HTMLCanvasElement, signal: AbortSignal, now = new Date()): Promise<void> {
  const card = document.createElement('canvas');
  card.width = frame.width;
  card.height = frame.height;
  const ctx = card.getContext('2d');
  if (!ctx || !card.width || !card.height) throw new Error('无法读取明信片画面');
  ctx.drawImage(frame, 0, 0);
  const date = localDate(now);
  const size = Math.min(card.width, card.height) / 39;
  ctx.translate(size, card.height - size * 4.5);
  ctx.fillStyle = 'rgba(255, 250, 233, 0.94)';
  ctx.fillRect(0, 0, size * 9, size * 3.5);
  ctx.fillStyle = '#377e70';
  ctx.fillRect(0, 0, size * 9, size * 0.16);
  ctx.font = 'bold ' + size + 'px "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#244b48';
  ctx.fillText('街角便利店', size * 0.7, size * 1.65);
  ctx.font = size * 0.67 + 'px sans-serif';
  ctx.fillText('Mairy   ·   ' + date, size * 0.72, size * 2.82);
  const blob = await new Promise<Blob | null>((resolve) => card.toBlob(resolve, 'image/png'));
  if (signal.aborted) return;
  if (!blob) throw new Error('明信片编码失败');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = '街角便利店-' + date + '.png';
  try {
    link.click();
  } finally {
    // 留给浏览器启动下载的时间，随后释放图片。
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}
