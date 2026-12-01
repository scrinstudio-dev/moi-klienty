/*
 * Простые графики на SVG без библиотек.
 * Цвета задаются CSS-классами (chart-bar, chart-text …), поэтому графики корректны и в тёмной теме.
 */
(function (MK) {
  'use strict';
  const { esc } = MK.utils;

  const W = 340; // ширина системы координат; на экране SVG растягивается на всю ширину

  function empty(text) {
    return `<div class="chart-empty">${esc(text || 'Нет данных за период')}</div>`;
  }

  /*
   * Вертикальные столбцы.
   * labels — подписи под столбцами, values — числа, fmt — формат подписи над столбцом,
   * highlight — индекс выделенного столбца (например, текущий месяц).
   */
  function barChart({ labels, values, fmt = String, highlight = -1, title = '' }) {
    if (!values.length || values.every((v) => !v)) return empty();
    const H = 170;
    const top = 20;
    const bottom = 24;
    const plotH = H - top - bottom;
    const max = Math.max(...values, 1);
    const n = values.length;
    const slot = W / n;
    const bw = Math.min(34, slot * 0.66);
    let bars = '';
    values.forEach((v, i) => {
      const h = v > 0 ? Math.max(2, (v / max) * plotH) : 0;
      const x = i * slot + (slot - bw) / 2;
      const y = top + plotH - h;
      const cx = i * slot + slot / 2;
      bars += `<rect class="chart-bar${i === highlight ? ' chart-bar-hl' : ''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3"><title>${esc(labels[i])}: ${esc(fmt(v))}</title></rect>`;
      if (v > 0) bars += `<text class="chart-value" x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${esc(fmt(v))}</text>`;
      bars += `<text class="chart-label" x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle">${esc(labels[i])}</text>`;
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
      <line class="chart-axis" x1="0" y1="${top + plotH + 0.5}" x2="${W}" y2="${top + plotH + 0.5}"/>
      ${bars}
    </svg>`;
  }

  // Горизонтальные столбцы (например, популярные услуги)
  function hBarChart({ labels, values, fmt = String, title = '' }) {
    if (!values.length || values.every((v) => !v)) return empty();
    const rowH = 30;
    const labelW = 110;
    const valueW = 92;
    const H = values.length * rowH + 4;
    const max = Math.max(...values, 1);
    const plotW = W - labelW - valueW;
    let rows = '';
    values.forEach((v, i) => {
      const y = i * rowH + 4;
      const w = v > 0 ? Math.max(2, (v / max) * plotW) : 0;
      const label = labels[i].length > 15 ? labels[i].slice(0, 14) + '…' : labels[i];
      rows += `<text class="chart-label chart-label-left" x="0" y="${y + 17}">${esc(label)}<title>${esc(labels[i])}</title></text>`;
      rows += `<rect class="chart-bar" x="${labelW}" y="${y + 4}" width="${w.toFixed(1)}" height="${rowH - 10}" rx="3"/>`;
      rows += `<text class="chart-value" x="${(labelW + w + 6).toFixed(1)}" y="${y + 18}">${esc(fmt(v, i))}</text>`;
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${rows}</svg>`;
  }

  MK.charts = { barChart, hBarChart, empty };
})(window.MK = window.MK || {});
