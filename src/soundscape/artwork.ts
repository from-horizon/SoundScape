
export { variants, variantFor } from "./cassette-variants.ts";
export function navIcon(name: string) {
  const paths: Record<string,string> = {
    'cover-view': '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M7 16l4-5 3 3 3-4M7 7h3"/>',
    'deck-view': '<rect x="2" y="4" width="20" height="16" rx="3"/><circle cx="10" cy="12" r="5"/><circle cx="10" cy="12" r="1"/><path d="M18 7v7l-2 3"/>',
    'deck-skin': '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
    'dock-side': '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16m4-11 3 3-3 3"/>',
    theme: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
    pause: '<path d="M8 6v12M16 6v12" stroke-width="3.5"/>',
    play: '<path d="m8 5 12 7-12 7z" fill="currentColor" stroke-width="1.5"/>',
    previous: '<path d="M5 5v14M18 6.5 8.5 12l9.5 5.5z"/>',
    next: '<path d="M19 5v14M6 6.5l9.5 5.5L6 17.5z"/>',
    'mode-order': '<path d="M4 7h14m0 0-3-3m3 3-3 3M4 17h14m0 0-3-3m3 3-3 3"/>',
    'mode-repeat-all': '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/>',
    'mode-repeat-one': '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/><path d="M11 10.5l1.3-.9V15" stroke-width="1.7"/>',
    'mode-shuffle': '<path d="M16 4h4v4M4 18l5.5-5.5M14.5 9.5 20 4M16 20h4v-4M4 6l16 14"/>',
    'volume-high': '<path d="M4 9.5h4l4.5-4v13L8 14.5H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>',
    'volume-low': '<path d="M4 9.5h4l4.5-4v13L8 14.5H4z"/><path d="M16 9.5a3.5 3.5 0 0 1 0 5"/>',
    'volume-muted': '<path d="M4 9.5h4l4.5-4v13L8 14.5H4z"/><path d="m16 9.5 5 5m0-5-5 5"/>',
    'sort-asc': '<path d="M8 6v12m0-12-3 3m3-3 3 3M14 9h6M14 13h4M14 17h2"/>',
    'sort-desc': '<path d="M8 18V6m0 12-3-3m3 3 3-3M14 7h6M14 11h4M14 15h2"/>',
    heart: '<path d="M12 20.4 4.8 13.5a4.6 4.6 0 0 1 6.5-6.5L12 7.7l.7-.7a4.6 4.6 0 0 1 6.5 6.5z"/>',
    'heart-filled': '<path d="M12 20.4 4.8 13.5a4.6 4.6 0 0 1 6.5-6.5L12 7.7l.7-.7a4.6 4.6 0 0 1 6.5 6.5z" fill="currentColor"/>',
    'play-next': '<path d="M4 6h12M4 11h9M4 16h6M16 11l5 3.5-5 3.5z"/>',
    'folder-open': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    enqueue: '<path d="M4 6h12M4 11h8M4 16h6m7-3v8m-4-4h8"/>',
    add: '<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M12 8v8m-4-4h8"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    albums: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M7 9a6 6 0 0 1 3-3"/>',
    playlists: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8" cy="11" r="2.5"/><circle cx="16" cy="11" r="2.5"/><path d="m7 19 1-4h8l1 4"/>',
    playing: '<path class="frequency" d="M5 9v6m5-10v14m5-11v8"/><path d="m19 16 3 2-3 2z"/>',
    history: '<path d="M4 8a9 9 0 1 1-1 6M3 3v6h6m3-2v5l3 2"/>',
    queue: '<path d="M4 5h16M4 10h16M4 15h7M4 20h7"/><path d="m15 14 6 4-6 4z"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
}
export function turntable(theme: string) {
 return `<div class="turntable" data-theme="porcelain" role="img" aria-label="瓷白机芯唱机，随实际播放状态转动"><svg viewBox="0 0 480 480" aria-hidden="true"><defs><linearGradient id="acrylic" x2="1" y2="1"><stop stop-color="#fff" stop-opacity=".65"/><stop offset=".5" stop-color="#c7cbd9" stop-opacity=".14"/><stop offset="1" stop-color="#fff" stop-opacity=".48"/></linearGradient><radialGradient id="disc-material"><stop stop-color="var(--disc-core)"/><stop offset=".4" stop-color="var(--disc-color)" stop-opacity=".7"/><stop offset=".88" stop-color="var(--disc-color)" stop-opacity=".94"/><stop offset="1" stop-color="var(--disc-edge)" stop-opacity=".65"/></radialGradient><linearGradient id="metal"><stop stop-color="#777c87"/><stop offset=".3" stop-color="#f7f7fb"/><stop offset=".6" stop-color="#9ba0aa"/><stop offset="1" stop-color="#40434b"/></linearGradient><linearGradient id="reflection"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
 <rect class="deck-base" x="18" y="18" width="444" height="444" rx="26" fill="url(#acrylic)" stroke="#fff" stroke-opacity=".7" stroke-width="2"/><rect x="26" y="26" width="428" height="428" rx="20" fill="none" stroke="#9296a5" stroke-opacity=".4"/>
 <path d="M56 91V414H385M402 130V398H340" fill="none" stroke="#9a9da7" stroke-opacity=".45" stroke-width="3"/><rect x="47" y="48" width="75" height="34" rx="8" fill="url(#metal)"/><circle cx="57" cy="65" r="12" fill="#646873" stroke="#c8cbd2"/><circle cx="57" cy="65" r="3" fill="#272a32"/><rect x="399" y="76" width="30" height="93" rx="5" fill="#282b35"/>${Array.from({length:7},(_,i)=>`<path d="M404 ${86+i*10}h20" stroke="#696d77"/>`).join('')}
 <circle cx="222" cy="233" r="181" fill="url(#metal)" opacity=".45"/>
 <g class="disc-rotor"><circle cx="222" cy="233" r="177" fill="url(#disc-material)" stroke="var(--disc-edge)" stroke-width="2"/>${Array.from({length:25},(_,i)=>`<circle cx="222" cy="233" r="${77+i*3.8}" fill="none" stroke="var(--groove)" stroke-opacity=".18" stroke-width=".65"/>`).join('')}<circle cx="222" cy="233" r="70" fill="#24242b"/><circle cx="222" cy="233" r="46" fill="#303238" stroke="#64676D" stroke-width=".8"/><text x="222" y="211" fill="#E7E7DF" font-size="8.5" letter-spacing="1.4" text-anchor="middle">SOUNDSCAPE</text><text x="222" y="258" fill="#C3C5BF" font-size="7" letter-spacing="1.1" text-anchor="middle">SIDE A / 33⅓</text><circle cx="222" cy="233" r="12" fill="url(#metal)"/><circle cx="222" cy="233" r="4" fill="#222"/></g>
 <path d="M96 112A176 176 0 0 1 350 112L222 233Z" fill="url(#reflection)" opacity=".5"/>
 <g class="tonearm"><circle cx="414" cy="183" r="22" fill="url(#metal)"/><circle cx="414" cy="183" r="11" fill="#31343c"/><path d="M414 183v135l-30 70" fill="none" stroke="#444853" stroke-width="10"/><path d="M412 183v135l-30 70" fill="none" stroke="url(#metal)" stroke-width="6"/><path d="m376 375 19 8-13 29-19-8z" fill="#242630"/><path d="m368 407-5 9" stroke="#b8b9c5" stroke-width="2"/></g>
 <rect x="57" y="416" width="78" height="20" rx="5" fill="url(#metal)"/><circle cx="73" cy="426" r="4" class="deck-led"/><text x="341" y="439" fill="#6e707b" font-size="9" letter-spacing="2">SOUNDSCAPE</text>
 ${[[39,39],[441,39],[39,441],[441,441]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="7" fill="url(#metal)"/><path d="m${x-3} ${y+3} 6-6" stroke="#646773"/>`).join('')}</svg></div>`;
}

