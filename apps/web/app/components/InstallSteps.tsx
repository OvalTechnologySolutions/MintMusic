export function InstallSteps({ ios, className }: { ios: boolean; className: string }) {
  return <ol className={className}>
    {ios ? <>
      <li><span>Open <strong>mintmusic.ai</strong> in Safari.</span></li>
      <li><span>Tap <strong>Share</strong> <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"
        style={{ display: 'inline', verticalAlign: '-4px', color: 'var(--mint-secondary)' }}>
        <path d="M12 15V2m-4 4 4-4 4 4M6 10H4v11h16V10h-2" />
      </svg>. If it’s hidden, tap <strong>More (•••)</strong> first.</span></li>
      <li><span>Scroll down and tap <strong>Add to Home Screen</strong>.</span></li>
      <li><span>Turn on <strong>Open as Web App</strong> if shown. Edit the name if you like, then tap <strong>Add</strong>.</span></li>
    </> : <>
      <li><span>Open <strong>mintmusic.ai</strong> in Chrome.</span></li>
      <li><span>Tap the <strong>⋮</strong> menu, then <strong>Add to Home screen</strong> or <strong>Install app</strong>.</span></li>
      <li><span>Tap <strong>Install</strong> or <strong>Add</strong> to confirm.</span></li>
    </>}
  </ol>;
}
