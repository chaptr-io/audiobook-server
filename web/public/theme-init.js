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
  };
  try {
    var saved = window.localStorage.getItem('audiobook_visual_theme');
    var isCustom = saved === 'custom' || (saved && saved.indexOf('custom:') === 0);
    var id = isCustom ? 'custom' : (saved && themes[saved] ? saved : 'oled-black');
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
    var tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute('content', t.bg);
    var cs = document.querySelector('meta[name="color-scheme"]');
    if (cs) cs.setAttribute('content', t.mode);
  } catch (e) {}
})();
