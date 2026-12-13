import { useState } from 'react';
import { Modal } from './ui';
import { COLUMNS, DEFAULT_PRESET, exportWorkbook, KIND_LABEL, loadPresets, savePresets, type Preset, type SheetConf } from '../lib/exportSheet';
import { useStore } from '../lib/store';

const copy = (p: Preset): Preset => JSON.parse(JSON.stringify(p)) as Preset;

/**
 * Export to Excel: tick the sheets you want, click columns to add them (in the order you click) or take them off,
 * rename sheets, and save the whole set-up as a preset for one-click exports later.
 */
export default function ExportDialog({ onClose }: { onClose: () => void }) {
  const { data, ix, say } = useStore();
  const [presets, setPresets] = useState<Preset[]>(loadPresets);
  const [p, setP] = useState<Preset>(() => copy(loadPresets()[0] ?? DEFAULT_PRESET));
  const [busy, setBusy] = useState('');
  const [saveAs, setSaveAs] = useState('');
  const setSheet = (i: number, patch: Partial<SheetConf>) => setP({ ...p, sheets: p.sheets.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const toggleCol = (i: number, c: string) => { const cols = p.sheets[i].columns; setSheet(i, { columns: cols.includes(c) ? cols.filter((x) => x !== c) : [...cols, c] }); };
  const keep = (list: Preset[]) => { setPresets(list); savePresets(list); };

  async function run() {
    setBusy('Building…');
    try { await exportWorkbook(data, ix, p, setBusy); say('Exported'); onClose(); }
    catch (e) { say((e as Error).message); } finally { setBusy(''); }
  }
  return (
    <Modal title="Export to Excel" onClose={onClose} wide>
      <div className="row" style={{ marginTop: -6, marginBottom: 12 }}>
        <select className="select" aria-label="Preset" value={presets.findIndex((x) => x.name === p.name)} onChange={(e) => { const i = Number(e.target.value); setP(copy(i >= 0 ? presets[i] : DEFAULT_PRESET)); }}>
          <option value={-1}>{DEFAULT_PRESET.name} (default)</option>
          {presets.map((x, i) => <option key={x.name} value={i}>{x.name}</option>)}
        </select>
        {presets.some((x) => x.name === p.name) && <button className="btn sm ghost" onClick={() => { keep(presets.filter((x) => x.name !== p.name)); setP(copy(DEFAULT_PRESET)); }}>Delete preset</button>}
        <span className="spacer" />
        <input className="input" placeholder="Save these settings as…" value={saveAs} onChange={(e) => setSaveAs(e.target.value)} style={{ width: 200 }} />
        <button className="btn sm" disabled={!saveAs.trim()} onClick={() => { const np = { ...copy(p), name: saveAs.trim() }; keep([np, ...presets.filter((x) => x.name !== np.name)]); setP(np); setSaveAs(''); say(`Saved “${np.name}”`); }}>Save preset</button>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>Click a column to add it to the end; click a gold one to take it off. The numbers are the order in the file.</p>
      <div className="export-sheets">
        {p.sheets.map((s, i) => (
          <div key={s.kind} className={`export-sheet${s.on ? '' : ' off'}`}>
            <div className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={s.on} onChange={(e) => setSheet(i, { on: e.target.checked })} aria-label={`Include ${s.name}`} />
              <input className="input" value={s.name} onChange={(e) => setSheet(i, { name: e.target.value })} aria-label="Sheet name" style={{ width: 200, fontWeight: 600 }} />
              <span className="small muted">{KIND_LABEL[s.kind]}</span>
            </div>
            {s.on && <div className="export-cols">
              {COLUMNS[s.kind].map((c) => { const n = s.columns.indexOf(c); return (
                <button key={c} type="button" className={`chip${n >= 0 ? ' on' : ''}`} onClick={() => toggleCol(i, c)}>{n >= 0 && <span className="num" style={{ opacity: .7, marginRight: 4 }}>{n + 1}</span>}{c}</button>); })}
            </div>}
          </div>
        ))}
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn ghost" onClick={() => setP({ ...copy(DEFAULT_PRESET), name: p.name })}>Reset to the default layout</button>
        <span className="spacer" />{busy && <span className="small muted">{busy}</span>}
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!!busy || !p.sheets.some((s) => s.on && s.columns.length)} onClick={() => void run()}>Export</button>
      </div>
    </Modal>
  );
}
