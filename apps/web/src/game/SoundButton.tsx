/** Turns the table's sounds on and off. */
export function SoundButton({ isOn, onChange }: { isOn: boolean; onChange: (isOn: boolean) => void }) {
  const label = isOn ? 'Turn sound off' : 'Turn sound on';
  return (
    <button type="button" className="quiet icon" aria-label={label} title={label} onClick={() => onChange(!isOn)}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
        <path d={isOn ? 'M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12' : 'm16 9.5 5 5m0-5-5 5'} />
      </svg>
    </button>
  );
}
