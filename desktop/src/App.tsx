import { useEffect, useState } from 'react';
import { Icon } from './components/ui';
import { Logo } from './components/Logo';
import { pit, usePit } from './lib/pit';
import { BatteriesView } from './views/BatteriesView';
import { HistoryView } from './views/HistoryView';
import { MonitorView } from './views/MonitorView';
import { OrderView } from './views/OrderView';
import { RackView } from './views/RackView';
import { TvView } from './views/TvView';
import { CardsView } from './views/CardsView';
import { MilestoneToasts } from './components/MilestoneToasts';
import { ReportView } from './views/ReportView';
import { StickerSheet } from './views/StickerSheet';
import { planStore } from './lib/planStore';
import { load, save } from './lib/storage';

type Page = 'rack' | 'order' | 'batteries' | 'cards' | 'history' | 'monitor' | 'tv';
const PAGE_IDS: Page[] = ['rack', 'order', 'batteries', 'cards', 'history', 'monitor', 'tv'];

const PAGES: { id: Page; label: string; icon: string }[] = [
  { id: 'rack', label: 'Rack', icon: 'rack' },
  { id: 'order', label: 'Match Order', icon: 'order' },
  { id: 'batteries', label: 'Batteries', icon: 'battery' },
  { id: 'cards', label: 'Cards', icon: 'cards' },
  { id: 'history', label: 'History', icon: 'history' },
  { id: 'monitor', label: 'Monitor', icon: 'monitor' },
  { id: 'tv', label: 'TV Mode', icon: 'tv' },
];

function Welcome() {
  const state = usePit();
  return (
    <div className="welcome">
      <Logo size={96} charge title="Gompei Power" className="welcome-logo" />
      <h1>Gompei Power</h1>
      <p>
        Plug the charge monitor into this computer to see the rack live, say which battery is in which bay, and set the order for today's matches.
        The rack keeps working on its own when you unplug.
      </p>
      <div className="row">
        <button type="button" className="btn primary" disabled={state.conn === 'connecting'} onClick={() => void pit.connect(true)}>
          <Icon name="usb" size={14} />{state.conn === 'connecting' ? 'Connecting…' : 'Connect to the monitor'}
        </button>
        <button type="button" className="btn" onClick={() => void pit.connectDemo()}>Try the demo rack</button>
      </div>
    </div>
  );
}

export function App() {
  const state = usePit();
  // the app reopens on the tab it was on, so a restart at the event lands back on TV mode
  const [page, setPageState] = useState<Page>(() => {
    const saved = load<Page>('pit190.page', 'rack');
    return PAGE_IDS.includes(saved) ? saved : 'rack';
  });
  const setPage = (p: Page) => {
    setPageState(p);
    save('pit190.page', p);
  };
  const [note, setNote] = useState<string | null>(null);
  const [report, setReport] = useState(false);
  const [stickers, setStickers] = useState<number[] | null>(null);

  // pick the monitor and the event back up on launch, and the monitor whenever it is plugged in
  useEffect(() => {
    void pit.connect(false);
    void planStore.resume();
    if (!pit.serialSupported) return;
    const onPlug = () => void pit.connect(false);
    navigator.serial.addEventListener('connect', onPlug);
    return () => navigator.serial.removeEventListener('connect', onPlug);
  }, []);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(t);
  }, [note]);

  const everConnected = state.bays.some((b) => b !== null);
  const connLabel = state.conn === 'connecting' ? 'Connecting…' : state.conn === 'on' ? (state.demo ? 'Demo rack' : 'Connected') : 'Not connected';
  const connSub = state.conn === 'on' ? (state.demo ? 'Nothing here is real' : `Firmware ${state.status?.fw ?? ''}`) : state.conn === 'off' ? 'The rack runs on its own' : state.portLabel;

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">
          <Logo size={36} className="brand-logo" />
          <div>
            <div className="brand-name">Gompei Power</div>
            <div className="brand-sub">FRC Team 190</div>
          </div>
        </div>
        {PAGES.map((p) => (
          <button type="button" key={p.id} className={`nav-item${page === p.id ? ' active' : ''}`} aria-current={page === p.id ? 'page' : undefined} onClick={() => setPage(p.id)}>
            <Icon name={p.icon} />
            {p.label}
            {p.id === 'order' && state.order.items.length > 0 && <span className="count">{state.order.items.filter((i) => !i.used).length}</span>}
            {p.id === 'batteries' && state.catalog.length > 0 && <span className="count">{state.catalog.filter((b) => !b.retired).length}</span>}
          </button>
        ))}
        <div className="sidebar-space" />
        <div className="conn">
          <div className="conn-row">
            <span className={`conn-dot${state.conn === 'on' ? (state.demo ? ' demo' : ' on') : state.conn === 'connecting' ? ' busy' : ''}`} />
            <span className="conn-title">{connLabel}</span>
          </div>
          <div className="conn-sub">{connSub}</div>
          <div className="conn-actions">
            {state.conn === 'off'
              ? <button type="button" className="btn primary" onClick={() => void pit.connect(true)}>Connect</button>
              : <button type="button" className="btn" onClick={() => void pit.disconnect()}>{state.demo ? 'Leave demo' : 'Disconnect'}</button>}
          </div>
        </div>
      </nav>

      <main className="main">
        {page === 'tv' ? <TvView state={state} /> : (
        <div className="view">
          {page === 'rack' && (everConnected || state.conn !== 'off' ? <RackView state={state} /> : <Welcome />)}
          {page === 'order' && <OrderView state={state} />}
          {page === 'batteries' && <BatteriesView state={state} onReport={() => setReport(true)} onStickers={setStickers} />}
          {page === 'cards' && <CardsView state={state} />}
          {page === 'history' && <HistoryView state={state} notify={setNote} />}
          {page === 'monitor' && <MonitorView state={state} />}
        </div>
        )}
      </main>

      {report && <ReportView state={state} onClose={() => setReport(false)} />}
      {stickers && <StickerSheet state={state} ids={stickers} onClose={() => setStickers(null)} />}

      {state.portChoices && (
        <div className="scrim" role="dialog" aria-label="Choose a port">
          <div className="sheet">
            <h2>Choose the monitor</h2>
            <div className="muted">It shows up as a USB serial port. If you are not sure which, unplug it and see which one goes away.</div>
            <div className="list">
              {state.portChoices.length === 0 && <div className="empty-note">No serial ports found. Check the USB cable.</div>}
              {state.portChoices.map((p) => (
                <button type="button" className="item" key={p.portId} onClick={() => pit.choosePort(p.portId)}>
                  <Icon name="usb" />
                  <div className="who">
                    <div className="name">{p.displayName || p.portName || 'Serial port'}</div>
                    <div className="where">{[p.displayName ? p.portName : '', p.vendorId && `USB ${p.vendorId}:${p.productId}`].filter(Boolean).join(' · ') || 'Serial port'}</div>
                  </div>
                </button>
              ))}
            </div>
            <div className="sheet-actions">
              <button type="button" className="btn" onClick={() => pit.choosePort('')}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      <MilestoneToasts state={state} onOpen={() => setPage('cards')} />

      {(state.error || note) && (
        <div className={`toast${state.error ? '' : ' good'}`} role="status">
          <span className="dot" />
          <span>{state.error ?? note}</span>
          <button type="button" className="btn small quiet" onClick={() => { pit.clearError(); setNote(null); }}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
