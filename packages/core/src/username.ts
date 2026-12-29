/** A login name made from a company, centre or person's name: "Mindmantra Abacus" becomes mindmantraabacus. Empty when nothing usable is left. */
export const suggestUsername = (name: string) => { const s = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '').replace(/^\d+/, '').slice(0, 20); return s.length < 3 ? '' : s; };
