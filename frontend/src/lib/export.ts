// CSV and PDF export utilities
import { csvText } from '../../convex/csv';
import { esc } from '../features/cart/cartExport';

export function exportCSV(rows: Record<string, any>[], filename: string) {
  if (rows.length === 0) return;
  const headers = [...new Set(rows.flatMap(r => Object.keys(r)))]; // rows can have different extra fields
  const blob = new Blob([csvText(headers, rows.map(row => headers.map(h => row[h])))], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportPDF(title: string, headers: string[], rows: string[][], filename: string) {
  const style = `
    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 20px; }
    h1 { font-size: 18px; margin-bottom: 4px; }
    .meta { font-size: 11px; color: #666; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #1a2a4a; color: #fff; padding: 8px 10px; text-align: left; font-size: 11px; }
    td { padding: 7px 10px; border-bottom: 1px solid #e5e7eb; font-size: 11px; }
    tr:nth-child(even) td { background: #f9fafb; }
  `;
  const tHead = `<tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr>`;
  const tBody = rows.map(r => `<tr>${r.map(c => `<td>${esc(String(c ?? ''))}</td>`).join('')}</tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${style}</style></head>
  <body><h1>${esc(title)}</h1><div class="meta">Exported ${new Date().toLocaleString()} · ${rows.length} records</div>
  <table><thead>${tHead}</thead><tbody>${tBody}</tbody></table></body></html>`;
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.write(html);
  win.document.close();
  win.focus();
  win.print();
}
