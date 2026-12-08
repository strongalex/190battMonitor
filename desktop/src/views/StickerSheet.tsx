// Battery stickers, fifteen to a letter page, printed or saved as a PDF.
// Print on full-sheet sticker paper and cut along the dashed lines.
import { useState } from 'react';
import { Sticker } from '../components/Sticker';
import { Battery } from '../lib/health';
import { pit, PitState } from '../lib/pit';

const PER_PAGE = 15;

export function StickerSheet({ state, ids, onClose }: { state: PitState; ids: number[]; onClose: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const batteries = ids.map((id) => state.catalog.find((b) => b.id === id)).filter((b): b is Battery => !!b);
  const pages = Array.from({ length: Math.ceil(batteries.length / PER_PAGE) }, (_, k) => batteries.slice(k * PER_PAGE, (k + 1) * PER_PAGE));

  const markPrinted = () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const b of batteries) pit.updateBattery(b.id, { sticker: today });
  };
  const print = () => {
    window.print();
    markPrinted();
  };
  const savePdf = async () => {
    const shell = window.pitShell;
    if (!shell?.savePdf) return print();
    const path = await shell.savePdf(`Battery stickers ${new Date().toISOString().slice(0, 10)}`);
    if (path) markPrinted();
    setNote(path ? `Saved to ${path}` : null);
  };

  return (
    <div className="report">
      <div className="report-bar no-print">
        <b>Battery stickers</b>
        <span className="muted">{note ?? `${batteries.length} sticker${batteries.length === 1 ? '' : 's'}, 1 7/8 inches square. Print at actual size on sticker paper and cut along the dashed lines.`}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn primary" disabled={!batteries.length} onClick={() => void savePdf()}>Save as PDF</button>
        <button type="button" className="btn" disabled={!batteries.length} onClick={print}>Print</button>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      {pages.map((page, k) => (
        <div className="sticker-page" key={k}>
          {page.map((b) => <Sticker key={b.id} battery={b} />)}
        </div>
      ))}
      {!batteries.length && <div className="sticker-page empty-note">No batteries picked.</div>}
    </div>
  );
}
