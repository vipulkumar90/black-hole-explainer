// Loaded on demand (dynamic import) the first time the page is shown in Japanese. These stylesheets declare the font
// in ~120 small unicode-range pieces; the browser downloads only the pieces whose characters appear on the page,
// instead of one 1 MB file per weight. (The 500 weight is skipped: the browser falls back to 400.)
import '@fontsource/zen-kaku-gothic-new/400.css'
import '@fontsource/zen-kaku-gothic-new/700.css'
