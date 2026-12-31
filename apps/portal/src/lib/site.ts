/** The app's own address (APP_URL), so links given to centres are right whichever address this page was opened at. A copy on a computer keeps the address it is seen at. */
export const site = () => { const s = document.documentElement.dataset.site; return s && !/\/\/(localhost|127\.)/.test(s) ? s : location.origin; };
