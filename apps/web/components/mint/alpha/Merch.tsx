const icons = {
  'T-shirt': 'M8 3 2 6l2 5 3-1v11h10V10l3 1 2-5-6-3a4 4 0 0 1-8 0Z',
  Hoodie: 'M8 6a4 4 0 0 1 8 0l4 3 2 10-4 1-2-8v9H8v-9l-2 8-4-1L4 9l4-3 4 3 4-3M11 10v2m2-2v2m-4 6 1-3h4l1 3',
  Pants: 'M6 3h12l2 18h-6l-2-11-2 11H4L6 3Zm0 3h12m-6 0v2',
  Shoes: 'M3 7h4l4 4 8 2q3 1 3 4v2H2v-5l1-7Zm-1 9h20m-11-5-2 2m5-1-2 2',
  Beanie: 'M4 15V12a8 8 0 0 1 16 0v3M3 15h18v5H3zM12 4q-4 4-3 11m3-11q4 4 3 11M6 17v1m3-1v1m3-1v1m3-1v1m3-1v1',
  CD: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-5-3L6 6m2 5L5 9m10 6 3 3m-2-5 3 2',
  Vinyl: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm-4 0h.1M5 12a7 7 0 0 1 7-7m7 7a7 7 0 0 1-7 7',
  'USB music card': 'M2 5h15v14H2ZM17 8h5v8h-5m2-6v1m0 2v1M6 14v-4l6-1v4M6 14H4m8-1h-2',
  'USB-C music card': 'M2 5h15v14H2ZM17 9h2a3 3 0 1 1 0 6h-2m0-3h3M6 14v-4l6-1v4M6 14H4m8-1h-2',
  Cassette: 'M2 5h20v14H2Zm4 14 2-4h8l2 4M8 8a2 2 0 1 0 0 4 2 2 0 1 0 0-4h8a2 2 0 1 1 0 4H8',
  Apparel: 'M10 6a2 2 0 1 1 2 2v2L2 16v2h20v-2l-10-6',
  'Other merch': 'M3 7l9-4 9 4v10l-9 4-9-4ZM3 7l9 4 9-4m-9 4v10',
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.45" strokeLinejoin="round" strokeLinecap="round"><path d={icons[name]} /></svg>;
}

export function MerchIcon({ body }: { body: string }) {
  const name = body.split(' · ').at(-3) ?? '';
  return <Icon name={Object.hasOwn(icons, name) ? name as keyof typeof icons : 'Other merch'} />;
}

export function MerchFormats() {
  return <fieldset className="merch-formats"><legend>Format</legend>
    {(Object.keys(icons) as (keyof typeof icons)[]).map(name => <label key={name}>
      <input type="radio" name="format" value={name} defaultChecked={name === 'Vinyl'} required />
      <Icon name={name} />{name}
    </label>)}
  </fieldset>;
}
