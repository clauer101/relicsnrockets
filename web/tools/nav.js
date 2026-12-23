/**
 * Dev Tools Navigation Bar
 * Include this script in any tool page to get a shared navigation bar.
 */
(function () {
  // ── Auth Guard ──────────────────────────────────────────────────────────────
  const GAMESERVER = window.location.origin;

  function decodeJwtPayload(token) {
    try {
      const part = token.split('.')[1];
      return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    } catch { return null; }
  }

  function isAuthorized() {
    const token = localStorage.getItem('e3_jwt_token');
    if (!token) return false;
    const payload = decodeJwtPayload(token);
    if (!payload) return false;
    if (payload.exp && payload.exp < Date.now() / 1000) return false;
    return true;
  }

  if (!isAuthorized()) {
    window.location.replace('/#login');
    return;
  }
  // ────────────────────────────────────────────────────────────────────────────

  const TOOLS = [
    { name: '🏠 Index',        href: 'index.html' },
    // Helpers
    { name: '📊 Status',       href: 'status.html' },
    { name: '🗄️ Database',    href: 'database.html' },
    { name: '🗓 Season',       href: 'season.html' },
    { name: '🌍 Global Map',   href: 'global-map.html' },
    { name: '🏞 Terrain',      href: 'terrain-designer.html' },
    { name: '📈 Runtime Stats', href: 'runtime-stats.html' },
    { name: '📡 Telemetry',    href: 'telemetry.html' },
    // Economy
    { name: '⚡ Effects',      href: 'effects.html' },
    { name: '⚙ Game Settings', href: 'game-settings.html' },
    { name: '✨ Artifacts',    href: 'artifacts.html' },
    { name: '🏆 Trophies',    href: 'trophies.html' },
    { name: '🏆 Trophy Config', href: 'trophy-config.html' },
    { name: '👑 Rulers',       href: 'rulers.html' },
    { name: '🎛️ Sigmoid',     href: 'sigmoid_tuner.html' },
    { name: '👑📈 Ruler Curve', href: 'sigmoid.html' },
    { name: '⏱ Effort',       href: 'effort-tuner.html' },
    { name: '🐾 Critters',     href: 'critters.html' },
    // Battle/Balancing
    { name: '⚖ Balance',      href: 'balance.html' },
    { name: '📐 Balance Matrix', href: 'balance-matrix.html' },
    { name: '🌊 AI Waves',     href: 'ai-waves.html' },
    { name: '🤖 AI Generator', href: 'ai_generator.html' },
    { name: '⚔ AI Army',      href: 'send-ai-army.html' },
    { name: '📊 Battle Log',   href: 'ai-battle-log.html' },    
    { name: '⚔ Sim Map',      href: 'sim-map.html' },
    { name: '🗺 Maps',         href: 'map-overview.html' },
    { name: '📊 Scatter',      href: 'critter-scatter.html' },
    { name: '📏 Critter Scale', href: 'critter-scale.html' },
  ];

  const current = window.location.pathname.split('/').pop() || 'index.html';

  const style = document.createElement('style');
  style.textContent = `
    #dev-nav {
      position: fixed; top: 0; left: 0; right: 0; z-index: 9999;
      background: #0d1117; border-bottom: 1px solid #30363d;
      display: flex; align-items: center; gap: 0;
      padding: 0 12px; height: 38px;
      font-family: 'JetBrains Mono', 'Fira Code', 'Consolas', monospace;
      font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.5);
      overflow-x: auto; overflow-y: hidden;
      -webkit-overflow-scrolling: touch;
    }
    #dev-nav .nav-brand {
      color: #58a6ff; font-weight: bold; margin-right: 8px;
      white-space: nowrap; padding-right: 12px;
      border-right: 1px solid #30363d;
    }
    #dev-nav a {
      color: #8b949e; text-decoration: none;
      padding: 0 10px; height: 38px; display: flex; align-items: center;
      border-bottom: 2px solid transparent;
      transition: color 0.15s, border-color 0.15s;
      white-space: nowrap;
    }
    #dev-nav a:hover { color: #c9d1d9; }
    #dev-nav a.active { color: #58a6ff; border-bottom-color: #58a6ff; }
    body { padding-top: 38px !important; }
  `;
  document.head.appendChild(style);

  const nav = document.createElement('nav');
  nav.id = 'dev-nav';

  const brand = document.createElement('span');
  brand.className = 'nav-brand';
  brand.textContent = '🔧 Dev Tools';
  nav.appendChild(brand);

  TOOLS.forEach(function (tool) {
    const a = document.createElement('a');
    a.href = tool.href;
    a.textContent = tool.name;
    if (tool.href === current) a.classList.add('active');
    nav.appendChild(a);
  });

  function mount() { document.body.prepend(nav); }
  if (document.body) { mount(); }
  else { document.addEventListener('DOMContentLoaded', mount); }
})();
