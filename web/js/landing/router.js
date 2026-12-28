/**
 * Hash router of the signed-out landing page (login, sign-up, password reset).
 *
 * Each view module must export:
 *   {
 *     id:    string,            // route name (used in hash)
 *     title: string,            // page title
 *     init:  (container) => void,  // build DOM (called once)
 *     enter: () => void,        // called on every navigation to this view
 *     leave: () => void,        // called when navigating away
 *   }
 *
 * Usage:
 *   const router = new Router(containerEl, state);
 *   router.register(loginView);
 *   router.start();                // reads current hash, activates view
 *   router.navigate('signup');  // programmatic navigation
 */

class Router {
  /**
   * @param {HTMLElement} container  DOM element where views are rendered
   * @param {import('../state.js').StateStore} state
   */
  constructor(container, state) {
    this._container = container;
    this._state = state;
    /** @type {Map<string, object>} route id → view module */
    this._views = new Map();
    /** @type {Map<string, HTMLElement>} route id → view DOM element */
    this._viewElements = new Map();
    /** @type {string|null} */
    this._activeViewId = null;
    /** @type {string} default route when hash is empty */
    this.defaultRoute = 'login';

    /** @type {string|null} route the user wanted before auth redirect */
    this.pendingRoute = null;
    /** @type {string[]} routes that don't require auth */
    this.publicRoutes = ['login', 'signup', 'reset-password'];

    this._onHashChange = this._onHashChange.bind(this);
  }

  /**
   * Register a view module.
   * @param {object} view
   */
  register(view) {
    this._views.set(view.id, view);

    // Create a wrapper div for this view (hidden by default)
    const el = document.createElement('div');
    el.id = `view-${view.id}`;
    el.className = 'view';
    el.style.display = 'none';
    this._container.appendChild(el);
    this._viewElements.set(view.id, el);

    // Let the view build its DOM structure
    view.init(el);
  }

  /**
   * Start listening to hash changes and activate current route.
   */
  start() {
    window.addEventListener('hashchange', this._onHashChange);
    this._onHashChange();
  }

  /**
   * Stop listening.
   */
  stop() {
    window.removeEventListener('hashchange', this._onHashChange);
  }

  /**
   * Navigate to a route programmatically.
   * @param {string} viewId
   */
  navigate(viewId) {
    window.location.hash = `#${viewId}`;
  }

  /**
   * Get the current route id from the hash.
   * @returns {string}
   */
  currentRoute() {
    const hash = window.location.hash.replace('#', '');
    // Support parameterized routes like #reset-password/<token>
    const slashIdx = hash.indexOf('/');
    return (slashIdx > 0 ? hash.substring(0, slashIdx) : hash) || this.defaultRoute;
  }

  /**
   * Get the parameter portion of a parameterized route (e.g. the token of #reset-password/<token>).
   * @returns {string|null}
   */
  routeParam() {
    const hash = window.location.hash.replace('#', '');
    const slashIdx = hash.indexOf('/');
    return slashIdx > 0 ? hash.substring(slashIdx + 1) : null;
  }

  _onHashChange() {
    const routeId = this.currentRoute();

    // Auth guard: redirect to login if not authenticated
    if (!this.publicRoutes.includes(routeId) && !this._state.auth.authenticated) {
      this.pendingRoute = routeId;
      this.navigate('login');
      return;
    }

    // Signed in on the landing page: #status is the signal that signed_out.js reloads on
    if (routeId === 'login' && this._state.auth.authenticated) {
      this.navigate('status');
      return;
    }

    this._activateView(routeId);
  }

  /**
   * @param {string} viewId
   */
  _activateView(viewId) {
    if (!this._views.has(viewId)) {
      console.warn(`[Router] unknown route: ${viewId}`);
      this.navigate(this.defaultRoute);
      return;
    }

    // Leave current view
    if (this._activeViewId && this._activeViewId !== viewId) {
      const prev = this._views.get(this._activeViewId);
      const prevEl = this._viewElements.get(this._activeViewId);
      if (prev && prevEl) {
        prevEl.style.display = 'none';
        prev.leave();
      }
    }

    // Hide all views that are not the target (guards against init() overwriting display:none)
    this._viewElements.forEach((el, id) => {
      if (id !== viewId) el.style.display = 'none';
    });

    // Enter new view
    const view = this._views.get(viewId);
    const el = this._viewElements.get(viewId);
    el.style.display = '';
    this._activeViewId = viewId;
    document.title = viewId === 'login'
      ? "Relics'n'Rockets – Free Multiplayer Tower Defense Browser Game"
      : `Relics'n'Rockets — ${view.title}`;
    document.body.classList.add('view-login');
    view.enter();

  }
}

export { Router };
