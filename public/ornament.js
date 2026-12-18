(function () {
  let counter = 0;

  function buildOrnamentSVG(photoUrl, uid) {
    const id = uid || `o${++counter}`;
    return `
<svg class="ornament-svg" viewBox="0 0 100 220" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="rim-${id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff6cf"/>
      <stop offset="0.28" stop-color="#f6cd5e"/>
      <stop offset="0.55" stop-color="#b97f12"/>
      <stop offset="0.78" stop-color="#ffe9a3"/>
      <stop offset="1" stop-color="#9a6508"/>
    </linearGradient>
    <linearGradient id="cap-${id}" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#8a5a06"/>
      <stop offset="0.35" stop-color="#ffe9a3"/>
      <stop offset="0.6" stop-color="#e0a82a"/>
      <stop offset="1" stop-color="#7c4f05"/>
    </linearGradient>
    <radialGradient id="glass-${id}" cx="0.34" cy="0.28" r="0.85">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.6"/>
      <stop offset="0.3" stop-color="#ffffff" stop-opacity="0.12"/>
      <stop offset="0.72" stop-color="#000000" stop-opacity="0.1"/>
      <stop offset="1" stop-color="#000000" stop-opacity="0.55"/>
    </radialGradient>
    <clipPath id="clip-${id}">
      <circle cx="50" cy="158" r="42"/>
    </clipPath>
  </defs>
  <path d="M50 0 C 45 26, 55 70, 50 99" fill="none" stroke="#e9c46a" stroke-width="1.7" stroke-linecap="round"/>
  <circle cx="50" cy="104" r="5" fill="none" stroke="url(#rim-${id})" stroke-width="2.6"/>
  <path d="M36 113 Q50 105 64 113 L58 128 Q50 132 42 128 Z" fill="url(#cap-${id})" stroke="#7c4f05" stroke-width="0.8"/>
  <line x1="43" y1="114.5" x2="57" y2="114.5" stroke="#fff3c4" stroke-width="1.2" opacity="0.7"/>
  <circle cx="50" cy="158" r="47" fill="url(#rim-${id})"/>
  <image href="${photoUrl}" x="8" y="116" width="84" height="84" preserveAspectRatio="xMidYMid slice" clip-path="url(#clip-${id})"/>
  <circle cx="50" cy="158" r="42" fill="none" stroke="#000000" stroke-opacity="0.4" stroke-width="2.2"/>
  <circle cx="50" cy="158" r="44.8" fill="none" stroke="url(#rim-${id})" stroke-width="4.4"/>
  <circle cx="50" cy="158" r="42" fill="url(#glass-${id})"/>
  <ellipse cx="34" cy="136" rx="15" ry="7" transform="rotate(-32 34 136)" fill="#ffffff" opacity="0.4"/>
  <circle cx="66" cy="180" r="4" fill="#ffffff" opacity="0.12"/>
</svg>`.trim();
  }

  window.buildOrnamentSVG = buildOrnamentSVG;
})();
