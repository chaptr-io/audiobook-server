(function () {
  var themes = {
    'oled-black': { mode: 'dark', bg: '#000000', fg: '#fafafa' },
    'warm-stone': { mode: 'dark', bg: '#0c0a09', fg: '#f5f5f4' },
    'graphite': { mode: 'dark', bg: '#121214', fg: '#f4f4f5' },
    'gunmetal': { mode: 'dark', bg: '#16191d', fg: '#f1f5f9' },
    'ash-amber': { mode: 'dark', bg: '#1c1d20', fg: '#f3f4f6' },
    'midnight-blue': { mode: 'dark', bg: '#070d19', fg: '#f1f5f9' },
    'deep-forest': { mode: 'dark', bg: '#07110d', fg: '#ecfdf5' },
    'nordic-frost': { mode: 'dark', bg: '#141923', fg: '#eceff4' },
    'velvet-plum': { mode: 'dark', bg: '#110b18', fg: '#f5f0ff' },
    'crimson-study': { mode: 'dark', bg: '#140b0c', fg: '#fdf2f4' },
    'sunset-copper': { mode: 'dark', bg: '#120e0b', fg: '#fcf6f0' },
    'slate-dusk': { mode: 'dark', bg: '#262b36', fg: '#f1f5f9' },
    'warm-taupe': { mode: 'dark', bg: '#2c2623', fg: '#f5f0eb' },
    'overcast': { mode: 'light', bg: '#dce1e8', fg: '#161f2c' },
    'sandstone': { mode: 'light', bg: '#e5ddd0', fg: '#272018' },
    'warm-paper': { mode: 'light', bg: '#f7f2e8', fg: '#29231d' },
    'clean-light': { mode: 'light', bg: '#f4f6fa', fg: '#0f172a' },
    'sage-mist': { mode: 'light', bg: '#f1f5f2', fg: '#13241d' },
    'rose-quartz': { mode: 'light', bg: '#faf3f4', fg: '#2b171d' },
    'lavender-cloud': { mode: 'light', bg: '#f4f1fa', fg: '#211833' },
    'coastal-breeze': { mode: 'light', bg: '#eff6f9', fg: '#0f2530' },
    'solarized-cream': { mode: 'light', bg: '#f5eedc', fg: '#223036' },
    'nordic-snow': { mode: 'light', bg: '#eef1f6', fg: '#1e293b' },
    'dracula': { mode: 'dark', bg: '#282a36', fg: '#f8f8f2' },
    'tokyo-night': { mode: 'dark', bg: '#1a1b26', fg: '#c0caf5' },
    'catppuccin-mocha': { mode: 'dark', bg: '#1e1e2e', fg: '#cdd6f4' },
    'gruvbox-dark': { mode: 'dark', bg: '#282828', fg: '#ebdbb2' },
    'one-dark': { mode: 'dark', bg: '#21252b', fg: '#d7dae0' },
    'monokai-pro': { mode: 'dark', bg: '#221f22', fg: '#fcfcfa' },
    'solarized-dark': { mode: 'dark', bg: '#002b36', fg: '#eee8d5' },
    'github-dark': { mode: 'dark', bg: '#0d1117', fg: '#e6edf3' },
    'rose-pine': { mode: 'dark', bg: '#191724', fg: '#e0def4' },
    'kanagawa': { mode: 'dark', bg: '#1f1f28', fg: '#dcd7ba' },
    'vscode-dark': { mode: 'dark', bg: '#181818', fg: '#d4d4d4' },
    'phosphor-terminal': { mode: 'dark', bg: '#080c08', fg: '#d8f5d8' },
    'catppuccin-latte': { mode: 'light', bg: '#eff1f5', fg: '#4c4f69' },
    'gruvbox-light': { mode: 'light', bg: '#f2e5bc', fg: '#3c3836' },
    'github-light': { mode: 'light', bg: '#f6f8fa', fg: '#1f2328' },
    'rose-pine-dawn': { mode: 'light', bg: '#faf4ed', fg: '#575279' },
    'synthwave-84': { mode: 'dark', bg: '#1a102b', fg: '#f5ebff' },
    'cyberpunk': { mode: 'dark', bg: '#0b0c14', fg: '#f2f5ff' },
    'pipboy-amber': { mode: 'dark', bg: '#120d05', fg: '#ffcf70' },
    'matrix': { mode: 'dark', bg: '#030804', fg: '#d4ffe0' },
    'gameboy-dmg': { mode: 'light', bg: '#cadc9f', fg: '#0f380f' },
    'vaporwave': { mode: 'light', bg: '#f7ecff', fg: '#2d1b4e' },
    'espresso': { mode: 'dark', bg: '#140e0b', fg: '#f5ebe4' },
    'kyoto-dusk': { mode: 'dark', bg: '#12131f', fg: '#f2f0ec' },
    'ocean-abyss': { mode: 'dark', bg: '#06111a', fg: '#e6f4fa' },
    'autumn-library': { mode: 'light', bg: '#f5ede0', fg: '#332418' },
    'matcha': { mode: 'light', bg: '#f2f5eb', fg: '#1f2e1c' },
    'desert-mirage': { mode: 'light', bg: '#f7efe6', fg: '#3b261d' },
    'nord': { mode: 'dark', bg: '#2e3440', fg: '#eceff4' },
    'everforest-dark': { mode: 'dark', bg: '#272e33', fg: '#d3c6aa' },
    'ayu-mirage': { mode: 'dark', bg: '#1f2430', fg: '#cbccc6' },
    'catppuccin-macchiato': { mode: 'dark', bg: '#24273a', fg: '#cad3f5' },
    'everforest-light': { mode: 'light', bg: '#fdf6e3', fg: '#5c6a72' },
    'flexoki-light': { mode: 'light', bg: '#fffcf0', fg: '#100f0f' },
    'walkman-sport': { mode: 'light', bg: '#f7d94c', fg: '#1c1b18' },
    'hifi-vinyl': { mode: 'dark', bg: '#16110d', fg: '#f4eadc' },
    'teenage-op1': { mode: 'light', bg: '#f0f0ec', fg: '#1b1c1e' },
    'eink-paper': { mode: 'light', bg: '#f4f3ef', fg: '#141414' },
    'blueprint': { mode: 'dark', bg: '#0c2340', fg: '#eef6ff' },
    'risograph': { mode: 'light', bg: '#faf6ef', fg: '#1d2754' },
    'chalkboard': { mode: 'dark', bg: '#1b2b24', fg: '#f2f5f0' },
    'manuscript': { mode: 'light', bg: '#f3ead8', fg: '#2e1a18' },
    'lcars': { mode: 'dark', bg: '#050508', fg: '#f5f2eb' },
    'nostromo': { mode: 'dark', bg: '#06110e', fg: '#d6f5ea' },
    'arrakis': { mode: 'dark', bg: '#120d09', fg: '#f5eadb' },
    'ghibli-meadow': { mode: 'light', bg: '#f3f7ee', fg: '#223026' },
    'oled-pitch': { mode: 'dark', bg: '#000000', fg: '#fafafa' },
    'high-contrast-dark': { mode: 'dark', bg: '#000000', fg: '#ffffff' },
    'high-contrast-light': { mode: 'light', bg: '#ffffff', fg: '#000000' },
    'cupertino-light': { mode: 'light', bg: '#f5f5f7', fg: '#1d1d1f' },
    'cupertino-dark': { mode: 'dark', bg: '#1c1c1e', fg: '#f5f5f7' },
    'space-black': { mode: 'dark', bg: '#0d0d0f', fg: '#f5f5f7' },
    'mac-aqua': { mode: 'light', bg: '#eef3f8', fg: '#1a2330' },
    'ipod-classic': { mode: 'light', bg: '#f4f5f7', fg: '#1b1f24' },
    'mac-classic': { mode: 'light', bg: '#e6e5df', fg: '#141413' },
    'paperback': { mode: 'light', bg: '#f6efe2', fg: '#1f1a16' },
    'art-deco': { mode: 'dark', bg: '#0b1412', fg: '#f5efe2' },
    'bauhaus': { mode: 'light', bg: '#f2f0ea', fg: '#141414' },
    'braun': { mode: 'light', bg: '#e6e5e0', fg: '#1c1c1a' },
    'thinkpad': { mode: 'dark', bg: '#111214', fg: '#f2f2f3' },
    'analog-synth': { mode: 'dark', bg: '#191411', fg: '#f4ece3' },
    'nothing-glyph': { mode: 'dark', bg: '#09090a', fg: '#f5f5f7' },
    'night-vision': { mode: 'dark', bg: '#000000', fg: '#e05a5a' },
    'fireside': { mode: 'dark', bg: '#170e0b', fg: '#f8efe8' },
    'aurora': { mode: 'dark', bg: '#09131f', fg: '#ebf5ff' },
    'rainy-cafe': { mode: 'dark', bg: '#181d24', fg: '#edf1f5' },
    'win95': { mode: 'light', bg: '#c0c0c0', fg: '#0a0a0a' },
    'commodore': { mode: 'dark', bg: '#1a1852', fg: '#b8c4ff' },
    'teletext': { mode: 'dark', bg: '#050507', fg: '#f7f7fa' },
    'flexoki-dark': { mode: 'dark', bg: '#100f0f', fg: '#cecdc3' },
    'tokyo-night-day': { mode: 'light', bg: '#e1e2e7', fg: '#3760bf' },
    'fog': { mode: 'light', bg: '#e5e7ea', fg: '#181a1d' },
    'concrete': { mode: 'light', bg: '#d4d4d2', fg: '#1c1c1a' },
    'pewter': { mode: 'dark', bg: '#262729', fg: '#f2f2f3' },
    'basalt': { mode: 'dark', bg: '#1e1e1c', fg: '#f3f2ee' },
    'oat-milk': { mode: 'light', bg: '#e8dfd1', fg: '#2b221a' },
    'caramel-latte': { mode: 'light', bg: '#e2d2be', fg: '#2c1e14' },
    'kraft-paper': { mode: 'light', bg: '#d9c5a9', fg: '#261b12' },
    'mocha-suede': { mode: 'dark', bg: '#362a22', fg: '#f7efe8' },
    'sepia': { mode: 'light', bg: '#ebe0c9', fg: '#382819' },
    'mushroom': { mode: 'light', bg: '#dcd6ce', fg: '#24201c' },
    'chai-cream': { mode: 'light', bg: '#e7d9c4', fg: '#2b1e14' },
    'biscuit': { mode: 'light', bg: '#e6d3b1', fg: '#2a1f12' },
    'adobe-clay': { mode: 'light', bg: '#e4cfc2', fg: '#2b1a14' },
    'safari-khaki': { mode: 'light', bg: '#dad2be', fg: '#212218' },
    'raw-linen': { mode: 'light', bg: '#e3dccf', fg: '#23201b' },
    'toffee': { mode: 'light', bg: '#cfb495', fg: '#24170c' },
    'almond-milk': { mode: 'light', bg: '#e9dfd5', fg: '#29211d' },
    'starlight': { mode: 'light', bg: '#eae5dc', fg: '#1d1b18' },
    'natural-titanium': { mode: 'light', bg: '#d9d6cf', fg: '#1b1b19' },
    'desert-titanium': { mode: 'light', bg: '#e3d7c7', fg: '#241d16' },
    'space-gray': { mode: 'dark', bg: '#24262a', fg: '#f2f3f5' },
    'midnight-aluminum': { mode: 'dark', bg: '#101521', fg: '#eff4ff' },
    'bondi-blue': { mode: 'light', bg: '#e6f2f4', fg: '#102429' },
  };
  try {
    var saved = window.localStorage.getItem('audiobook_visual_theme');
    var isCustom = saved === 'custom' || (saved && saved.indexOf('custom:') === 0);
    var defaultId =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'teenage-op1'
        : 'warm-stone';
    var id = isCustom ? 'custom' : (saved && themes[saved] ? saved : defaultId);
    var t = themes[id];
    if (isCustom) {
      var rawCustom = window.localStorage.getItem('audiobook_custom_visual_theme');
      var parsedCustom = rawCustom ? JSON.parse(rawCustom) : null;
      if (
        parsedCustom &&
        (parsedCustom.mode === 'dark' || parsedCustom.mode === 'light') &&
        typeof parsedCustom.bg === 'string' &&
        typeof parsedCustom.text === 'string'
      ) {
        t = { mode: parsedCustom.mode, bg: parsedCustom.bg, fg: parsedCustom.text };
      } else {
        t = { mode: 'dark', bg: '#0c0a09', fg: '#f5f5f4' };
      }
    }
    var root = document.documentElement;
    root.dataset.theme = id;
    root.classList.toggle('dark', t.mode === 'dark');
    root.classList.toggle('light', t.mode === 'light');
    root.style.colorScheme = t.mode;
    root.style.backgroundColor = t.bg;
    root.style.color = t.fg;
    root.style.setProperty('--theme-bg', t.bg);
    root.style.setProperty('--theme-fg', t.fg);
    var savedAccent2 = window.localStorage.getItem('audiobook_visual_theme_accent2');
    if (savedAccent2 && /^#[0-9a-fA-F]{6}$/.test(savedAccent2)) {
      root.style.setProperty('--theme-accent-2', savedAccent2);
    }
    if (isCustom) {
      var appliedCustomVars = false;
      try {
        var rawCustomVars = window.localStorage.getItem('audiobook_custom_visual_theme_vars');
        var parsedCustomVars = rawCustomVars ? JSON.parse(rawCustomVars) : null;
        if (parsedCustomVars && typeof parsedCustomVars === 'object') {
          var varKeys = Object.keys(parsedCustomVars);
          for (var i = 0; i < varKeys.length; i++) {
            var k = varKeys[i];
            if (k.indexOf('--') === 0 && typeof parsedCustomVars[k] === 'string') {
              root.style.setProperty(k, parsedCustomVars[k]);
              appliedCustomVars = true;
            }
          }
        }
      } catch (e) {}
      if (!appliedCustomVars && parsedCustom) {
        if (typeof parsedCustom.bg === 'string') root.style.setProperty('--color-stone-950', parsedCustom.bg);
        if (typeof parsedCustom.surface === 'string') root.style.setProperty('--color-stone-900', parsedCustom.surface);
        if (typeof parsedCustom.border === 'string') root.style.setProperty('--color-stone-800', parsedCustom.border);
        if (typeof parsedCustom.text === 'string') root.style.setProperty('--color-stone-100', parsedCustom.text);
        if (typeof parsedCustom.muted === 'string') root.style.setProperty('--color-stone-400', parsedCustom.muted);
      }
    } else if (id !== 'warm-stone' && id !== 'oled-black' && id !== 'teenage-op1') {
      try {
        var rawBuiltin = window.localStorage.getItem('audiobook_builtin_visual_theme_css');
        var parsedBuiltin = rawBuiltin ? JSON.parse(rawBuiltin) : null;
        if (
          parsedBuiltin &&
          parsedBuiltin.id === id &&
          typeof parsedBuiltin.css === 'string' &&
          parsedBuiltin.css.length > 0
        ) {
          var styleEl = document.createElement('style');
          styleEl.id = 'audiobook-builtin-theme-vars';
          styleEl.textContent = 'html[data-theme="' + id + '"]{' + parsedBuiltin.css + '}';
          (document.head || root).appendChild(styleEl);
        }
      } catch (e) {}
    }
    var rawStyle = window.localStorage.getItem('audiobook_visual_theme_style');
    var globalStyle = rawStyle ? JSON.parse(rawStyle) : null;
    var customStyle = parsedCustom && parsedCustom.style && typeof parsedCustom.style === 'object' ? parsedCustom.style : null;
    var mergedStyle = Object.assign({}, globalStyle || {}, customStyle || {});
    if (customStyle && customStyle.borders !== undefined && customStyle.borderStrength === undefined) {
      delete mergedStyle.borderStrength;
    }
    if (customStyle && customStyle.shadows !== undefined && customStyle.shadowStrength === undefined) {
      delete mergedStyle.shadowStrength;
    }
    var rawBMode = mergedStyle.borders !== undefined ? mergedStyle.borders : 'subtle';
    var bStrength =
      typeof mergedStyle.borderStrength === 'number'
        ? mergedStyle.borderStrength
        : rawBMode === 'none'
          ? 0
          : rawBMode === 'subtle'
            ? 50
            : 100;
    var bMode = bStrength <= 0 ? 'none' : rawBMode;
    if (bMode === 'subtle' || bMode === 'minimal' || bMode === 'none') {
      root.dataset.borders = bMode;
    }
    var borderOverrides =
      mergedStyle.borderOverrides && typeof mergedStyle.borderOverrides === 'object'
        ? mergedStyle.borderOverrides
        : null;
    var borderComponentMap = [
      ['cards', 'borderCards'],
      ['panels', 'borderPanels'],
      ['inputs', 'borderInputs'],
      ['modals', 'borderModals'],
      ['popovers', 'borderPopovers'],
      ['headers', 'borderHeaders'],
      ['sidebar', 'borderSidebar'],
    ];
    for (var bi = 0; bi < borderComponentMap.length; bi++) {
      var bKey = borderComponentMap[bi][0];
      var bDatasetKey = borderComponentMap[bi][1];
      var bOverride = borderOverrides ? borderOverrides[bKey] : undefined;
      var bDefault =
        bMode === 'none'
          ? 'none'
          : bMode === 'default'
            ? 'default'
            : bMode === 'minimal'
              ? bKey === 'inputs' || bKey === 'modals' || bKey === 'popovers'
                ? 'default'
                : 'none'
              : bKey === 'headers' || bKey === 'sidebar'
                ? 'none'
                : 'subtle';
      var bResolved =
        bOverride === 'none' || bOverride === 'subtle' || bOverride === 'default'
          ? bOverride
          : bDefault;
      if (bResolved === 'none' || bResolved === 'subtle') {
        root.dataset[bDatasetKey] = bResolved;
      }
    }
    if ((bMode === 'default' || bMode === 'subtle') && bStrength !== 100) {
      root.dataset.borderStrength = 'custom';
      if (bStrength < 100) {
        var pct = Math.max(8, Math.min(99, Math.round(bStrength)));
        var strongPct = Math.min(100, Math.round(pct * 1.15));
        root.style.setProperty(
          '--theme-border-override',
          'color-mix(in oklab, var(--color-stone-800) ' + pct + '%, transparent)'
        );
        root.style.setProperty(
          '--theme-border-override-strong',
          'color-mix(in oklab, var(--color-stone-700) ' + strongPct + '%, transparent)'
        );
      } else {
        var boostPct = Math.min(60, Math.round((bStrength - 100) * 1.1));
        root.style.setProperty(
          '--theme-border-override',
          'color-mix(in oklab, var(--color-stone-800), var(--color-stone-500) ' + boostPct + '%)'
        );
        root.style.setProperty(
          '--theme-border-override-strong',
          'color-mix(in oklab, var(--color-stone-700), var(--color-stone-400) ' + boostPct + '%)'
        );
      }
    }
    var toolbarOverride =
      mergedStyle.shadowOverrides &&
      typeof mergedStyle.shadowOverrides === 'object' &&
      mergedStyle.shadowOverrides.toolbars &&
      typeof mergedStyle.shadowOverrides.toolbars === 'object'
        ? mergedStyle.shadowOverrides.toolbars
        : null;
    var rawSMode =
      toolbarOverride && toolbarOverride.shadows !== undefined
        ? toolbarOverride.shadows
        : mergedStyle.shadows !== undefined
          ? mergedStyle.shadows
          : 'subtle';
    var sStrength =
      toolbarOverride && typeof toolbarOverride.shadowStrength === 'number'
        ? toolbarOverride.shadowStrength
        : toolbarOverride && toolbarOverride.shadows !== undefined
          ? rawSMode === 'none'
            ? 0
            : rawSMode === 'subtle'
              ? 45
              : rawSMode === 'dramatic'
                ? 165
                : 100
          : typeof mergedStyle.shadowStrength === 'number'
            ? mergedStyle.shadowStrength
            : rawSMode === 'none'
              ? 0
              : rawSMode === 'subtle'
                ? 45
                : rawSMode === 'dramatic'
                  ? 165
                  : 100;
    var sMode = sStrength <= 0 ? 'none' : rawSMode;
    if (sMode === 'none' || sMode === 'subtle' || sMode === 'dramatic') {
      root.dataset.shadows = sMode;
    }
    if (mergedStyle.radius === 'sharp' || mergedStyle.radius === 'rounded') {
      root.dataset.radius = mergedStyle.radius;
    }
    var tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute('content', t.bg);
    var cs = document.querySelector('meta[name="color-scheme"]');
    if (cs) cs.setAttribute('content', t.mode);

    var nativeBridge = window.AudiobookNative;
    if (nativeBridge) {
      var insets = null;
      if (typeof nativeBridge.getInsetsJson === 'function') {
        var rawInsets = nativeBridge.getInsetsJson();
        if (rawInsets) {
          insets = JSON.parse(rawInsets);
        }
      }
      if (!insets) {
        var cachedInsets = window.sessionStorage.getItem('audiobook_native_insets');
        if (cachedInsets) {
          insets = JSON.parse(cachedInsets);
        }
      }
      if (insets && typeof insets === 'object') {
        var topPx = Number(insets.top);
        var bottomPx = Number(insets.bottom);
        var bottomChromePx = Number(insets.bottomChrome);
        if (topPx >= 0 && isFinite(topPx)) {
          root.style.setProperty('--native-inset-top', Math.round(topPx) + 'px');
        }
        if (bottomPx >= 0 && isFinite(bottomPx)) {
          root.style.setProperty('--native-inset-bottom', Math.round(bottomPx) + 'px');
        }
        if (bottomChromePx >= 0 && isFinite(bottomChromePx)) {
          root.style.setProperty('--native-bottom-chrome-height', Math.round(bottomChromePx) + 'px');
        }
      }
      if (
        typeof nativeBridge.syncNavState === 'function' &&
        window.localStorage.getItem('audiobook_use_native_android_player') !== 'false'
      ) {
        root.style.setProperty('--app-bottom-nav-height', 'var(--native-bottom-chrome-height, 0px)');
      }
    }
  } catch (e) {}
})();
