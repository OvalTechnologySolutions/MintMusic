import Link from 'next/link';

export function AlphaNotice() {
  return <aside className="alpha-disclaimer" aria-label="Private alpha">
    <p>Private alpha · No real charges<br />Test data may reset. Keep your originals.</p>
    <details>
      <summary>Alpha disclaimer</summary>
      <div>
        <p><strong>Test funds only.</strong> Subscriptions and purchases are simulated. Wallet balances have no cash value. There are no withdrawals, royalties or payouts during the alpha.</p>
        <p><strong>Keep a backup.</strong> Features may change or stop working. We may reset profiles, collections, uploads and balances without warning.</p>
        <p><strong>Share with care.</strong> Only upload music and artwork you have permission to share. Collectors can download full songs with test funds. Anyone with a valid gift link can listen. Keep private recordings offline.</p>
        <p><strong>Found a problem?</strong> Use Alpha feedback in Account. Leave out personal information, passwords and payment details.</p>
        <p><Link href="/privacy">Privacy policy</Link> · <Link href="/terms">Terms of service</Link></p>
      </div>
    </details>
  </aside>;
}
