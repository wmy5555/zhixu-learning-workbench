// Use only titles and topics already available in this tab. Feed requests never
// include them. A literal match is a reading suggestion, not a verified relation.
const normalized = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase().trim() : '';
const word = ch => !!ch && /[a-z0-9_]/.test(ch);

function mentions(text, term) {
  for (let pos = text.indexOf(term); pos !== -1; pos = text.indexOf(term, pos + 1)) {
    if (word(term[0]) && word(text[pos - 1])) continue;
    if (word(term.at(-1)) && word(text[pos + term.length])) continue;
    return true;
  }
  return false;
}

export function createConnections(boot = {}) {
  const terms = new Map(), matches = new WeakMap();
  function add(value, note) {
    const term = normalized(value);
    if (term.length < 2 || term.length > 48 || !/\p{L}/u.test(term)) return;
    const entry = terms.get(term) || { label: value.trim(), term };
    if (!note) entry.focus = true;
    else if (!entry.note) entry.note = { id: note.id, title: note.title };
    terms.set(term, entry);
  }
  for (const topic of boot.settings?.focusTopics || []) add(topic);
  for (const note of boot.notes || []) {
    if (note.sourceBindingInvalid || note.meta?.stage === 'retired' || !['topic','knowledge'].includes(note.kind)) continue;
    add(note.meta?.topic, note);
    add(note.title, note);
    if (terms.size >= 500) break;
  }
  const ordered = [...terms.values()].sort((a,b) =>
    Number(!!b.focus) - Number(!!a.focus) || b.term.length - a.term.length);
  function find(item) {
    if (!matches.has(item)) {
      const text = normalized(item.title + '\n' + item.body);
      matches.set(item, ordered.find(({term}) => mentions(text, term)));
    }
    return matches.get(item);
  }
  function prioritize(rows) {
    // Keep the feed chronological except for one relevant opening from the latest items.
    const index = rows.slice(0, 15).findIndex(entry => find(entry));
    if (index <= 0) return rows;
    return [rows[index], ...rows.slice(0,index), ...rows.slice(index+1)];
  }
  return {find, prioritize};
}
